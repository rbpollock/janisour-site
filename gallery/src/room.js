// Janisour Room — a user-curated gallery inside a Gaussian-splat space.
// Bundled by esbuild into vendor/janis-room.js.
import { createViewer } from '@playcanvas/supersplat-viewer/viewer';
import '@playcanvas/supersplat-viewer/viewer.css';
import './room.css';
import { Asset, Color, Entity, Mesh, MeshInstance, StandardMaterial, Texture, Vec3, CULLFACE_NONE } from 'playcanvas';

const SCENE_URL = 'https://d28zzqy0iyovbz.cloudfront.net/3fafb272/v1/meta.json';
const POSTER_URL = 'https://s3-eu-west-1.amazonaws.com/images.playcanvas.com/splat/3fafb272/v1/xl.webp';
const CREATOR_ADDRESS = 'tz1gDzSR3djNf3fqZQ55Hp6BZUtvijoMfjU1';
const FLOOR_Y = -0.45;
const SLOT_Y = 0.78;

// Wall A: long corridor wall, plane x = 0.1106 * z + 12.3488, normal faces the corridor (-x).
const WALL_A = { a: 0.1106, b: 12.3488 };
const nA = normalize([-1, 0, WALL_A.a]);
// Wall B: partition wall opposite, plane x = -0.0094 * z + 7.364, normal faces the corridor (+x).
const WALL_B = { a: -0.0094, b: 7.364 };
const nB = normalize([1, 0, -WALL_B.a]);

function normalize(v) {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
}
const wallA = (z, y) => [WALL_A.a * z + WALL_A.b, y, z];
const wallB = (z, y) => [WALL_B.a * z + WALL_B.b, y, z];

const SLOTS = [
    ...[-12.35, -11.0, -9.65, -8.3, -7.0, -5.65].map((z, i) => ({
        id: 'A' + (i + 1), center: wallA(z, SLOT_Y), normal: nA, maxW: 1.22, maxH: 1.04
    })),
    ...[-12.78, -12.0].map((z, i) => ({
        id: 'B' + (i + 1), center: wallB(z, SLOT_Y), normal: nB, maxW: 0.7, maxH: 0.98
    }))
];

// Preset camera views (also drive the "Views" menu). Each is an annotation so the viewer
// moves the camera itself. `position` is the orbit pivot (on the wall), `camera` the shot.
const VIEWS = [
    {
        name: 'Gallery wall',
        pivot: [11.2, 0.82, -9.35],
        camera: { position: [8.35, 0.91, -9.35], target: [11.2, 0.82, -9.35], fov: 88 }
    },
    {
        name: 'Entrance',
        pivot: [10.75, 0.85, -10.6],
        camera: { position: [9.12, 0.91, -15.3], target: [10.9, 0.84, -10.6], fov: 95 }
    },
    {
        name: 'Partition',
        pivot: [7.48, 0.82, -12.4],
        camera: { position: [9.5, 0.91, -12.3], target: [7.48, 0.82, -12.4], fov: 85 }
    },
    {
        name: 'Corridor',
        pivot: [9.4, 0.85, -8.6],
        camera: { position: [9.35, 0.91, -4.6], target: [9.6, 0.84, -9.6], fov: 95 }
    }
];

const INITIAL = { position: [8.35, 0.91, -9.35], target: [8.90, 0.893, -9.35], fov: 88 };

const state = {
    viewer: null,
    catalog: [],
    ownItems: [],
    byUid: new Map(),
    byKey: new Map(),
    wallet: { tez: null, evm: null },
    walletReady: false,
    ownedLoading: false,
    placed: new Map(),      // slotId -> uid
    slotEntities: new Map(), // slotId -> { group, art, frame, placeholder, uid, mesh... }
    overlays: new Map(),    // slotId -> { w, h }
    cardUid: null,
    trayOpen: false,
    viewsOpen: false,
    isGuest: true,
    textures: new Map(),
    frameMat: null,
    placeholderMat: null,
    quadMesh: null,
    assetQueue: 0
};

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ------------------------------------------------------------------ viewer
function settings() {
    const annotations = VIEWS.map((v) => ({
        position: v.pivot,
        title: v.name,
        text: v.name,
        camera: { initial: { position: v.camera.position, target: v.camera.target, fov: v.camera.fov } }
    }));
    return {
        version: 2,
        tonemapping: 'none',
        highPrecisionRendering: false,
        background: { color: [0, 0, 0] },
        postEffectSettings: {
            sharpness: { enabled: false, amount: 0 },
            bloom: { enabled: false, intensity: 0.1, blurLevel: 2 },
            grading: { enabled: false, brightness: 1, contrast: 1, saturation: 1, tint: [1, 1, 1] },
            vignette: { enabled: false, intensity: 0.5, inner: 0.3, outer: 0.75, curvature: 1 },
            fringing: { enabled: false, intensity: 0.5 }
        },
        animTracks: [],
        cameras: [{ initial: { position: INITIAL.position, target: INITIAL.target, fov: INITIAL.fov } }],
        annotations,
        startMode: 'default'
    };
}

async function bootViewer() {
    const container = $('#room');
    const viewer = await createViewer({
        container,
        settings: settings(),
        contentUrl: SCENE_URL,
        posterUrl: POSTER_URL,
        renderer: 'webgl',
        ui: false,
        noanim: true,
        budget: 2,
        zstdDecoderUrl: '/vendor/zstd-decoder.wasm',
        gsafDecoderUrl: '/vendor/gsaf-decoder.wasm'
    });
    state.viewer = viewer;
    viewer.events.on('progress:changed', (p) => {
        const el = $('#veil-pct');
        if (el) el.textContent = Math.max(0, Math.min(100, Math.round(p))) + '%';
    });
    const onLoaded = () => {
        if (!viewer.state.loaded) return;
        // Leave the viewer's idle figure-8 camera and sit in orbit on our entry pose.
        try {
            viewer.state.animationPaused = true;
            viewer.state.cameraMode = 'orbit';
        } catch (e) { /* ignore */ }
        hideVeil();
    };
    viewer.events.on('loaded:changed', onLoaded);
    viewer.events.on('cameraMode:changed', updateModeBtn);
    if (viewer.state.loaded) onLoaded();
}

function hideVeil() {
    const veil = $('#veil');
    if (!veil) return;
    veil.classList.add('done');
    setTimeout(() => { veil.hidden = true; }, 700);
}

// ------------------------------------------------------------------ playcanvas helpers
function makeQuadMesh(app) {
    if (state.quadMesh) return state.quadMesh;
    const device = app.graphicsDevice;
    const mesh = new Mesh(device);
    const positions = new Float32Array([
        -0.5, -0.5, 0,   // 0 bottom-left
         0.5, -0.5, 0,   // 1 bottom-right
         0.5,  0.5, 0,   // 2 top-right
        -0.5,  0.5, 0    // 3 top-left
    ]);
    const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
    const uvs = new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]);
    const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);
    mesh.setPositions(positions);
    mesh.setNormals(normals);
    mesh.setUvs(0, uvs);
    mesh.setIndices(indices);
    mesh.update();
    state.quadMesh = mesh;
    return mesh;
}

function solidMaterial(app, rgb, opts) {
    const m = new StandardMaterial();
    m.useLighting = false;
    m.diffuse = new Color(0, 0, 0);
    m.emissive = new Color(rgb[0], rgb[1], rgb[2]);
    m.emissiveIntensity = 1;
    m.cull = CULLFACE_NONE;
    if (opts && opts.opacity != null) {
        m.opacity = opts.opacity;
        m.blendType = 2; // alpha
        m.depthWrite = !!(opts && opts.depthWrite);
    }
    m.update();
    return m;
}

function imageMaterial(app, texture) {
    const m = new StandardMaterial();
    m.useLighting = false;
    m.diffuse = new Color(0, 0, 0);
    m.emissive = new Color(1, 1, 1);
    m.emissiveMap = texture;
    m.emissiveIntensity = 1;
    m.cull = CULLFACE_NONE;
    m.update();
    return m;
}

function makeQuad(app, name) {
    const e = new Entity(name, app);
    e.addComponent('render');
    return e;
}

function setQuadTransform(e, center, normal, width, height, gap) {
    const yaw = Math.atan2(normal[0], normal[2]) * 180 / Math.PI;
    e.setPosition(center[0] + normal[0] * gap, center[1] + normal[1] * gap, center[2] + normal[2] * gap);
    e.setEulerAngles(0, yaw, 0);
    e.setLocalScale(width, height, 1);
}

function buildPlaceholderTexture(app) {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 512;
    const g = c.getContext('2d');
    g.clearRect(0, 0, 512, 512);
    g.strokeStyle = 'rgba(255,255,255,0.85)';
    g.lineWidth = 6;
    g.setLineDash([26, 18]);
    g.strokeRect(16, 16, 480, 480);
    g.setLineDash([]);
    g.lineWidth = 8;
    g.beginPath();
    g.moveTo(256, 212); g.lineTo(256, 300);
    g.moveTo(212, 256); g.lineTo(300, 256);
    g.stroke();
    const tex = new Texture(app.graphicsDevice, { width: 512, height: 512, name: 'placeholder' });
    tex.setSource(c);
    tex.addressU = 0; tex.addressV = 0;
    tex.minFilter = 5; tex.magFilter = 1; // linear mipmap linear / linear
    return tex;
}

function getTexture(url) {
    if (state.textures.has(url)) return state.textures.get(url);
    const app = state.viewer.app;
    const asset = new Asset(url, 'texture', { url });
    const p = new Promise((resolve, reject) => {
        asset.on('load', () => {
            const tex = asset.resource;
            tex.addressU = 0; tex.addressV = 0;
            tex.anisotropy = 4;
            resolve(tex);
        });
        asset.on('error', (e) => reject(e));
        app.assets.add(asset);
        app.assets.load(asset);
    });
    state.textures.set(url, p);
    return p;
}

function initScene() {
    const app = state.viewer.app;
    state.frameMat = solidMaterial(app, [0.035, 0.032, 0.03]);
    const phTex = buildPlaceholderTexture(app);
    const ph = solidMaterial(app, [1, 1, 1], { opacity: 0.55, depthWrite: false });
    ph.emissiveMap = phTex;
    ph.opacityMap = null;
    ph.blendType = 2;
    ph.depthWrite = false;
    ph.update();
    state.placeholderMat = ph;

    for (const slot of SLOTS) {
        const group = new Entity('slot-' + slot.id, app);
        app.root.addChild(group);
        const mesh = makeQuadMesh(app);

        const phEnt = makeQuad(app, 'ph-' + slot.id);
        phEnt.render.meshInstances = [new MeshInstance(mesh, state.placeholderMat, phEnt)];
        // placeholder keeps the aspect of the slot's max frame
        const pw = slot.maxW * 0.78, phh = slot.maxH * 0.78;
        setQuadTransform(phEnt, slot.center, slot.normal, pw, phh, 0.018);
        app.root.addChild(phEnt);

        state.slotEntities.set(slot.id, { group, placeholder: phEnt, art: null, frame: null, mesh });
    }
    refreshPlaceholders();
}

function refreshPlaceholders() {
    for (const slot of SLOTS) {
        const se = state.slotEntities.get(slot.id);
        if (!se) continue;
        se.placeholder.enabled = !state.placed.has(slot.id);
    }
}

function fitArtwork(aspect, slot) {
    // aspect = width / height
    let w = slot.maxW, h = w / aspect;
    if (h > slot.maxH) { h = slot.maxH; w = h * aspect; }
    return { w, h };
}

function slotById(id) {
    return SLOTS.find((s) => s.id === id);
}

async function hang(slotId, uid) {
    const slot = slotById(slotId);
    const item = state.byUid.get(uid);
    if (!slot || !item) return;
    unhang(slotId, false);
    const app = state.viewer.app;
    const se = state.slotEntities.get(slotId);
    const aspect = (item.image && item.image.width && item.image.height)
        ? item.image.width / item.image.height : 1.4;
    const size = fitArtwork(aspect, slot);
    const frameW = size.w + 0.075, frameH = size.h + 0.075;
    const frame = makeQuad(app, 'frame-' + slotId);
    frame.render.meshInstances = [new MeshInstance(se.mesh, state.frameMat, frame)];
    setQuadTransform(frame, slot.center, slot.normal, frameW, frameH, 0.016);
    app.root.addChild(frame);

    const art = makeQuad(app, 'art-' + slotId);
    const artMat = solidMaterial(app, [0.07, 0.07, 0.07]);
    art.render.meshInstances = [new MeshInstance(se.mesh, artMat, art)];
    setQuadTransform(art, slot.center, slot.normal, size.w, size.h, 0.026);
    app.root.addChild(art);

    se.frame = frame; se.art = art;
    se.uid = uid;
    state.placed.set(slotId, uid);
    state.overlays.set(slotId, { w: size.w, h: size.h, center: slot.center, normal: slot.normal });
    refreshPlaceholders();
    renderTray();
    saveLayout();
    const url = item.image && (item.image.detail || item.image.thumb);
    if (url) {
        try {
            const tex = await getTexture(url);
            // slot may have been cleared/replaced while loading
            if (state.placed.get(slotId) !== uid) return;
            art.render.meshInstances[0].material = imageMaterial(app, tex);
        } catch (e) { /* keep dark panel if the image fails */ }
    }
}

function unhang(slotId, save = true) {
    const se = state.slotEntities.get(slotId);
    if (!se || !state.placed.has(slotId)) return;
    if (se.art) { se.art.destroy(); se.art = null; }
    if (se.frame) { se.frame.destroy(); se.frame = null; }
    se.uid = null;
    state.placed.delete(slotId);
    state.overlays.delete(slotId);
    refreshPlaceholders();
    renderTray();
    if (state.cardUid && !Array.from(state.placed.values()).includes(state.cardUid)) closeCard();
    if (save) saveLayout();
}

function clearWall(save = true) {
    for (const slotId of Array.from(state.placed.keys())) unhang(slotId, false);
    if (save) saveLayout();
}

function freeSlots() {
    return SLOTS.filter((s) => !state.placed.has(s.id));
}

function nextFreeSlot() {
    return freeSlots()[0] || null;
}

function hangAllOwned() {
    const hungUids = new Set(state.placed.values());
    for (const item of state.ownItems) {
        if (!freeSlots().length) break;
        if (hungUids.has(item.uid)) continue;
        const slot = nextFreeSlot();
        hang(slot.id, item.uid);
    }
}

function toggleItem(uid) {
    const existing = Array.from(state.placed.entries()).find(([, v]) => v === uid);
    if (existing) { unhang(existing[0]); return; }
    const slot = nextFreeSlot();
    if (!slot) { toast('Wall is full — remove a work first'); return; }
    hang(slot.id, uid);
}

// ------------------------------------------------------------------ interaction
function pickArtwork(clientX, clientY) {
    const app = state.viewer && state.viewer.app;
    if (!app) return null;
    const canvas = app.graphicsDevice.canvas;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const u = (clientX - rect.left) / rect.width;
    const v = (clientY - rect.top) / rect.height;
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;
    const camEnt = app.root.findByName('camera');
    const cam = camEnt && camEnt.camera;
    if (!cam) return null;
    const px = clientX - rect.left, py = clientY - rect.top;
    let origin, far;
    try {
        origin = cam.screenToWorld(px, py, cam.nearClip, undefined, rect.width, rect.height);
        far = cam.screenToWorld(px, py, cam.farClip, undefined, rect.width, rect.height);
    } catch (e) { return null; }
    if (!origin || !far) return null;
    const dir = [far.x - origin.x, far.y - origin.y, far.z - origin.z];
    const dl = Math.hypot(dir[0], dir[1], dir[2]);
    if (dl < 1e-6) return null;
    dir[0] /= dl; dir[1] /= dl; dir[2] /= dl;
    const o = [origin.x, origin.y, origin.z];
    const camP = camEnt.getPosition();
    let best = null;
    for (const [slotId, ov] of state.overlays.entries()) {
        const n = ov.normal;
        const c = [ov.center[0] + n[0] * 0.026, ov.center[1] + n[1] * 0.026, ov.center[2] + n[2] * 0.026];
        // only pick from the room side of the panel
        if ((camP.x - c[0]) * n[0] + (camP.y - c[1]) * n[1] + (camP.z - c[2]) * n[2] < 0.15) continue;
        const denom = n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2];
        if (Math.abs(denom) < 1e-5) continue;
        const t = ((c[0] - o[0]) * n[0] + (c[1] - o[1]) * n[1] + (c[2] - o[2]) * n[2]) / denom;
        if (t <= 0.05) continue;
        const px = o[0] + dir[0] * t, py = o[1] + dir[1] * t, pz = o[2] + dir[2] * t;
        const right = normalize([n[2], 0, -n[0]]);
        const lx = (px - c[0]) * right[0] + (pz - c[2]) * right[2];
        const ly = py - c[1];
        if (Math.abs(lx) <= ov.w / 2 && Math.abs(ly) <= ov.h / 2) {
            if (!best || t < best.t) best = { slotId, t, uid: state.placed.get(slotId) };
        }
    }
    return best;
}

function bindCanvasClicks() {
    const app = state.viewer.app;
    const canvas = app.graphicsDevice.canvas;
    let down = null;
    canvas.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || document.pointerLockElement === canvas) { down = null; return; }
        down = { x: e.clientX, y: e.clientY, t: performance.now() };
    });
    canvas.addEventListener('pointerup', (e) => {
        if (!down || e.button !== 0 || document.pointerLockElement === canvas) return;
        const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
        const dt = performance.now() - down.t;
        down = null;
        if (moved > 6 || dt > 600) return;
        const hit = pickArtwork(e.clientX, e.clientY);
        if (hit) {
            openCard(hit.uid);
        } else {
            const slot = pickSlot(e.clientX, e.clientY);
            if (slot) {
                const item = nextUnhungItem();
                if (item) hang(slot.id, item.uid);
                else { toast('No works left to hang — connect a wallet or free a slot'); }
            } else {
                closeCard();
                if (state.viewsOpen) toggleViews(false);
            }
        }
    });
}

function nextUnhungItem() {
    const hung = new Set(state.placed.values());
    return state.ownItems.find((it) => !hung.has(it.uid)) || null;
}

function pickSlot(clientX, clientY) {
    const app = state.viewer.app;
    const canvas = app.graphicsDevice.canvas;
    const rect = canvas.getBoundingClientRect();
    const u = (clientX - rect.left) / rect.width;
    const v = (clientY - rect.top) / rect.height;
    const camEnt = app.root.findByName('camera');
    const cam = camEnt && camEnt.camera;
    if (!cam) return null;
    const px = clientX - rect.left, py = clientY - rect.top;
    let origin, far;
    try {
        origin = cam.screenToWorld(px, py, cam.nearClip, undefined, rect.width, rect.height);
        far = cam.screenToWorld(px, py, cam.farClip, undefined, rect.width, rect.height);
    } catch (e) { return null; }
    const dir = [far.x - origin.x, far.y - origin.y, far.z - origin.z];
    const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    const o = [origin.x, origin.y, origin.z];
    dir[0] /= dl; dir[1] /= dl; dir[2] /= dl;
    const camP = camEnt.getPosition();
    let best = null;
    for (const slot of SLOTS) {
        if (state.placed.has(slot.id)) continue;
        const n = slot.normal;
        if ((camP.x - slot.center[0]) * n[0] + (camP.y - slot.center[1]) * n[1] + (camP.z - slot.center[2]) * n[2] < 0.15) continue;
        const denom = n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2];
        if (Math.abs(denom) < 1e-5) continue;
        const c = [slot.center[0] + n[0] * 0.018, slot.center[1], slot.center[2] + n[2] * 0.018];
        const t = ((c[0] - o[0]) * n[0] + (c[1] - o[1]) * n[1] + (c[2] - o[2]) * n[2]) / denom;
        if (t <= 0.05) continue;
        const px = o[0] + dir[0] * t, pz = o[2] + dir[2] * t;
        const right = normalize([n[2], 0, -n[0]]);
        const lx = (px - c[0]) * right[0] + (pz - c[2]) * right[2];
        const ly = (o[1] + dir[1] * t) - c[1];
        const pw = slot.maxW * 0.78 / 2, phh = slot.maxH * 0.78 / 2;
        if (Math.abs(lx) <= pw && Math.abs(ly) <= phh) {
            if (!best || t < best.t) best = { slot, t };
        }
    }
    return best ? best.slot : null;
}

// ------------------------------------------------------------------ card / tray / views UI
function openCard(uid) {
    const item = state.byUid.get(uid);
    if (!item) return;
    state.cardUid = uid;
    const card = $('#card');
    const slotId = Array.from(state.placed.entries()).find(([, v]) => v === uid)?.[0] || '';
    card.innerHTML =
        '<button class="card-close" id="card-close" aria-label="Close">×</button>' +
        '<div class="card-kicker">' + esc(item.collection || 'Work') + '</div>' +
        '<div class="card-title">' + esc(item.name || 'Untitled') + '</div>' +
        '<div class="card-meta">' + esc((item.created_at || '').slice(0, 10)) + (item.owners ? ' · ' + item.owners + ' owner' + (item.owners > 1 ? 's' : '') : '') + '</div>' +
        '<div class="card-actions">' +
        '<a class="card-btn" href="/?work=' + encodeURIComponent(item.slug || item.uid) + '">Open work ↗</a>' +
        (item.url ? '<a class="card-btn" href="' + esc(item.url) + '" target="_blank" rel="noopener">objkt ↗</a>' : '') +
        '<button class="card-btn" id="card-remove">Remove</button>' +
        '</div>';
    card.hidden = false;
    card.style.pointerEvents = 'auto';
    $('#card-close').addEventListener('click', closeCard);
    $('#card-remove').addEventListener('click', () => { if (slotId) unhang(slotId); closeCard(); });
}

function closeCard() {
    state.cardUid = null;
    const card = $('#card');
    card.hidden = true;
    card.innerHTML = '';
}

function trayGridHtml(items) {
    const hung = new Set(state.placed.values());
    return '<div class="tray-grid">' + items.map((it) => {
        const img = it.image || {};
        const on = hung.has(it.uid);
        return '<button class="tray-item' + (on ? ' on' : '') + '" data-uid="' + esc(it.uid) + '" title="' + esc(it.name || '') + '">' +
            '<img src="/' + esc(img.thumb || img.detail || '') + '" loading="lazy" alt="">' +
            '<span class="tray-item-name">' + esc(it.name || 'Untitled') + '</span>' +
            '</button>';
    }).join('') + '</div>';
}

function renderTray() {
    const body = $('#tray-body');
    if (!body) return;
    const tez = state.wallet && state.wallet.tez && state.wallet.tez.address;
    const count = $('#tray-count');
    if (count) count.textContent = state.ownItems.length ? String(state.ownItems.length) : '';
    let html = '';
    if (!tez) {
        const items = state.ownItems || [];
        html += '<div class="tray-note">Preview — connect a Tezos wallet to hang the works you own.</div>';
        if (items.length) html += trayGridHtml(items);
        html += '<button class="tray-btn primary tray-connect" id="tray-connect">Connect wallet</button>';
    } else if (state.ownedLoading) {
        html += '<div class="tray-empty"><p>Reading your wallet…</p></div>';
    } else if (!state.ownItems.length) {
        html += '<div class="tray-empty"><p>No works from Janis in this wallet yet.</p>' +
            '<p class="dim">' + esc(shortAddr(tez)) + '</p></div>';
    } else {
        html += trayGridHtml(state.ownItems);
    }
    body.innerHTML = html;
    const cb = $('#tray-connect');
    if (cb) cb.addEventListener('click', connectWallet);
    body.querySelectorAll('.tray-item').forEach((btn) => {
        btn.addEventListener('click', () => toggleItem(btn.dataset.uid));
    });
    const foot = $('#tray-foot');
    if (foot) foot.hidden = !(tez && state.ownItems.length);
    const hangAllBtn = $('#tray-hang-all');
    if (hangAllBtn) {
        const hung = new Set(state.placed.values());
        hangAllBtn.disabled = !state.ownItems.length || !freeSlots().length || state.ownItems.every((it) => hung.has(it.uid));
    }
}

function renderViews() {
    const el = $('#views');
    if (!el) return;
    el.innerHTML = VIEWS.map((v, i) => '<button class="view-item" data-i="' + i + '">' + esc(v.name) + '</button>').join('');
    el.querySelectorAll('.view-item').forEach((b) => {
        b.addEventListener('click', () => {
            try { state.viewer.selectAnnotation(Number(b.dataset.i)); } catch (e) { /* ignore */ }
            toggleViews(false);
        });
    });
}

function toggleViews(force) {
    state.viewsOpen = force != null ? force : !state.viewsOpen;
    const el = $('#views');
    if (el) el.hidden = !state.viewsOpen;
}

function toggleTray(force) {
    state.trayOpen = force != null ? force : !state.trayOpen;
    const tray = $('#tray');
    if (tray) tray.hidden = !state.trayOpen;
    if (state.trayOpen) renderTray();
}

function updateModeBtn() {
    const b = $('#btn-mode');
    if (!b || !state.viewer) return;
    const mode = state.viewer.state.cameraMode;
    b.textContent = mode === 'orbit' ? 'Walk' : 'Look';
    b.title = mode === 'orbit' ? 'Walk through the gallery (W A S D)' : 'Back to look-around';
    const hint = document.querySelector('#hint span');
    if (hint) hint.textContent = mode === 'orbit'
        ? 'Drag to look · W A S D to walk · click a work'
        : 'W A S D to walk · drag to look · Esc frees the cursor';
}

function toggleMode() {
    const v = state.viewer;
    if (!v) return;
    if (v.state.cameraMode === 'orbit') {
        try { v.state.gamingControls = false; v.state.cameraMode = 'fly'; } catch (e) { /* ignore */ }
    } else {
        if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) { /* ignore */ } }
        try { v.state.gamingControls = false; v.state.cameraMode = 'orbit'; } catch (e) { /* ignore */ }
    }
    updateModeBtn();
}

let toastTimer = null;
function toast(text) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = text;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('on'), 2600);
}

// ------------------------------------------------------------------ wallet + owned works
function shortAddr(a) {
    a = String(a || '');
    return a.length > 12 ? a.slice(0, 5) + '…' + a.slice(-4) : a;
}

function loadWalletScript() {
    if (window.JanisWallet) return Promise.resolve();
    if (state.walletScript) return state.walletScript;
    state.walletScript = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = '/vendor/janis-wallet.js?v=8';
        s.async = true;
        s.onload = () => {
            if (!window.JanisWallet) { reject(new Error('Wallet bundle missing')); return; }
            try {
                window.JanisWallet.onChange((st) => {
                    state.wallet = st || { tez: null, evm: null };
                    onWalletChange();
                });
            } catch (e) { /* ignore */ }
            resolve();
        };
        s.onerror = () => reject(new Error('Could not load wallet bundle'));
        document.head.appendChild(s);
    });
    return state.walletScript;
}

async function connectWallet() {
    try {
        await loadWalletScript();
        if (!state.wallet?.tez?.address) {
            toast('Approve the connection in your Tezos wallet…');
            await window.JanisWallet.connectTezos();
        }
        state.wallet = window.JanisWallet.getState() || state.wallet;
        onWalletChange();
    } catch (err) {
        toast(((err && err.message) || 'Wallet connection cancelled').slice(0, 120));
    }
}

function disconnectWallet() {
    try { if (window.JanisWallet) window.JanisWallet.disconnectTezos(); } catch (e) { /* ignore */ }
    state.wallet = { tez: null, evm: null };
    onWalletChange();
}

function restoreWallet() {
    let persisted = null;
    try { persisted = localStorage.getItem('beacon:active-account'); } catch (e) { /* ignore */ }
    if (!persisted || persisted === 'undefined' || persisted === 'null') return;
    loadWalletScript().then(() => window.JanisWallet.restore()).then((st) => {
        state.wallet = st || { tez: null, evm: null };
        onWalletChange();
    }).catch(() => {});
}

function updateWalletBtn() {
    const btn = $('#btn-wallet');
    if (!btn) return;
    const tez = state.wallet && state.wallet.tez && state.wallet.tez.address;
    if (tez) {
        btn.textContent = 'Tezos ' + shortAddr(tez);
        btn.classList.add('connected');
    } else {
        btn.textContent = 'Connect';
        btn.classList.remove('connected');
    }
}

function onWalletChange() {
    updateWalletBtn();
    const tez = state.wallet && state.wallet.tez && state.wallet.tez.address;
    if (!tez) {
        state.ownItems = [];
        state.isGuest = true;
        renderTray();
        return;
    }
    state.isGuest = false;
    state.ownedLoading = true;
    renderTray();
    fetchOwned(tez).then((items) => {
        if (state.wallet?.tez?.address !== tez) return;
        state.ownedLoading = false;
        state.ownItems = items;
        // Replace whatever was on the walls with the wallet's works.
        state.ownItems = items;
        clearWall(false);
        const restored = restoreLayout(items);
        if (!restored) {
            for (const item of items) {
                if (!freeSlots().length) break;
                hang(nextFreeSlot().id, item.uid);
            }
        }
        renderTray();
        saveLayout();
    }).catch(() => {
        state.ownedLoading = false;
        renderTray();
    });
}

function ownedKey(it) {
    if (!it || it.platform !== 'objkt' || !it.contract || it.token_id == null) return '';
    return 'tez:' + it.contract + ':' + String(it.token_id);
}

async function fetchOwned(tez) {
    const contracts = Array.from(new Set(
        state.catalog.filter((it) => it.platform === 'objkt' && it.contract && it.token_id != null).map((it) => it.contract)
    ));
    const url = 'https://api.tzkt.io/v1/tokens/balances?account=' + encodeURIComponent(tez) +
        '&balance.gt=0&token.contract.in=' + contracts.map(encodeURIComponent).join(',') +
        '&select=token.contract.address,token.tokenId,balance';
    const keys = new Set();
    try {
        const res = await fetch(url, { headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error('tzkt');
        const rows = await res.json();
        if (Array.isArray(rows)) {
            for (const row of rows) {
                if (!row) continue;
                const addr = row['token.contract.address'] || (row.token && row.token.contract && row.token.contract.address) || '';
                const tid = row['token.tokenId'] != null ? row['token.tokenId'] : (row.token && row.token.tokenId);
                const bal = Number(row.balance != null ? row.balance : row.quantity);
                if (addr && tid != null && bal > 0) keys.add('tez:' + addr + ':' + String(tid));
            }
        }
    } catch (e) {
        // fall back to the catalogue snapshot's holders
        for (const it of state.catalog) {
            if (it.platform !== 'objkt' || !Array.isArray(it.holders)) continue;
            if (it.holders.some((h) => h && h.address === tez)) {
                const k = ownedKey(it);
                if (k) keys.add(k);
            }
        }
    }
    const items = state.catalog.filter((it) => {
        const k = ownedKey(it);
        return k && keys.has(k);
    });
    items.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    return items;
}

// ------------------------------------------------------------------ persistence
function layoutKey() {
    const tez = state.wallet && state.wallet.tez && state.wallet.tez.address;
    return tez ? 'janis-room:' + tez : '';
}

function saveLayout() {
    const key = layoutKey();
    if (!key) return;
    try {
        const obj = {};
        for (const [slot, uid] of state.placed.entries()) obj[slot] = uid;
        localStorage.setItem(key, JSON.stringify(obj));
    } catch (e) { /* ignore */ }
}

function restoreLayout(items) {
    const key = layoutKey();
    if (!key) return false;
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return false;
        const obj = JSON.parse(raw);
        const uids = new Set(items.map((it) => it.uid));
        let any = false;
        for (const slot of SLOTS) {
            const uid = obj[slot.id];
            if (uid && uids.has(uid)) { hang(slot.id, uid); any = true; }
        }
        return any;
    } catch (e) { return false; }
}

// ------------------------------------------------------------------ boot
async function boot() {
    bindStaticUI();
    renderViews();
    renderTray();
    try {
        const res = await fetch('/api/catalog');
        if (!res.ok) throw new Error('catalog');
        const data = await res.json();
        const all = Array.isArray(data.items) ? data.items : (data.catalog?.items || []);
        state.catalog = all.filter((it) => {
            if (!it || it.burned) return false;
            const creators = Array.isArray(it.creators) ? it.creators : [];
            return it.platform === 'objkt' && creators.some((c) => c && c.address === CREATOR_ADDRESS);
        });
        for (const it of state.catalog) {
            state.byUid.set(it.uid, it);
            const k = ownedKey(it);
            if (k) state.byKey.set(k, it);
        }
    } catch (e) {
        console.error('catalog failed', e);
        state.catalog = [];
    }
    await bootViewer();
    initScene();
    bindCanvasClicks();
    restoreWallet();
    // With no wallet, show a small preview selection so the room is not empty.
    if (!state.wallet?.tez?.address) {
        const preview = pickPreviewItems();
        state.ownItems = preview.slice();
        for (const item of preview) {
            if (freeSlots().length) hang(nextFreeSlot().id, item.uid);
        }
        renderTray();
    }
}

function pickPreviewItems() {
    // 8 spread-out works, newest first, one per collection when possible
    const chosen = [];
    const cols = new Set();
    for (const it of state.catalog) {
        if (!it.image || !it.image.thumb) continue;
        if (it.video) continue;
        if (chosen.length >= 8) break;
        if (cols.has(it.collection_slug) && state.catalog.length > 40) continue;
        cols.add(it.collection_slug);
        chosen.push(it);
    }
    return chosen;
}
function bindStaticUI() {
    const on = (sel, ev, fn) => { const el = $(sel); if (el) el.addEventListener(ev, fn); };
    on('#btn-wallet', 'click', connectWallet);
    on('#btn-tray', 'click', () => toggleTray());
    on('#btn-views', 'click', () => toggleViews());
    on('#btn-mode', 'click', toggleMode);
    on('#tray-close', 'click', () => toggleTray(false));
    on('#tray-hang-all', 'click', () => { hangAllOwned(); renderTray(); });
    on('#tray-clear', 'click', () => { clearWall(); renderTray(); });
    on('#btn-hint-close', 'click', () => { const h = $('#hint'); if (h) h.hidden = true; });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const hadPanel = !!(state.cardUid || state.trayOpen || state.viewsOpen);
            closeCard();
            if (state.trayOpen) toggleTray(false);
            if (state.viewsOpen) toggleViews(false);
            if (!hadPanel && state.viewer && state.viewer.state.cameraMode !== 'orbit') {
                if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (err) { /* ignore */ } }
                try { state.viewer.state.gamingControls = false; state.viewer.state.cameraMode = 'orbit'; } catch (err) { /* ignore */ }
                updateModeBtn();
            }
        }
    });
    // wallet menu (disconnect) on right-click / long-press? Keep simple: click connected button opens tray with disconnect link.
    on('#tray-disconnect', 'click', disconnectWallet);
}

// Expose a small debug/automation surface (used for testing).
window.__room = {
    get state() { return state; },
    hang, unhang, toggleItem, hangAllOwned, clearWall,
    connectWallet, disconnectWallet,
    view(i) { state.viewer.selectAnnotation(i); return VIEWS[i] ? VIEWS[i].name : null; },
    toggleMode,
    slots: SLOTS,
    views: VIEWS,
    showSlot(id) { const s = slotById(id); return s ? { center: s.center, normal: s.normal } : null; },
    async simulateTez(address) {
        state.wallet = { tez: { address }, evm: null };
        await onWalletChange();
    }
};

boot().catch((err) => {
    console.error(err);
    const veil = $('#veil');
    if (veil) { veil.innerHTML = '<div class="veil-in"><b>Could not load the gallery</b><span>' + esc(err && err.message || err) + '</span></div>'; }
});
