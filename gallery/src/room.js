// Janisour Room — a wallet-gated gaussian-splat gallery.
// Owners hang the Janis works they hold; admin wallets edit the wall slots
// (and pick between the configured galleries) interactively in the scene.
// Bundled by esbuild into vendor/janis-room.js.
import { createViewer } from '@playcanvas/supersplat-viewer/viewer';
import '@playcanvas/supersplat-viewer/viewer.css';
import './room.css';
import { Asset, Color, Entity, Mesh, MeshInstance, StandardMaterial, Texture, Vec3, CULLFACE_NONE } from 'playcanvas';

const CREATOR_ADDRESS = 'tz1gDzSR3djNf3fqZQ55Hp6BZUtvijoMfjU1';
const FRAME_GAP = 0.016;
const ART_GAP = 0.026;

const state = {
    viewer: null, picker: null,
    catalog: [], ownItems: [], isPreview: false, ownedLoading: false, byUid: new Map(),
    wallet: { tez: null, evm: null }, walletScript: null,
    adminConfig: { tezos: [], authed: false, writable: false }, isAdmin: false,
    access: 'idle', gateReason: '',
    rooms: null, gallery: null, galleryId: '',
    placed: new Map(), slotEntities: new Map(), overlays: new Map(),
    cardUid: null, trayOpen: false, viewsOpen: false, galleriesOpen: false,
    edit: { active: false, selectedId: null, pendingMoveId: null, dirty: false, layoutBackup: null, savedJson: '' },
    textures: new Map(), frameMat: null, placeholderMat: null, placeholderSelMat: null, quadMesh: null
};
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const galleryById = (id) => (state.rooms ? state.rooms.galleries.find((g) => g.id === id) : null) || null;
const slotById = (id) => (state.gallery ? state.gallery.slots.find((s) => s.id === id) : null);
const freeSlots = () => (state.gallery ? state.gallery.slots.filter((s) => !state.placed.has(s.id)) : []);
const nextFreeSlot = () => freeSlots()[0] || null;

// ------------------------------------------------------------------ viewer
function viewerSettings(g) {
    const annotations = (g.views || []).map((v) => ({
        position: v.pivot || v.target, title: v.name, text: v.name,
        camera: { initial: { position: v.position, target: v.target, fov: v.fov } }
    }));
    return {
        version: 2, tonemapping: 'none', highPrecisionRendering: false,
        background: { color: [0, 0, 0] },
        postEffectSettings: {
            sharpness: { enabled: false, amount: 0 }, bloom: { enabled: false, intensity: 0.1, blurLevel: 2 },
            grading: { enabled: false, brightness: 1, contrast: 1, saturation: 1, tint: [1, 1, 1] },
            vignette: { enabled: false, intensity: 0.5, inner: 0.3, outer: 0.75, curvature: 1 },
            fringing: { enabled: false, intensity: 0.5 }
        },
        animTracks: [],
        cameras: [{ initial: { position: g.initial.position, target: g.initial.target, fov: g.initial.fov } }],
        annotations, startMode: 'default'
    };
}

function destroyViewer() {
    if (state.viewer) { try { state.viewer.destroy(); } catch (e) { /* ignore */ } }
    state.viewer = null; state.picker = null;
    for (const se of state.slotEntities.values()) {
        try { se.group && se.group.destroy(); se.placeholder && se.placeholder.destroy(); } catch (e) { /* ignore */ }
    }
    state.slotEntities.clear(); state.placed.clear(); state.overlays.clear();
    state.textures = new Map(); state.quadMesh = null; state.frameMat = null;
    state.placeholderMat = null; state.placeholderSelMat = null;
    const room = $('#room');
    if (room) room.innerHTML = '';
}

async function bootViewer() {
    const g = state.gallery;
    if (!g) return;
    destroyViewer();
    let viewer;
    try {
        viewer = await createViewer({
            container: $('#room'), settings: viewerSettings(g), contentUrl: g.scene.contentUrl,
            posterUrl: g.scene.posterUrl, collisionUrl: g.scene.collisionUrl || undefined,
            renderer: 'webgl', ui: false, noanim: true, budget: g.scene.budget || 2,
            zstdDecoderUrl: '/vendor/zstd-decoder.wasm', gsafDecoderUrl: '/vendor/gsaf-decoder.wasm'
        });
    } catch (err) {
        console.error('viewer failed', err); showToast('Could not load this gallery'); return;
    }
    if (state.gallery !== g) { try { viewer.destroy(); } catch (e) { /* ignore */ } return; }
    state.viewer = viewer;
    const pct = $('#veil-pct');
    if (pct) pct.textContent = '0%';
    viewer.events.on('progress:changed', (p) => { if (pct) pct.textContent = Math.max(0, Math.min(100, Math.round(p))) + '%'; });
    viewer.events.on('picker:ready', (picker) => { state.picker = picker; });
    const onLoaded = () => {
        if (!viewer.state.loaded || state.viewer !== viewer) return;
        try { viewer.state.animationPaused = true; viewer.state.cameraMode = 'orbit'; } catch (e) { /* ignore */ }
        hideVeil(); initScene(); restoreWorks(); updateModeBtn(); updateBar();
    };
    viewer.events.on('loaded:changed', onLoaded);
    viewer.events.on('cameraMode:changed', updateModeBtn);
    if (viewer.state.loaded) onLoaded();
}

function showVeil() { const v = $('#veil'); if (v) { v.hidden = false; v.classList.remove('done'); } }
function hideVeil() { const v = $('#veil'); if (!v) return; v.classList.add('done'); setTimeout(() => { v.hidden = true; }, 650); }

// ------------------------------------------------------------------ playcanvas scene helpers
function makeQuadMesh(app) {
    if (state.quadMesh) return state.quadMesh;
    const mesh = new Mesh(app.graphicsDevice);
    mesh.setPositions(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]));
    mesh.setNormals(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]));
    mesh.setUvs(0, new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]));
    mesh.setIndices(new Uint16Array([0, 1, 2, 0, 2, 3]));
    mesh.update();
    state.quadMesh = mesh;
    return mesh;
}
function solidMaterial(app, rgb, opts) {
    const m = new StandardMaterial();
    m.useLighting = false; m.diffuse = new Color(0, 0, 0);
    m.emissive = new Color(rgb[0], rgb[1], rgb[2]); m.emissiveIntensity = 1; m.cull = CULLFACE_NONE;
    if (opts && opts.opacity != null) { m.opacity = opts.opacity; m.blendType = 2; m.depthWrite = !!(opts && opts.depthWrite); }
    m.update();
    return m;
}
function imageMaterial(app, texture) {
    const m = new StandardMaterial();
    m.useLighting = false; m.diffuse = new Color(0, 0, 0);
    m.emissive = new Color(1, 1, 1); m.emissiveMap = texture; m.emissiveIntensity = 1; m.cull = CULLFACE_NONE;
    m.update();
    return m;
}
function makeQuad(app, name) { const e = new Entity(name, app); e.addComponent('render'); return e; }
function setQuadTransform(e, center, normal, width, height, gap) {
    const yaw = Math.atan2(normal[0], normal[2]) * 180 / Math.PI;
    e.setPosition(center[0] + normal[0] * gap, center[1] + normal[1] * gap, center[2] + normal[2] * gap);
    e.setEulerAngles(0, yaw, 0);
    e.setLocalScale(width, height, 1);
}
function placeholderTexture(app, selected) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 512;
    const g = c.getContext('2d'); g.clearRect(0, 0, 512, 512);
    g.strokeStyle = selected ? 'rgba(216,255,61,0.95)' : 'rgba(255,255,255,0.85)';
    g.lineWidth = selected ? 12 : 6; g.setLineDash([26, 18]); g.strokeRect(16, 16, 480, 480); g.setLineDash([]);
    g.lineWidth = 8; g.beginPath();
    if (selected) { g.moveTo(256, 200); g.lineTo(256, 312); g.moveTo(200, 256); g.lineTo(312, 256); }
    else { g.moveTo(256, 212); g.lineTo(256, 300); g.moveTo(212, 256); g.lineTo(300, 256); }
    g.stroke();
    const tex = new Texture(app.graphicsDevice, { width: 512, height: 512, name: 'placeholder' });
    tex.setSource(c); tex.addressU = 0; tex.addressV = 0; tex.minFilter = 5; tex.magFilter = 1;
    return tex;
}
function getTexture(url) {
    if (state.textures.has(url)) return state.textures.get(url);
    const app = state.viewer.app;
    const asset = new Asset(url, 'texture', { url });
    const p = new Promise((resolve, reject) => {
        asset.on('load', () => { const tex = asset.resource; tex.addressU = 0; tex.addressV = 0; tex.anisotropy = 4; resolve(tex); });
        asset.on('error', reject);
        app.assets.add(asset); app.assets.load(asset);
    });
    state.textures.set(url, p);
    return p;
}
function initScene() {
    const app = state.viewer.app;
    state.frameMat = solidMaterial(app, [0.035, 0.032, 0.03]);
    const mkPh = (tex) => {
        const m = solidMaterial(app, [1, 1, 1], { opacity: 0.6, depthWrite: false });
        m.emissiveMap = tex; m.blendType = 2; m.depthWrite = false; m.update();
        return m;
    };
    state.placeholderMat = mkPh(placeholderTexture(app, false));
    state.placeholderSelMat = mkPh(placeholderTexture(app, true));
    syncSlotEntities();
    renderTray();
}
const slotPlaceholderSize = (slot) => ({ w: Math.max(0.25, slot.w * 0.84), h: Math.max(0.25, slot.h * 0.84) });
function createSlotEntity(slot) {
    const app = state.viewer.app;
    const mesh = makeQuadMesh(app);
    const group = new Entity('slot-' + slot.id, app);
    app.root.addChild(group);
    const ph = makeQuad(app, 'ph-' + slot.id);
    ph.render.meshInstances = [new MeshInstance(mesh, state.placeholderMat, ph)];
    app.root.addChild(ph);
    const se = { group, placeholder: ph, mesh };
    state.slotEntities.set(slot.id, se);
    updateSlotEntityTransform(slot, se);
    return se;
}
function updateSlotEntityTransform(slot, se) {
    const sz = slotPlaceholderSize(slot);
    setQuadTransform(se.placeholder, slot.pos, slot.normal, sz.w, sz.h, 0.018);
}
function syncSlotEntities() {
    if (!state.gallery || !state.viewer) return;
    const valid = new Set(state.gallery.slots.map((s) => s.id));
    for (const [id, se] of Array.from(state.slotEntities.entries())) {
        if (!valid.has(id)) {
            try { se.group.destroy(); se.placeholder.destroy(); } catch (e) { /* ignore */ }
            state.slotEntities.delete(id);
        }
    }
    for (const slot of state.gallery.slots) {
        const se = state.slotEntities.get(slot.id) || createSlotEntity(slot);
        updateSlotEntityTransform(slot, se);
    }
    refreshPlaceholders();
}
function refreshPlaceholders() {
    if (!state.gallery) return;
    const editing = state.edit.active;
    for (const slot of state.gallery.slots) {
        const se = state.slotEntities.get(slot.id);
        if (!se) continue;
        se.placeholder.enabled = editing ? true : !state.placed.has(slot.id);
        const mat = editing && state.edit.selectedId === slot.id ? state.placeholderSelMat : state.placeholderMat;
        se.placeholder.render.meshInstances[0].material = mat;
    }
}
function fitArtwork(aspect, slot) {
    let w = slot.w, h = w / aspect;
    if (h > slot.h) { h = slot.h; w = h * aspect; }
    return { w, h };
}

// ------------------------------------------------------------------ hanging works
async function hang(slotId, uid) {
    const slot = slotById(slotId), item = state.byUid.get(uid);
    if (!slot || !item || !state.viewer) return;
    unhang(slotId, false);
    const app = state.viewer.app;
    const se = state.slotEntities.get(slotId) || createSlotEntity(slot);
    const aspect = (item.image && item.image.width && item.image.height) ? item.image.width / item.image.height : 1.4;
    const size = fitArtwork(aspect, slot);
    const frame = makeQuad(app, 'frame-' + slotId);
    frame.render.meshInstances = [new MeshInstance(se.mesh, state.frameMat, frame)];
    setQuadTransform(frame, slot.pos, slot.normal, size.w + 0.075, size.h + 0.075, FRAME_GAP);
    app.root.addChild(frame);
    const art = makeQuad(app, 'art-' + slotId);
    art.render.meshInstances = [new MeshInstance(se.mesh, solidMaterial(app, [0.07, 0.07, 0.07]), art)];
    setQuadTransform(art, slot.pos, slot.normal, size.w, size.h, ART_GAP);
    app.root.addChild(art);
    se.frame = frame; se.art = art; se.uid = uid;
    state.placed.set(slotId, uid);
    state.overlays.set(slotId, { center: slot.pos, normal: slot.normal, w: size.w, h: size.h });
    refreshPlaceholders(); renderTray(); saveLayout();
    const url = item.image && (item.image.detail || item.image.thumb);
    if (url) {
        try {
            const tex = await getTexture(url);
            if (state.placed.get(slotId) !== uid || !se.art) return;
            se.art.render.meshInstances[0].material = imageMaterial(app, tex);
        } catch (e) { /* keep dark panel */ }
    }
}
function unhang(slotId, save = true) {
    const se = state.slotEntities.get(slotId);
    if (!se || !state.placed.has(slotId)) return;
    if (se.art) { try { se.art.destroy(); } catch (e) { /* ignore */ } se.art = null; }
    if (se.frame) { try { se.frame.destroy(); } catch (e) { /* ignore */ } se.frame = null; }
    se.uid = null;
    state.placed.delete(slotId); state.overlays.delete(slotId);
    refreshPlaceholders(); renderTray();
    if (state.cardUid && !Array.from(state.placed.values()).includes(state.cardUid)) closeCard();
    if (save) saveLayout();
}
function clearWorks(save = true) {
    for (const slotId of Array.from(state.placed.keys())) unhang(slotId, false);
    if (save) saveLayout();
}
function nextUnhungItem() { const hung = new Set(state.placed.values()); return state.ownItems.find((it) => !hung.has(it.uid)) || null; }
function hangAll() {
    const hung = new Set(state.placed.values());
    for (const item of state.ownItems) {
        if (!freeSlots().length) break;
        if (hung.has(item.uid)) continue;
        hang(nextFreeSlot().id, item.uid);
    }
}
function toggleItem(uid) {
    const existing = Array.from(state.placed.entries()).find(([, v]) => v === uid);
    if (existing) { unhang(existing[0]); return; }
    const slot = nextFreeSlot();
    if (!slot) { showToast('Wall is full — remove a work first'); return; }
    hang(slot.id, uid);
}
function restoreWorks() {
    if (!state.gallery || !state.viewer) return;
    clearWorks(false);
    const key = layoutKey();
    let restored = false;
    if (key) {
        try {
            const raw = localStorage.getItem(key);
            if (raw) {
                const obj = JSON.parse(raw);
                const uids = new Set(state.ownItems.map((it) => it.uid));
                for (const slot of state.gallery.slots) {
                    const uid = obj[slot.id];
                    if (uid && uids.has(uid)) { hang(slot.id, uid); restored = true; }
                }
            }
        } catch (e) { /* ignore */ }
    }
    if (!restored) {
        for (const item of state.ownItems) {
            if (!freeSlots().length) break;
            hang(nextFreeSlot().id, item.uid);
        }
    }
    renderTray();
}

// ------------------------------------------------------------------ picking
function rayFromClick(cx, cy) {
    const app = state.viewer && state.viewer.app;
    if (!app) return null;
    const canvas = app.graphicsDevice.canvas;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const camEnt = app.root.findByName('camera');
    const cam = camEnt && camEnt.camera;
    if (!cam) return null;
    const px = cx - rect.left, py = cy - rect.top;
    let near, far;
    try {
        near = cam.screenToWorld(px, py, cam.nearClip, undefined, rect.width, rect.height);
        far = cam.screenToWorld(px, py, cam.farClip, undefined, rect.width, rect.height);
    } catch (e) { return null; }
    if (!near || !far) return null;
    const dir = norm([far.x - near.x, far.y - near.y, far.z - near.z]);
    const camP = camEnt.getPosition();
    return { o: [near.x, near.y, near.z], d: dir, camP: [camP.x, camP.y, camP.z], rect };
}

function hitSlotAtRay(ray, onlyPlaced) {
    if (!ray || !state.gallery) return null;
    const { o, d } = ray;
    let best = null;
    for (const slot of state.gallery.slots) {
        const placed = state.placed.has(slot.id);
        if (onlyPlaced && !placed) continue;
        const n = slot.normal;
        const c = [slot.pos[0] + n[0] * 0.028, slot.pos[1], slot.pos[2] + n[2] * 0.028];
        const denom = n[0] * d[0] + n[2] * d[2];
        if (Math.abs(denom) < 1e-5) continue;
        const t = ((c[0] - o[0]) * n[0] + (c[2] - o[2]) * n[2]) / denom;
        if (t <= 0.05) continue;
        const px = o[0] + d[0] * t, py = o[1] + d[1] * t, pz = o[2] + d[2] * t;
        const right = norm([n[2], 0, -n[0]]);
        const lx = (px - c[0]) * right[0] + (pz - c[2]) * right[2];
        const ly = py - c[1];
        let hw, hh;
        if (placed) { const ov = state.overlays.get(slot.id); hw = ov.w / 2; hh = ov.h / 2; }
        else { const sz = slotPlaceholderSize(slot); hw = sz.w / 2; hh = sz.h / 2; }
        if (Math.abs(lx) <= hw && Math.abs(ly) <= hh) {
            if (!best || t < best.t) best = { slot, t };
        }
    }
    return best ? best.slot : null;
}

// ------------------------------------------------------------------ interaction
function bindCanvasClicks() {
    const getCanvas = () => state.viewer && state.viewer.app && state.viewer.app.graphicsDevice.canvas;
    let down = null;
    document.addEventListener('pointerdown', (e) => {
        const c = getCanvas();
        if (!c || e.target !== c || e.button !== 0 || document.pointerLockElement === c) { down = null; return; }
        down = { x: e.clientX, y: e.clientY, t: performance.now() };
    }, true);
    document.addEventListener('pointerup', (e) => {
        const c = getCanvas();
        if (!down || !c || e.button !== 0 || document.pointerLockElement === c) { down = null; return; }
        const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
        const dt = performance.now() - down.t;
        const wasClick = moved <= 6 && dt <= 650;
        down = null;
        if (!wasClick) return;
        if (state.edit.active) {
            if (e.target === c) { e.stopImmediatePropagation(); e.preventDefault(); handleEditClick(e.clientX, e.clientY); }
            return;
        }
        if (e.target !== c) return;
        const ray = rayFromClick(e.clientX, e.clientY);
        const hitArt = hitSlotAtRay(ray, true);
        if (hitArt && state.placed.has(hitArt.id)) { openCard(state.placed.get(hitArt.id)); return; }
        const hitAny = hitSlotAtRay(ray, false);
        if (hitAny && !state.placed.has(hitAny.id)) {
            const item = nextUnhungItem();
            if (item) hang(hitAny.id, item.uid); else showToast('No works left to hang');
            return;
        }
        closeCard();
        if (state.viewsOpen) toggleViews(false);
        if (state.galleriesOpen) toggleGalleries(false);
    }, true);
}

// ------------------------------------------------------------------ admin edit mode
function newSlotId() {
    const used = new Set(state.gallery.slots.map((s) => s.id));
    for (let i = 1; i < 500; i++) { const id = 'S' + i; if (!used.has(id)) return id; }
    return 'S' + Date.now();
}

async function handleEditClick(cx, cy) {
    if (!state.edit.active || !state.gallery) return;
    const ray = rayFromClick(cx, cy);
    if (!ray) return;
    const hit = hitSlotAtRay(ray, false);
    if (hit) { selectEditSlot(hit.id); return; }
    if (!state.picker) { showToast('Scene is still loading'); return; }
    const u = (cx - ray.rect.left) / ray.rect.width;
    const v = (cy - ray.rect.top) / ray.rect.height;
    if (u < 0 || u > 1 || v < 0 || v > 1) return;
    let res = null;
    try { res = await state.picker.pickSurface(u, v); } catch (e) { res = null; }
    if (!state.edit.active) return;
    if (!res) { showToast('Point at a wall to place a placeholder'); return; }
    let nx = res.normal.x, nz = res.normal.z;
    const ln = Math.hypot(nx, nz);
    if (ln < 0.35) { showToast('That surface is too flat — point at a wall'); return; }
    nx /= ln; nz /= ln;
    const pos = [res.position.x, res.position.y, res.position.z];
    const dist = Math.hypot(pos[0] - ray.camP[0], pos[1] - ray.camP[1], pos[2] - ray.camP[2]);
    if (!(dist > 0.4) || dist > 150) { showToast('Point at a wall to place a placeholder'); return; }
    if (nx * (ray.camP[0] - pos[0]) + nz * (ray.camP[2] - pos[2]) < 0) { nx = -nx; nz = -nz; }
    const roundPos = pos.map((x) => Math.round(x * 1000) / 1000);
    const normal = [Math.round(nx * 100000) / 100000, 0, Math.round(nz * 100000) / 100000];
    if (state.edit.pendingMoveId) {
        const slot = slotById(state.edit.pendingMoveId);
        state.edit.pendingMoveId = null;
        if (slot) {
            slot.pos = roundPos; slot.normal = normal;
            const se = state.slotEntities.get(slot.id);
            if (se) updateSlotEntityTransform(slot, se);
            markEditDirty(); selectEditSlot(slot.id); renderEditPanel();
            showToast('Placeholder moved');
        }
        return;
    }
    // If the click lands on an existing placeholder's spot (double-click / drift), select it.
    const near = state.gallery.slots.find((s) => Math.hypot(s.pos[0] - roundPos[0], s.pos[2] - roundPos[2]) < 0.45 && (s.normal[0] * normal[0] + s.normal[2] * normal[2]) > 0.85);
    if (near) {
        selectEditSlot(near.id);
        return;
    }
    const slot = { id: newSlotId(), pos: roundPos, normal, w: 1.2, h: 1.0 };
    state.gallery.slots.push(slot);
    createSlotEntity(slot);
    refreshPlaceholders(); markEditDirty(); selectEditSlot(slot.id); renderEditPanel();
}

function selectEditSlot(id) {
    state.edit.selectedId = id;
    state.edit.pendingMoveId = null;
    refreshPlaceholders(); renderEditPanel();
}
function markEditDirty() {
    state.edit.dirty = true;
    const btn = $('#edit-save');
    if (btn) btn.textContent = 'Save *';
}

function enterEditMode() {
    if (!state.isAdmin) { showToast('Admin wallet only'); return; }
    if (!state.viewer || !state.gallery) return;
    state.edit.active = true; state.edit.selectedId = null; state.edit.pendingMoveId = null;
    state.edit.dirty = false;
    state.edit.layoutBackup = new Map(state.placed);
    state.edit.savedJson = JSON.stringify(state.gallery);
    clearWorks(false);
    for (const se of state.slotEntities.values()) {
        se.placeholder.enabled = true;
        se.placeholder.render.meshInstances[0].material = state.placeholderMat;
        if (se.art) { try { se.art.destroy(); } catch (e) { /* ignore */ } se.art = null; }
        if (se.frame) { try { se.frame.destroy(); } catch (e) { /* ignore */ } se.frame = null; }
    }
    closeCard(); toggleTray(false); toggleViews(false); toggleGalleries(false);
    const panel = $('#edit'); if (panel) panel.hidden = false;
    const saveBtn = $('#edit-save'); if (saveBtn) saveBtn.textContent = 'Save';
    document.body.classList.add('editing');
    const hint = document.querySelector('#hint span');
    if (hint) hint.textContent = 'Click a wall to add a placeholder · click one to edit · drag to look';
    renderEditPanel();
}

function exitEditMode(revert = true) {
    if (!state.edit.active) return;
    if (revert && state.edit.dirty) {
        try {
            const saved = JSON.parse(state.edit.savedJson);
            const idx = state.gallery && state.rooms.galleries.findIndex((g) => g.id === state.gallery.id);
            if (idx >= 0) { state.rooms.galleries[idx] = saved; state.gallery = saved; syncSlotEntities(); }
        } catch (e) { /* ignore */ }
        showToast('Unsaved placeholder changes discarded');
    }
    state.edit.active = false; state.edit.selectedId = null; state.edit.pendingMoveId = null; state.edit.dirty = false;
    const panel = $('#edit'); if (panel) panel.hidden = true;
    document.body.classList.remove('editing');
    const hint = document.querySelector('#hint span');
    if (hint) hint.textContent = 'Drag to look · W A S D to walk · click a work';
    const backup = state.edit.layoutBackup;
    state.edit.layoutBackup = null;
    if (backup && state.viewer) {
        clearWorks(false);
        for (const [slotId, uid] of backup.entries()) {
            if (slotById(slotId) && state.byUid.get(uid)) hang(slotId, uid);
        }
        if (!backup.size) restoreWorks();
    }
    refreshPlaceholders();
    renderTray();
}

function renderEditPanel() {
    if (!state.edit.active || !state.gallery) return;
    const sel = state.edit.selectedId ? slotById(state.edit.selectedId) : null;
    const selBox = $('#edit-sel');
    if (selBox) {
        selBox.hidden = !sel;
        if (sel) {
            const wIn = $('#edit-w'), hIn = $('#edit-h');
            if (wIn) wIn.value = sel.w;
            if (hIn) hIn.value = sel.h;
            const moveBtn = $('#edit-move');
            if (moveBtn) moveBtn.textContent = state.edit.pendingMoveId ? 'Click a spot…' : 'Move';
        }
    }
    const cnt = $('#edit-count');
    if (cnt) cnt.textContent = state.gallery.slots.length + ' placeholder' + (state.gallery.slots.length === 1 ? '' : 's');
}

async function saveRoomsConfig() {
    const payload = { rooms: state.rooms };
    const post = () => fetch('/api/organization', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    let res = await post();
    if (res.status === 401) {
        const authed = await ensureAdminSession();
        if (authed) res = await post();
    }
    let data = {};
    try { data = await res.json(); } catch (e) { data = {}; }
    if (res.ok) {
        if (data.organization && data.organization.rooms) {
            state.rooms = normalizeRooms(data.organization.rooms);
            state.gallery = galleryById(state.galleryId) || state.gallery;
        }
        state.edit.dirty = false;
        state.edit.savedJson = JSON.stringify(state.gallery);
        const btn = $('#edit-save'); if (btn) btn.textContent = 'Saved ✓';
        renderEditPanel();
        showToast('Placeholders saved');
    } else {
        showToast((data && (data.error || data.message)) || 'Could not save');
    }
}

async function setOpeningView() {
    if (!state.edit.active || !state.viewer) return;
    const camEnt = state.viewer.app.root.findByName('camera');
    if (!camEnt) return;
    const p = camEnt.getPosition(), f = camEnt.forward;
    const r3 = (x) => Math.round(x * 1000) / 1000;
    state.gallery.initial = {
        position: [r3(p.x), r3(p.y), r3(p.z)],
        target: [r3(p.x + f.x * 0.55), r3(p.y + f.y * 0.55), r3(p.z + f.z * 0.55)],
        fov: Math.round(camEnt.camera.fov * 10) / 10
    };
    markEditDirty();
    showToast('Opening view set — save to keep it');
}

async function discardEdit() {
    try {
        const res = await fetch('/api/organization', { headers: { Accept: 'application/json' } });
        if (res.ok) {
            const data = await res.json();
            if (data.organization && data.organization.rooms) {
                state.rooms = normalizeRooms(data.organization.rooms);
                state.gallery = galleryById(state.galleryId) || state.gallery;
            }
        }
    } catch (e) { /* ignore */ }
    state.edit.dirty = false; state.edit.selectedId = null;
    state.edit.savedJson = JSON.stringify(state.gallery);
    syncSlotEntities();
    const btn = $('#edit-save'); if (btn) btn.textContent = 'Save';
    renderEditPanel();
    showToast('Reverted to saved placeholders');
}

// ------------------------------------------------------------------ card / tray / views / galleries UI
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
        (!state.edit.active ? '<button class="card-btn" id="card-remove">Remove</button>' : '') +
        '</div>';
    card.hidden = false;
    $('#card-close').addEventListener('click', closeCard);
    const rm = $('#card-remove');
    if (rm) rm.addEventListener('click', () => { if (slotId) unhang(slotId); closeCard(); });
}
function closeCard() {
    state.cardUid = null;
    const card = $('#card');
    if (card) { card.hidden = true; card.innerHTML = ''; }
}
function trayGridHtml(items) {
    const hung = new Set(state.placed.values());
    return '<div class="tray-grid">' + items.map((it) => {
        const img = it.image || {};
        const on = hung.has(it.uid);
        return '<button class="tray-item' + (on ? ' on' : '') + '" data-uid="' + esc(it.uid) + '" title="' + esc(it.name || '') + '">' +
            '<img src="/' + esc(img.thumb || img.detail || '') + '" loading="lazy" alt="">' +
            '<span class="tray-item-name">' + esc(it.name || 'Untitled') + '</span></button>';
    }).join('') + '</div>';
}
function renderTray() {
    const body = $('#tray-body');
    if (!body) return;
    const addr = state.wallet && state.wallet.tez && state.wallet.tez.address;
    const count = $('#tray-count');
    if (count) count.textContent = state.ownItems.length ? String(state.ownItems.length) : '';
    let html = '';
    if (!addr || state.access !== 'ok') {
        html = '<div class="tray-empty"><p>Connect a wallet that holds a Janis work to hang it here.</p></div>';
    } else if (state.ownedLoading) {
        html = '<div class="tray-empty"><p>Reading your wallet…</p></div>';
    } else if (!state.ownItems.length) {
        html = '<div class="tray-empty"><p>No works from Janis in this wallet yet.</p><p class="dim">' + esc(shortAddr(addr)) + '</p></div>';
    } else {
        if (state.isPreview) html += '<div class="tray-note">Preview works — this wallet holds no Janis pieces.</div>';
        html += trayGridHtml(state.ownItems);
    }
    body.innerHTML = html;
    body.querySelectorAll('.tray-item').forEach((btn) => btn.addEventListener('click', () => toggleItem(btn.dataset.uid)));
    const foot = $('#tray-foot');
    if (foot) foot.hidden = !(addr && state.ownItems.length && state.access === 'ok');
    const hangAllBtn = $('#tray-hang-all');
    if (hangAllBtn) {
        const hung = new Set(state.placed.values());
        hangAllBtn.disabled = !state.ownItems.length || !freeSlots().length || state.ownItems.every((it) => hung.has(it.uid));
    }
}
function renderViews() {
    const el = $('#views');
    if (!el || !state.gallery) return;
    const views = state.gallery.views || [];
    el.innerHTML = views.map((v, i) => '<button class="view-item" data-i="' + i + '">' + esc(v.name) + '</button>').join('') ||
        '<div class="view-item dim">No saved views</div>';
    el.querySelectorAll('.view-item[data-i]').forEach((b) => b.addEventListener('click', () => {
        try { state.viewer.selectAnnotation(Number(b.dataset.i)); } catch (e) { /* ignore */ }
        toggleViews(false);
    }));
}
function renderGalleries() {
    const el = $('#galleries');
    if (!el || !state.rooms) return;
    el.innerHTML = state.rooms.galleries.map((g) => {
        const on = g.id === state.galleryId;
        return '<button class="gallery-item' + (on ? ' on' : '') + '" data-gid="' + esc(g.id) + '">' +
            '<img src="' + esc(g.scene.posterUrl || '') + '" alt="" loading="lazy">' +
            '<span><b>' + esc(g.name) + '</b><em>' + g.slots.length + ' places</em></span></button>';
    }).join('');
    el.querySelectorAll('.gallery-item').forEach((b) => b.addEventListener('click', () => { switchGallery(b.dataset.gid); toggleGalleries(false); }));
}
function toggleTray(force) {
    state.trayOpen = force != null ? force : !state.trayOpen;
    const tray = $('#tray'); if (tray) tray.hidden = !state.trayOpen;
    if (state.trayOpen) { renderTray(); toggleViews(false); toggleGalleries(false); }
}
function toggleViews(force) {
    state.viewsOpen = force != null ? force : !state.viewsOpen;
    const el = $('#views'); if (el) el.hidden = !state.viewsOpen;
    if (state.viewsOpen) { renderViews(); toggleTray(false); toggleGalleries(false); }
}
function toggleGalleries(force) {
    state.galleriesOpen = force != null ? force : !state.galleriesOpen;
    const el = $('#galleries'); if (el) el.hidden = !state.galleriesOpen;
    if (state.galleriesOpen) { renderGalleries(); toggleTray(false); toggleViews(false); }
}
let toastTimer = null;
function showToast(text) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = text; el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('on'), 2600);
}
function updateModeBtn() {
    const b = $('#btn-mode');
    if (!b || !state.viewer) return;
    const mode = state.viewer.state.cameraMode;
    b.textContent = mode === 'orbit' ? 'Walk' : 'Look';
    b.title = mode === 'orbit' ? 'Walk through the gallery (W A S D)' : 'Back to look-around';
    const hint = document.querySelector('#hint span');
    if (hint && !state.edit.active) {
        hint.textContent = mode === 'orbit' ? 'Drag to look · W A S D to walk · click a work' : 'W A S D to walk · drag to look · Esc frees the cursor';
    }
}
function toggleMode() {
    const v = state.viewer;
    if (!v) return;
    if (v.state.cameraMode === 'orbit') { try { v.state.gamingControls = false; v.state.cameraMode = 'fly'; } catch (e) { /* ignore */ } }
    else {
        if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) { /* ignore */ } }
        try { v.state.gamingControls = false; v.state.cameraMode = 'orbit'; } catch (e) { /* ignore */ }
    }
    updateModeBtn();
}
function updateBar() {
    const nameEl = $('#bar-gallery-name');
    if (nameEl) nameEl.textContent = state.gallery ? state.gallery.name : 'Room';
    const btnWallet = $('#btn-wallet');
    if (btnWallet) {
        const tez = state.wallet && state.wallet.tez && state.wallet.tez.address;
        btnWallet.textContent = tez ? 'Tezos ' + shortAddr(tez) : 'Connect';
        btnWallet.classList.toggle('connected', !!tez);
    }
    const editBtn = $('#btn-edit');
    if (editBtn) editBtn.hidden = !(state.isAdmin && state.access === 'ok' && state.viewer);
    renderViews(); renderGalleries();
}

// ------------------------------------------------------------------ wallet + ownership
function shortAddr(a) { a = String(a || ''); return a.length > 12 ? a.slice(0, 5) + '…' + a.slice(-4) : a; }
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
                window.JanisWallet.onChange((st) => { state.wallet = st || { tez: null, evm: null }; onWalletChange(); });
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
        const st0 = window.JanisWallet.getState ? window.JanisWallet.getState() : null;
        if (!(st0 && st0.tez && st0.tez.address)) {
            showToast('Approve the connection in your Tezos wallet…');
            await window.JanisWallet.connectTezos();
        }
        state.wallet = window.JanisWallet.getState() || state.wallet;
        await onWalletChange();
    } catch (err) { showToast(((err && err.message) || 'Wallet connection cancelled').slice(0, 120)); }
}
function disconnectWallet() {
    try { if (window.JanisWallet) window.JanisWallet.disconnectTezos(); } catch (e) { /* ignore */ }
    state.wallet = { tez: null, evm: null };
    onWalletChange();
}
function restoreWallet() {
    let persisted = null;
    try { persisted = localStorage.getItem('beacon:active-account'); } catch (e) { /* ignore */ }
    if (!persisted || persisted === 'undefined' || persisted === 'null') return Promise.resolve(false);
    return loadWalletScript().then(() => window.JanisWallet.restore()).then((st) => {
        state.wallet = st || { tez: null, evm: null };
        return onWalletChange();
    }).catch(() => false);
}
function ownedKey(it) {
    if (!it || it.platform !== 'objkt' || !it.contract || it.token_id == null) return '';
    return 'tez:' + it.contract + ':' + String(it.token_id);
}
async function fetchOwned(tez) {
    const contracts = Array.from(new Set(state.catalog.filter((it) => it.platform === 'objkt' && it.contract && it.token_id != null).map((it) => it.contract)));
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
        for (const it of state.catalog) {
            if (it.platform !== 'objkt' || !Array.isArray(it.holders)) continue;
            if (it.holders.some((h) => h && h.address === tez)) { const k = ownedKey(it); if (k) keys.add(k); }
        }
    }
    const items = state.catalog.filter((it) => { const k = ownedKey(it); return k && keys.has(k); });
    items.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    return items;
}
function pickPreviewItems() {
    const chosen = []; const cols = new Set();
    for (const it of state.catalog) {
        if (!it.image || !it.image.thumb || it.video) continue;
        if (chosen.length >= 8) break;
        if (cols.has(it.collection_slug) && state.catalog.length > 40) continue;
        cols.add(it.collection_slug); chosen.push(it);
    }
    return chosen;
}
async function ensureAdminSession() {
    const tez = state.wallet && state.wallet.tez && state.wallet.tez.address;
    if (!tez || !window.JanisWallet || typeof window.JanisWallet.signAdminPayload !== 'function') return false;
    try {
        showToast('Sign the admin message in your wallet…');
        const chRes = await fetch('/api/admin/nonce', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address: tez }) });
        const ch = await chRes.json();
        const signed = await window.JanisWallet.signAdminPayload(ch.payload);
        const sRes = await fetch('/api/admin/session', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ address: tez, challenge: ch.challenge, signature: signed.signature, publicKey: signed.publicKey || null })
        });
        return sRes.ok;
    } catch (e) { return false; }
}

// ------------------------------------------------------------------ access gate
function showGate(reason) {
    state.access = 'locked'; state.gateReason = reason || 'connect';
    destroyViewer();
    const gate = $('#gate');
    if (!gate) return;
    gate.hidden = false;
    document.body.classList.add('gated');
    const g = galleryById((state.rooms && state.rooms.default) || '') || (state.rooms && state.rooms.galleries && state.rooms.galleries[0]);
    if (g && g.scene.posterUrl) gate.style.setProperty('--gate-poster', 'url("' + g.scene.posterUrl + '")');
    const msg = $('#gate-msg'), btn = $('#gate-btn'), unlink = $('#gate-unlink');
    const tez = state.wallet && state.wallet.tez && state.wallet.tez.address;
    if (state.gateReason === 'none') {
        if (msg) msg.innerHTML = 'This wallet holds no Janis works yet.<br><code>' + esc(tez || '') + '</code>';
        if (btn) btn.textContent = 'Connect another wallet';
        if (unlink) unlink.hidden = false;
    } else {
        if (msg) msg.textContent = 'An immersive room for collectors of Janis’s work.';
        if (btn) btn.textContent = 'Connect wallet';
        if (unlink) unlink.hidden = true;
    }
    updateBar(); renderTray();
}
function hideGate() {
    const gate = $('#gate'); if (gate) gate.hidden = true;
    document.body.classList.remove('gated');
}
async function evaluateAccess() {
    const addr = state.wallet && state.wallet.tez && state.wallet.tez.address;
    state.isAdmin = !!(addr && state.adminConfig && (state.adminConfig.tezos || []).includes(addr));
    if (!addr) { state.access = 'idle'; state.ownItems = []; state.isPreview = false; showGate('connect'); return; }
    state.access = 'checking'; state.ownedLoading = true;
    const gate = $('#gate');
    if (gate && !gate.hidden) { const msg = $('#gate-msg'); if (msg) msg.textContent = 'Checking this wallet…'; }
    let items = [];
    try { items = await fetchOwned(addr); } catch (e) { items = []; }
    if (state.wallet?.tez?.address !== addr) return;
    state.ownedLoading = false;
    if (items.length > 0) { state.ownItems = items; state.isPreview = false; await grantAccess(); return; }
    if (state.isAdmin) { state.ownItems = pickPreviewItems(); state.isPreview = true; await grantAccess(); return; }
    state.ownItems = []; state.isPreview = false; showGate('none');
}
async function grantAccess() {
    const wasLocked = state.access !== 'ok' || !state.viewer;
    state.access = 'ok';
    hideGate(); updateBar(); renderTray();
    if (wasLocked) {
        const params = new URLSearchParams(location.search);
        let want = params.get('g');
        if (!want || !galleryById(want)) { try { want = localStorage.getItem('janis-room-gallery'); } catch (e) { want = null; } }
        if (!want || !galleryById(want)) want = (state.rooms && state.rooms.default) || (state.rooms.galleries[0] && state.rooms.galleries[0].id);
        await switchGallery(want, true);
    } else if (state.edit.active) {
        exitEditMode(false); restoreWorks();
    } else {
        restoreWorks();
    }
}
async function onWalletChange() { updateBar(); await evaluateAccess(); }

// ------------------------------------------------------------------ galleries + persistence
function layoutKey() {
    const tez = state.wallet && state.wallet.tez && state.wallet.tez.address;
    return tez && state.galleryId ? 'janis-room:' + tez + ':' + state.galleryId : '';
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
async function switchGallery(gid, initial = false) {
    const g = galleryById(gid);
    if (!g || !state.rooms) return;
    if (state.edit.active) exitEditMode(false);
    saveLayout();
    state.galleryId = g.id; state.gallery = g;
    try { localStorage.setItem('janis-room-gallery', g.id); } catch (e) { /* ignore */ }
    try {
        const params = new URLSearchParams(location.search);
        params.set('g', g.id);
        history.replaceState(null, '', location.pathname + '?' + params.toString());
    } catch (e) { /* ignore */ }
    updateBar(); showVeil();
    await bootViewer();
}
function normalizeRooms(raw) {
    if (!raw || !Array.isArray(raw.galleries) || !raw.galleries.length) return { version: 1, default: '', galleries: [] };
    return raw;
}

// ------------------------------------------------------------------ boot
async function boot() {
    bindStaticUI(); renderViews(); renderTray();
    const [catalogRes, orgRes, adminRes] = await Promise.allSettled([
        fetch('/api/catalog').then((r) => r.json()),
        fetch('/api/organization').then((r) => r.json()),
        fetch('/api/admin/config').then((r) => r.json())
    ]);
    if (catalogRes.status === 'fulfilled') {
        const data = catalogRes.value || {};
        const all = Array.isArray(data.items) ? data.items : ((data.catalog && data.catalog.items) || []);
        state.catalog = all.filter((it) => {
            if (!it || it.burned) return false;
            const creators = Array.isArray(it.creators) ? it.creators : [];
            return it.platform === 'objkt' && creators.some((c) => c && c.address === CREATOR_ADDRESS);
        });
        for (const it of state.catalog) state.byUid.set(it.uid, it);
    }
    if (orgRes.status === 'fulfilled') {
        const org = orgRes.value && orgRes.value.organization;
        state.rooms = normalizeRooms(org && org.rooms);
    }
    if (adminRes.status === 'fulfilled' && adminRes.value) state.adminConfig = adminRes.value;
    if (!state.rooms || !state.rooms.galleries.length) {
        const gate = $('#gate'); if (gate) gate.hidden = false;
        const msg = $('#gate-msg'); if (msg) msg.textContent = 'No galleries are configured yet.';
        return;
    }
    await restoreWallet();
    if (state.access === 'idle') showGate('connect');
}

function bindStaticUI() {
    bindCanvasClicks();
    const on = (sel, ev, fn) => { const el = $(sel); if (el) el.addEventListener(ev, fn); };
    on('#btn-wallet', 'click', connectWallet);
    on('#btn-tray', 'click', () => toggleTray());
    on('#btn-views', 'click', () => toggleViews());
    on('#btn-gallery', 'click', () => toggleGalleries());
    on('#btn-mode', 'click', toggleMode);
    on('#btn-edit', 'click', () => { if (state.edit.active) exitEditMode(true); else enterEditMode(); });
    on('#tray-close', 'click', () => toggleTray(false));
    on('#tray-hang-all', 'click', () => { hangAll(); renderTray(); });
    on('#tray-clear', 'click', () => { clearWorks(); renderTray(); });
    on('#tray-disconnect', 'click', disconnectWallet);
    on('#btn-hint-close', 'click', () => { const h = $('#hint'); if (h) h.hidden = true; });
    on('#gate-btn', 'click', connectWallet);
    on('#gate-unlink', 'click', disconnectWallet);
    on('#edit-close', 'click', () => exitEditMode(true));
    on('#edit-save', 'click', saveRoomsConfig);
    on('#edit-discard', 'click', discardEdit);
    on('#edit-opening', 'click', setOpeningView);
    on('#edit-del', 'click', () => {
        if (!state.edit.selectedId || !state.gallery) return;
        const id = state.edit.selectedId;
        state.gallery.slots = state.gallery.slots.filter((s) => s.id !== id);
        state.edit.selectedId = null; state.edit.pendingMoveId = null;
        syncSlotEntities(); markEditDirty(); renderEditPanel();
    });
    on('#edit-move', 'click', () => {
        if (!state.edit.selectedId) return;
        state.edit.pendingMoveId = state.edit.selectedId;
        renderEditPanel();
        showToast('Click a wall spot to move the placeholder here');
    });
    const bindNum = (sel, key) => {
        const el = $(sel); if (!el) return;
        el.addEventListener('input', () => {
            if (!state.edit.selectedId) return;
            const slot = slotById(state.edit.selectedId);
            const v = parseFloat(el.value);
            if (!slot || !isFinite(v)) return;
            slot[key] = Math.round(Math.max(0.3, Math.min(4, v)) * 100) / 100;
            const se = state.slotEntities.get(slot.id);
            if (se) updateSlotEntityTransform(slot, se);
            markEditDirty();
        });
    };
    bindNum('#edit-w', 'w'); bindNum('#edit-h', 'h');
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const hadPanel = !!(state.cardUid || state.trayOpen || state.viewsOpen || state.galleriesOpen);
            if (state.edit.active) {
                if (state.edit.selectedId) { state.edit.selectedId = null; state.edit.pendingMoveId = null; refreshPlaceholders(); renderEditPanel(); return; }
                exitEditMode(true); return;
            }
            closeCard();
            if (state.trayOpen) toggleTray(false);
            if (state.viewsOpen) toggleViews(false);
            if (state.galleriesOpen) toggleGalleries(false);
            if (!hadPanel && state.viewer && state.viewer.state.cameraMode !== 'orbit') {
                if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (err) { /* ignore */ } }
                try { state.viewer.state.gamingControls = false; state.viewer.state.cameraMode = 'orbit'; } catch (err) { /* ignore */ }
                updateModeBtn();
            }
        }
        if ((e.key === 'Delete' || e.key === 'Backspace') && state.edit.active && state.edit.selectedId) {
            const id = state.edit.selectedId;
            state.gallery.slots = state.gallery.slots.filter((s) => s.id !== id);
            state.edit.selectedId = null;
            syncSlotEntities(); markEditDirty(); renderEditPanel();
        }
    });
}

// Debug/automation surface (used for local testing).
window.__room = {
    get state() { return state; },
    hang, unhang, toggleItem, hangAll, clearWorks,
    connectWallet, disconnectWallet,
    switchGallery, enterEditMode, exitEditMode, saveRoomsConfig, discardEdit, setOpeningView,
    toggleMode,
    view(i) { state.viewer.selectAnnotation(i); return state.gallery.views[i] ? state.gallery.views[i].name : null; },
    async simulateTez(address) {
        state.wallet = { tez: { address }, evm: null };
        await onWalletChange();
        return { access: state.access, own: state.ownItems.length, gallery: state.galleryId, isAdmin: state.isAdmin };
    }
};

boot().catch((err) => {
    console.error(err);
    const veil = $('#veil');
    if (veil) veil.innerHTML = '<div class="veil-in"><b>Could not load the gallery</b><span>' + esc((err && err.message) || err) + '</span></div>';
});
