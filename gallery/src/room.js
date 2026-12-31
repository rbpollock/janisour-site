// Janisour Room — a wallet-gated 3D mesh gallery.
// Built on the CC-BY "Richard's Art Gallery - Audio Tour" model by shinymagic,
// extended with Sculta-generated ring hallways so every Janis work fits.
// Owners hang the Janis works they hold; admin wallets edit the wall slots
// interactively in the scene. Bundled by esbuild into vendor/janis-room.js.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import './room.css';

const CREATOR_ADDRESS = 'tz1gDzSR3djNf3fqZQ55Hp6BZUtvijoMfjU1';
const FRAME_GAP = 0.016;
const ART_GAP = 0.04;

const state = {
    engine: null, ready: false,
    catalog: [], ownItems: [], isPreview: false, ownedLoading: false, byUid: new Map(),
    wallet: { tez: null, evm: null }, walletScript: null,
    adminConfig: { tezos: [], authed: false, writable: false }, isAdmin: false,
    access: 'idle', gateReason: '',
    rooms: null, gallery: null, galleryId: '',
    placed: new Map(), overlays: new Map(), artMeshes: new Map(), phMeshes: new Map(),
    frameInst: null, artGroup: null, phGroup: null, planeGeo: null, clickTargets: [],
    cardUid: null, trayOpen: false, viewsOpen: false, galleriesOpen: false,
    edit: { active: false, selectedId: null, pendingMoveId: null, dirty: false, layoutBackup: null, savedJson: '' },
    textures: new Map(), placeholderMat: null, placeholderSelMat: null,
    cam: { pos: new THREE.Vector3(15.3, 1.6, 0.35), yaw: 0, pitch: 0, fov: 75 }, mode: 'look',
    keys: new Set(), shift: false, tween: null, raycaster: new THREE.Raycaster(), drag: null, lastFrame: 0,
    slotMeta: new Map(), wallIndex: new Map(), ghost: null, ghostMats: null, dragWork: null, editDrag: null,
    buy: { armed: {}, pending: {}, owned: new Set() }, fx: [], soldBadges: new Map(), soldUids: new Set(),
    celebrated: new Set(), saleSnap: null, saleTimer: null, bannerTimer: null,
    joy: null, joyEl: null
};
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const galleryById = (id) => (state.rooms ? state.rooms.galleries.find((g) => g.id === id) : null) || null;
const slotById = (id) => (state.gallery ? state.gallery.slots.find((s) => s.id === id) : null);
const freeSlots = () => (state.gallery ? state.gallery.slots.filter((s) => !state.placed.has(s.id)) : []);
const nextFreeSlot = () => freeSlots()[0] || null;
const isReady = () => !!(state.engine && state.ready);
const slotPlaceholderSize = (slot) => ({ w: Math.max(0.25, slot.w * 0.84), h: Math.max(0.25, slot.h * 0.84) });
const fitArtwork = (aspect, slot) => { let w = slot.w, h = w / aspect; if (h > slot.h) { h = slot.h; w = h * aspect; } return { w, h }; };
const isTyping = () => { const t = document.activeElement; return !!(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)); };

// ------------------------------------------------------------------ valid wall space (from gallery.walls)
function getWalls() { return (state.gallery && Array.isArray(state.gallery.walls)) ? state.gallery.walls : []; }
function wallLength(w) {
    if (w.type === 'arc') return w.r * (w.a1 - w.a0) * Math.PI / 180;
    return Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
}
function wallPointAt(w, t, y) {
    if (w.type === 'arc') {
        const a = w.a0 * Math.PI / 180 + t / w.r;
        const ca = Math.cos(a), sa = Math.sin(a);
        return { pos: [w.c[0] + w.r * ca, y, w.c[1] + w.r * sa], normal: [-ca, 0, -sa] };
    }
    const dx = w.b[0] - w.a[0], dz = w.b[1] - w.a[1];
    const L = Math.hypot(dx, dz) || 1;
    return { pos: [w.a[0] + dx / L * t, y, w.a[1] + dz / L * t], normal: [w.n[0], 0, w.n[1]] };
}
function wallMatch(slot) {
    const p = slot.pos, n = slot.normal;
    let best = null;
    for (const w of getWalls()) {
        let t, perp, nx, nz;
        if (w.type === 'line') {
            const dx = w.b[0] - w.a[0], dz = w.b[1] - w.a[1], L = Math.hypot(dx, dz) || 1;
            const px = p[0] - w.a[0], pz = p[2] - w.a[1];
            perp = Math.abs(px * w.n[0] + pz * w.n[1]);
            if (perp > 0.3) continue;
            t = (px * dx + pz * dz) / L;
            if (t < -0.8 || t > L + 0.8) continue;
            nx = w.n[0]; nz = w.n[1];
        } else {
            const dx = p[0] - w.c[0], dz = p[2] - w.c[1], rr = Math.hypot(dx, dz) || 1e-6;
            perp = Math.abs(rr - w.r);
            if (perp > 0.35) continue;
            let rel = (Math.atan2(dz, dx) * 180 / Math.PI - w.a0) % 360;
            if (rel < 0) rel += 360;
            const span = w.a1 - w.a0;
            if (rel > span + 4) { if (rel < 360 - 4) continue; rel = 0; }
            t = rel * Math.PI / 180 * w.r;
            nx = -dx / rr; nz = -dz / rr;
        }
        const dot = n[0] * nx + n[2] * nz;
        if (dot < 0.7) continue;
        const score = perp + (1 - dot) * 1.2;
        if (!best || score < best.score) best = { wall: w, t: clamp(t, 0, wallLength(w)), score };
    }
    return best;
}
function wallIndexBuild() {
    state.slotMeta = new Map();
    state.wallIndex = new Map();
    for (const w of getWalls()) state.wallIndex.set(w.id, []);
    if (!state.gallery) return;
    for (const slot of state.gallery.slots) {
        const m = wallMatch(slot);
        if (!m) continue;
        const entry = { slot, wall: m.wall, t: m.t, y: slot.pos[1], w: slot.w, h: slot.h };
        if (!state.wallIndex.has(m.wall.id)) state.wallIndex.set(m.wall.id, []);
        state.wallIndex.get(m.wall.id).push(entry);
        state.slotMeta.set(slot.id, entry);
    }
}
function overlapsOnWall(wallId, t, y, w, h, ignoreId, margin = 0.06) {
    const list = state.wallIndex.get(wallId) || [];
    for (const e of list) {
        if (ignoreId && e.slot.id === ignoreId) continue;
        if (Math.abs(e.t - t) < (e.w + w) / 2 + margin && Math.abs(e.y - y) < (e.h + h) / 2 + margin) return true;
    }
    return false;
}
function findNearestSlotOnWall(wallId, t, y, maxDist, freeOnly) {
    const list = state.wallIndex.get(wallId) || [];
    let best = null;
    for (const e of list) {
        if (freeOnly && state.placed.has(e.slot.id)) continue;
        const d = Math.hypot(e.t - t, (e.y - y) * 1.1);
        if (d <= maxDist && (!best || d < best.d)) best = { slot: e.slot, d, entry: e };
    }
    return best ? best.slot : null;
}
function snapRayToWalls(ray) {
    if (!ray) return null;
    const o = ray.o, d = ray.d;
    let best = null;
    for (const w of getWalls()) {
        if (w.type === 'line') {
            const denom = d[0] * w.n[0] + d[2] * w.n[1];
            if (Math.abs(denom) < 1e-4) continue;
            const s = ((w.a[0] - o[0]) * w.n[0] + (w.a[1] - o[2]) * w.n[1]) / denom;
            if (s < 0.2 || s > 90) continue;
            const px = o[0] + d[0] * s, pz = o[2] + d[2] * s, py = o[1] + d[1] * s;
            const dx = w.b[0] - w.a[0], dz = w.b[1] - w.a[1], L = Math.hypot(dx, dz) || 1;
            const t = ((px - w.a[0]) * dx + (pz - w.a[1]) * dz) / L;
            if (t < 0 || t > L) continue;
            if (!best || s < best.rayDist) best = { wall: w, rayDist: s, t, y: py, pos: [px, py, pz], normal: [w.n[0], 0, w.n[1]] };
        } else {
            const ox = o[0] - w.c[0], oz = o[2] - w.c[1];
            const A = d[0] * d[0] + d[2] * d[2];
            if (A < 1e-8) continue;
            const B = 2 * (ox * d[0] + oz * d[2]);
            const C = ox * ox + oz * oz - w.r * w.r;
            const disc = B * B - 4 * A * C;
            if (disc < 0) continue;
            const sq = Math.sqrt(disc);
            for (const s of [(-B - sq) / (2 * A), (-B + sq) / (2 * A)]) {
                if (s < 0.2 || s > 80) continue;
                const px = o[0] + d[0] * s, pz = o[2] + d[2] * s, py = o[1] + d[1] * s;
                let rel = (Math.atan2(pz - w.c[1], px - w.c[0]) * 180 / Math.PI - w.a0) % 360;
                if (rel < 0) rel += 360;
                if (rel > (w.a1 - w.a0) + 1.5) continue;
                const rr = Math.hypot(px - w.c[0], pz - w.c[1]) || w.r;
                const nx = -(px - w.c[0]) / rr, nz = -(pz - w.c[1]) / rr;
                if (!best || s < best.rayDist) best = { wall: w, rayDist: s, t: rel * Math.PI / 180 * w.r, y: py, pos: [px, py, pz], normal: [nx, 0, nz] };
                break;
            }
        }
    }
    return best;
}
function clampSnap(hit, w, h) {
    if (!hit) return null;
    const wall = hit.wall, L = wallLength(wall);
    const pad = wall.pad || 0;
    const tLo = pad + w / 2, tHi = L - pad - w / 2;
    if (tHi < tLo - 1e-3) return null;
    const yLo = wall.y0 + h / 2, yHi = wall.y1 - h / 2;
    if (yHi < yLo - 1e-3) return null;
    const t = clamp(hit.t, tLo, tHi);
    const y = clamp(hit.y, yLo, yHi);
    const pn = wallPointAt(wall, t, y);
    return { wall, t, y, pos: pn.pos, normal: pn.normal };
}
function findFreeSpotOnWall(wall, t, y, w, h, ignoreId, maxNudge = 2.4) {
    if (!wall) return null;
    const L = wallLength(wall), pad = wall.pad || 0;
    const tLo = pad + w / 2, tHi = L - pad - w / 2;
    const yLo = wall.y0 + h / 2, yHi = wall.y1 - h / 2;
    if (tHi < tLo - 1e-3 || yHi < yLo - 1e-3) return null;
    const apply = (tt, yy) => { const pn = wallPointAt(wall, tt, yy); return { wall, t: tt, y: yy, pos: pn.pos, normal: pn.normal }; };
    const bt = clamp(t, tLo, tHi), by = clamp(y, yLo, yHi);
    if (!overlapsOnWall(wall.id, bt, by, w, h, ignoreId)) return apply(bt, by);
    for (let step = 0.05; step <= maxNudge; step += 0.05) {
        for (const sign of [1, -1]) {
            const tt = bt + sign * step;
            if (tt < tLo || tt > tHi) continue;
            if (!overlapsOnWall(wall.id, tt, by, w, h, ignoreId)) return apply(tt, by);
        }
    }
    for (let dy = 0.12; dy <= 1.1; dy += 0.12) {
        for (const sy of [1, -1]) {
            const yy = by + sy * dy;
            if (yy < yLo || yy > yHi) continue;
            for (let step = 0; step <= maxNudge; step += 0.05) {
                for (const sign of [1, -1]) {
                    const tt = clamp(bt + sign * step, tLo, tHi);
                    if (!overlapsOnWall(wall.id, tt, yy, w, h, ignoreId)) return apply(tt, yy);
                }
            }
        }
    }
    return null;
}
function snapPointToNetwork(pos, w, h, ignoreId) {
    let best = null;
    for (const wall of getWalls()) {
        if (wall.type === 'line') {
            const dx = wall.b[0] - wall.a[0], dz = wall.b[1] - wall.a[1], L = Math.hypot(dx, dz) || 1;
            const px = pos[0] - wall.a[0], pz = pos[2] - wall.a[1];
            const d = Math.abs(px * wall.n[0] + pz * wall.n[1]);
            const t = px * dx / L + pz * dz / L;
            if (t < -1.0 || t > L + 1.0) continue;
            if (!best || d < best.d) best = { wall, t, y: pos[1], d };
        } else {
            const dx = pos[0] - wall.c[0], dz = pos[2] - wall.c[1], rr = Math.hypot(dx, dz);
            const d = Math.abs(rr - wall.r);
            if (d > 1.5) continue;
            let rel = (Math.atan2(dz, dx) * 180 / Math.PI - wall.a0) % 360;
            if (rel < 0) rel += 360;
            if (rel > (wall.a1 - wall.a0) + 3) continue;
            if (!best || d < best.d) best = { wall, t: rel * Math.PI / 180 * wall.r, y: pos[1], d };
        }
    }
    if (!best) return null;
    return findFreeSpotOnWall(best.wall, best.t, best.y, w, h, ignoreId, 4.0);
}
const r3n = (x) => Math.round(x * 1000) / 1000;
const r5n = (x) => Math.round(x * 100000) / 100000;
function itemAspect(item) { return (item && item.image && item.image.width && item.image.height) ? item.image.width / item.image.height : 1.4; }
function trimNum(n) { const v = Number(n); if (!isFinite(v)) return String(n); return v.toLocaleString('en-US', { maximumFractionDigits: 4 }); }
function fmtNum(n) { const v = Number(n); return isFinite(v) ? trimNum(v) : String(n); }
function fmtPrice(L) { if (!L || L.price == null) return ''; return trimNum(L.price) + ' ' + (L.currency === 'ETH' ? 'ETH' : L.currency === 'XTZ' ? 'XTZ' : L.currency); }

// ------------------------------------------------------------------ touch / mobile controls
function initTouchUI() {
    const coarse = (window.matchMedia && (window.matchMedia('(pointer: coarse)').matches || window.matchMedia('(any-pointer: coarse)').matches || window.matchMedia('(hover: none)').matches)) ||
        ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
    if (coarse) document.body.classList.add('touch');
    if (!state.joyEl) {
        const base = document.createElement('div');
        base.id = 'joy'; base.setAttribute('aria-hidden', 'true');
        base.innerHTML = '<div id="joy-knob"></div>';
        document.body.appendChild(base);
        state.joyEl = base;
    }
    state.joy = { id: null, active: false, cx: 0, cy: 0, x: 0, y: 0 };
    updateJoyUI();
}
function updateJoyUI() {
    const el = state.joyEl, j = state.joy;
    if (!el || !j) return;
    if (j.active) {
        el.style.left = j.cx + 'px'; el.style.top = j.cy + 'px';
        el.style.right = 'auto'; el.style.bottom = 'auto';
        el.style.transform = 'translate(-50%, -50%)';
        el.classList.add('active');
    } else {
        el.style.left = ''; el.style.top = ''; el.style.right = ''; el.style.bottom = '';
        el.style.transform = ''; el.classList.remove('active');
    }
    const knob = document.getElementById('joy-knob');
    if (knob) knob.style.transform = 'translate(-50%, -50%) translate(' + ((j.active ? j.x * 46 : 0).toFixed(1)) + 'px,' + ((j.active ? j.y * 46 : 0).toFixed(1)) + 'px)';
}

// ------------------------------------------------------------------ veil
function showVeil(pct) {
    const v = $('#veil');
    if (v) { v.hidden = false; v.classList.remove('done'); }
    showVeilPct(pct == null ? 0 : pct);
}
function showVeilPct(pct) {
    const el = $('#veil-pct');
    if (el) el.textContent = Math.max(0, Math.min(100, Math.round(pct))) + '%';
}
function hideVeil() {
    const v = $('#veil'); if (!v) return;
    showVeilPct(100);
    v.classList.add('done');
    setTimeout(() => { v.hidden = true; }, 650);
}

// ------------------------------------------------------------------ three.js engine
function forwardVec() {
    const { yaw, pitch } = state.cam;
    return new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
}
function clampCamPos() {
    const p = state.cam.pos;
    p.x = clamp(p.x, -17.15, 33.15);
    p.z = clamp(p.z, -12.15, 12.15);
    p.y = clamp(p.y, 0.45, 3.3);
}
function applyCamera() {
    const e = state.engine; if (!e) return;
    e.camera.position.copy(state.cam.pos);
    e.camera.rotation.set(state.cam.pitch, state.cam.yaw, 0);
    if (Math.abs(e.camera.fov - state.cam.fov) > 1e-3) { e.camera.fov = state.cam.fov; e.camera.updateProjectionMatrix(); }
}
function setCameraFromView(v) {
    if (!v) return;
    const pos = v.position || [15.3, 1.6, 0.3];
    const target = v.target || [9.8, 1.42, 0];
    const dx = target[0] - pos[0], dy = target[1] - pos[1], dz = target[2] - pos[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    state.cam.pos.set(pos[0], pos[1], pos[2]);
    state.cam.yaw = Math.atan2(-dx, -dz);
    state.cam.pitch = Math.asin(clamp(dy / len, -1, 1));
    state.cam.fov = (v.fov || 75);
    state.tween = null;
    applyCamera();
}
function flyToView(v) {
    if (!v || !isReady()) return;
    const dpos = new THREE.Vector3(v.position[0], v.position[1], v.position[2]);
    const dx = v.target[0] - dpos.x, dy = v.target[1] - dpos.y, dz = v.target[2] - dpos.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    const toYaw = Math.atan2(-dx, -dz), toPitch = Math.asin(clamp(dy / len, -1, 1));
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setCameraFromView(v); return; }
    let dyaw = toYaw - state.cam.yaw;
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    state.tween = {
        t0: performance.now(), dur: 620,
        from: { pos: state.cam.pos.clone(), yaw: state.cam.yaw, pitch: state.cam.pitch, fov: state.cam.fov },
        to: { pos: dpos, yaw: state.cam.yaw + dyaw, pitch: toPitch, fov: v.fov || 75 }
    };
}
function resizeEngine() {
    const e = state.engine; if (!e) return;
    const room = $('#room');
    const w = (room && room.clientWidth) || innerWidth, h = (room && room.clientHeight) || innerHeight;
    e.renderer.setSize(w, h, false);
    e.camera.aspect = w / h;
    e.camera.updateProjectionMatrix();
}
function tick(now) {
    const e = state.engine; if (!e) return;
    const dt = Math.min(0.05, (now - (state.lastFrame || now)) / 1000 || 0.016);
    state.lastFrame = now;
    if (state.mode === 'walk' && state.keys.size) {
        let f = 0, r = 0;
        if (state.keys.has('w') || state.keys.has('arrowup')) f += 1;
        if (state.keys.has('s') || state.keys.has('arrowdown')) f -= 1;
        if (state.keys.has('d') || state.keys.has('arrowright')) r += 1;
        if (state.keys.has('a') || state.keys.has('arrowleft')) r -= 1;
        if (f || r) {
            const ln = Math.hypot(f, r) || 1;
            const sp = (state.shift ? 4.8 : 2.5) * dt / ln;
            const yaw = state.cam.yaw;
            const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
            const rx = Math.cos(yaw), rz = -Math.sin(yaw);
            state.cam.pos.x += (fx * f + rx * r) * sp;
            state.cam.pos.z += (fz * f + rz * r) * sp;
            clampCamPos();
        }
        state.cam.pos.y = 1.62;
    }
    const joy = state.joy;
    if (joy && joy.active && (Math.abs(joy.x) > 0.12 || Math.abs(joy.y) > 0.12)) {
        const f = -joy.y, r = joy.x;
        const m = Math.hypot(f, r) || 1;
        const sc = m > 1 ? 1 / m : 1;
        const yaw = state.cam.yaw;
        const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
        const rx = Math.cos(yaw), rz = -Math.sin(yaw);
        const sp = 2.6 * dt * sc;
        state.cam.pos.x += (fx * f + rx * r) * sp;
        state.cam.pos.z += (fz * f + rz * r) * sp;
        clampCamPos();
        state.cam.pos.y = 1.62;
        state.tween = null;
    }
    if (state.tween) {
        const tw = state.tween;
        const u = clamp((now - tw.t0) / tw.dur, 0, 1);
        const k = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
        state.cam.pos.lerpVectors(tw.from.pos, tw.to.pos, k);
        state.cam.yaw = tw.from.yaw + (tw.to.yaw - tw.from.yaw) * k;
        state.cam.pitch = tw.from.pitch + (tw.to.pitch - tw.from.pitch) * k;
        state.cam.fov = tw.from.fov + (tw.to.fov - tw.from.fov) * k;
        if (u >= 1) state.tween = null;
    }
    if (state.dragWork && state.dragWork.moved && state.dragWork.needUpdate) { state.dragWork.needUpdate = false; updateTrayDrag(); }
    if (state.editDrag && state.editDrag.moved && state.editDrag.needUpdate) { state.editDrag.needUpdate = false; updateEditDrag(); }
    updateFx(now);
    applyCamera();
    e.renderer.render(e.scene, e.camera);
    e.raf = requestAnimationFrame(tick);
}

// annex procedural textures (world-space box UVs, unlit to match the baked Sketchfab rooms)
function makeCanvas(w, h, fn) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); fn(g, w, h); return c;
}
function canvasTex(canvas, repeat) {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
}
function addNoise(g, w, h, alpha, seed) {
    let s = seed || 1;
    const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
    for (let i = 0; i < w * h * 0.05; i++) {
        const v = rnd() < 0.5 ? 0 : 255;
        g.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',' + (alpha * rnd()).toFixed(3) + ')';
        g.fillRect(Math.floor(rnd() * w), Math.floor(rnd() * h), 1, 1);
    }
}
function buildAnnexTextures() {
    const wallC = makeCanvas(512, 512, (g, w, h) => {
        const gr = g.createLinearGradient(0, 0, 0, h);
        gr.addColorStop(0, '#e0dace'); gr.addColorStop(0.35, '#d9d3c6');
        gr.addColorStop(0.8, '#d2ccbf'); gr.addColorStop(1, '#c9c2b5');
        g.fillStyle = gr; g.fillRect(0, 0, w, h);
        addNoise(g, w, h, 0.035, 7);
    });
    const floorC = makeCanvas(512, 512, (g, w, h) => {
        g.fillStyle = '#352822'; g.fillRect(0, 0, w, h);
        let s = 13; const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
        const planks = 5, ph = h / planks;
        for (let i = 0; i < planks; i++) {
            const shade = 42 + Math.floor(rnd() * 16);
            g.fillStyle = 'rgb(' + (shade + 5) + ',' + (shade - 5) + ',' + (shade - 10) + ')';
            g.fillRect(0, i * ph, w, ph);
            for (let k = 0; k < 30; k++) {
                g.strokeStyle = 'rgba(' + (shade - 18) + ',' + (shade - 22) + ',' + (shade - 24) + ',' + (0.12 + rnd() * 0.16).toFixed(2) + ')';
                g.lineWidth = 0.6 + rnd();
                const y0 = i * ph + rnd() * ph;
                g.beginPath(); g.moveTo(0, y0);
                g.bezierCurveTo(w * 0.33, y0 + (rnd() - 0.5) * 6, w * 0.66, y0 + (rnd() - 0.5) * 6, w, y0 + (rnd() - 0.5) * 4);
                g.stroke();
            }
            g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(0, i * ph, w, 2);
        }
        // plank end seams
        for (let i = 0; i < planks; i++) {
            for (let k = 0; k < 3; k++) {
                const x = (0.15 + 0.3 * k + rnd() * 0.12) * w;
                g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(x, i * ph, 2, ph);
            }
        }
        addNoise(g, w, h, 0.05, 29);
    });
    const ceilC = makeCanvas(256, 256, (g, w, h) => {
        g.fillStyle = '#e9e5dc'; g.fillRect(0, 0, w, h);
        addNoise(g, w, h, 0.025, 31);
    });
    return { wall: canvasTex(wallC), floor: canvasTex(floorC), ceiling: canvasTex(ceilC) };
}
function buildAnnexMaterials(root) {
    const tex = buildAnnexTextures();
    const mats = {
        annex_wall: new THREE.MeshBasicMaterial({ map: tex.wall, side: THREE.DoubleSide }),
        annex_floor: new THREE.MeshBasicMaterial({ map: tex.floor, side: THREE.DoubleSide }),
        annex_ceiling: new THREE.MeshBasicMaterial({ map: tex.ceiling, side: THREE.DoubleSide }),
        annex_trim: new THREE.MeshBasicMaterial({ color: 0x1b1512, side: THREE.DoubleSide }),
        annex_light: new THREE.MeshBasicMaterial({ color: 0xfff4dc, side: THREE.DoubleSide })
    };
    root.updateMatrixWorld(true);
    const v = new THREE.Vector3(), nrm = new THREE.Vector3();
    const normalMat = new THREE.Matrix3();
    root.traverse((o) => {
        if (!o.isMesh) return;
        const name = (o.material && o.material.name) || '';
        o.material = mats[name] || new THREE.MeshBasicMaterial({ color: 0x999999, side: THREE.DoubleSide });
        const geo = o.geometry;
        if (!geo || !geo.attributes.position || geo.attributes.uv) return;
        const pos = geo.attributes.position, nor = geo.attributes.normal;
        const uv = new Float32Array(pos.count * 2);
        normalMat.getNormalMatrix(o.matrixWorld);
        for (let i = 0; i < pos.count; i++) {
            v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
            let u, vv;
            if (nor) {
                nrm.fromBufferAttribute(nor, i).applyMatrix3(normalMat).normalize();
            } else nrm.set(0, 0, 1);
            if (Math.abs(nrm.y) > 0.7) { u = v.x / 1.6; vv = v.z / 1.6; }
            else if (Math.abs(nrm.x) > Math.abs(nrm.z)) { u = v.z / 1.8; vv = v.y / 3.0; }
            else { u = v.x / 1.8; vv = v.y / 3.0; }
            uv[i * 2] = u; uv[i * 2 + 1] = vv;
        }
        geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        geo.attributes.uv.needsUpdate = true;
    });
}

function destroyViewer() {
    const e = state.engine;
    if (e) {
        try { cancelAnimationFrame(e.raf); } catch (err) { /* ignore */ }
        try { e.renderer.dispose(); } catch (err) { /* ignore */ }
        try { if (e.canvas && e.canvas.parentNode) e.canvas.parentNode.removeChild(e.canvas); } catch (err) { /* ignore */ }
    }
    state.engine = null; state.ready = false;
    state.placed.clear(); state.overlays.clear(); state.artMeshes.clear(); state.phMeshes.clear();
    state.frameInst = null; state.artGroup = null; state.phGroup = null; state.clickTargets = [];
    state.textures = new Map();
    state.placeholderMat = null; state.placeholderSelMat = null;
    state.ghost = null; state.ghostMats = null; state.dragWork = null; state.editDrag = null;
    state.slotMeta = new Map(); state.wallIndex = new Map();
    cleanupCelebration();
    state.buy = { armed: {}, pending: {}, owned: new Set() };
    state.soldUids = new Set(); state.celebrated = new Set();
    stopSalePolling();
    const room = $('#room'); if (room) room.innerHTML = '';
    state.lastFrame = 0;
}

async function bootViewer() {
    const g = state.gallery;
    if (!g) return false;
    destroyViewer();
    showVeil(0);
    const sc = g.scene || {};
    if (!sc.modelUrl) throw new Error('This gallery has no mesh scene configured');
    const room = $('#room');
    const canvas = document.createElement('canvas');
    canvas.className = 'room-canvas';
    room.appendChild(canvas);
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0c0b0a);
    scene.add(new THREE.AmbientLight(0xffffff, 2.0));
    scene.add(new THREE.HemisphereLight(0xffffff, 0x555555, 1.0));
    const camera = new THREE.PerspectiveCamera(g.initial.fov || 75, 1, 0.05, 260);
    camera.rotation.order = 'YXZ';
    const engine = { renderer, scene, camera, canvas, base: null, annex: null, raf: 0 };
    state.engine = engine;
    resizeEngine();
    const urls = [sc.modelUrl];
    if (sc.annexUrl) urls.push(sc.annexUrl);
    const prog = urls.map(() => 0);
    const reportPct = () => showVeilPct(97 * prog.reduce((a, b) => a + b, 0) / urls.length);
    const loadOne = (url, idx) => new Promise((resolve, reject) => {
        const loader = new GLTFLoader();
        loader.load(url, resolve, (xhr) => {
            if (xhr && xhr.total) { prog[idx] = clamp(xhr.loaded / xhr.total, 0, 1); reportPct(); }
            else if (xhr && xhr.loaded) { prog[idx] = Math.max(prog[idx], 0.25); reportPct(); }
        }, reject);
    });
    let loaded;
    try {
        loaded = await Promise.all(urls.map((u, i) => loadOne(u, i)));
    } catch (err) {
        destroyViewer();
        throw new Error((err && err.message) || 'Could not load the gallery model');
    }
    if (!state.engine) return false;
    const base = loaded[0];
    engine.base = base;
    scene.add(base.scene);
    base.scene.traverse((o) => {
        if (!o.isMesh) return;
        engine.baseMeshes = engine.baseMeshes || [];
        engine.baseMeshes.push(o);
        const m = o.material;
        if (m) { m.side = THREE.DoubleSide; if (m.map) m.map.anisotropy = 4; }
    });
    if (loaded[1]) {
        const annex = loaded[1];
        engine.annex = annex;
        buildAnnexMaterials(annex.scene);
        scene.add(annex.scene);
    }
    state.clickTargets = [];
    scene.traverse((o) => { if (o.isMesh && o !== state.frameInst) { if (!state.artGroup && !state.phGroup) state.clickTargets.push(o); } });
    // rebuilding target list cleanly below
    state.clickTargets = [];
    if (base.scene) base.scene.traverse((o) => { if (o.isMesh) state.clickTargets.push(o); });
    if (loaded[1] && loaded[1].scene) loaded[1].scene.traverse((o) => { if (o.isMesh) state.clickTargets.push(o); });

    state.planeGeo = new THREE.PlaneGeometry(1, 1);
    state.artGroup = new THREE.Group(); state.artGroup.name = 'artworks'; scene.add(state.artGroup);
    const frameMat = new THREE.MeshBasicMaterial({ color: 0x171310 });
    state.frameInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), frameMat, 820);
    state.frameInst.frustumCulled = false; state.frameInst.count = 0; scene.add(state.frameInst);
    setupPlaceholderMaterials();
    state.phGroup = new THREE.Group(); state.phGroup.name = 'placeholders'; state.phGroup.visible = false; scene.add(state.phGroup);
    syncSlotEntities();
    setCameraFromView(g.initial);
    state.ready = true;
    showVeilPct(100);
    hideVeil();
    updateBar();
    state.lastFrame = 0;
    engine.raf = requestAnimationFrame(tick);
    return true;
}

// ------------------------------------------------------------------ placeholders
function placeholderTexture(selected) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 512;
    const g = c.getContext('2d'); g.clearRect(0, 0, 512, 512);
    g.strokeStyle = selected ? 'rgba(216,255,61,0.95)' : 'rgba(255,255,255,0.85)';
    g.lineWidth = selected ? 12 : 6; g.setLineDash([26, 18]); g.strokeRect(16, 16, 480, 480); g.setLineDash([]);
    g.lineWidth = 8; g.beginPath();
    if (selected) { g.moveTo(256, 200); g.lineTo(256, 312); g.moveTo(200, 256); g.lineTo(312, 256); }
    else { g.moveTo(256, 212); g.lineTo(256, 300); g.moveTo(212, 256); g.lineTo(300, 256); }
    g.stroke();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function setupPlaceholderMaterials() {
    const mk = (sel) => new THREE.MeshBasicMaterial({ map: placeholderTexture(sel), transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide });
    state.placeholderMat = mk(false);
    state.placeholderSelMat = mk(true);
}
function orientToNormal(obj, pos, normal) {
    obj.position.set(pos[0] + normal[0] * 0.001, pos[1], pos[2] + normal[2] * 0.001);
    obj.lookAt(pos[0] + normal[0] * 10, pos[1], pos[2] + normal[2] * 10);
}
function createSlotPlaceholder(slot) {
    const sz = slotPlaceholderSize(slot);
    const mesh = new THREE.Mesh(state.planeGeo || (state.planeGeo = new THREE.PlaneGeometry(1, 1)), state.placeholderMat);
    mesh.position.set(slot.pos[0] + slot.normal[0] * 0.018, slot.pos[1], slot.pos[2] + slot.normal[2] * 0.018);
    mesh.lookAt(slot.pos[0] + slot.normal[0] * 10, slot.pos[1], slot.pos[2] + slot.normal[2] * 10);
    mesh.scale.set(sz.w, sz.h, 1);
    mesh.userData.slotId = slot.id;
    state.phGroup.add(mesh);
    state.phMeshes.set(slot.id, mesh);
    return mesh;
}
function updateSlotPlaceholder(slot) {
    let mesh = state.phMeshes.get(slot.id);
    if (!mesh) { createSlotPlaceholder(slot); mesh = state.phMeshes.get(slot.id); }
    const sz = slotPlaceholderSize(slot);
    mesh.position.set(slot.pos[0] + slot.normal[0] * 0.018, slot.pos[1], slot.pos[2] + slot.normal[2] * 0.018);
    mesh.lookAt(slot.pos[0] + slot.normal[0] * 10, slot.pos[1], slot.pos[2] + slot.normal[2] * 10);
    mesh.scale.set(sz.w, sz.h, 1);
}
function syncSlotEntities() {
    if (!state.gallery || !state.engine || !state.phGroup) return;
    const valid = new Set(state.gallery.slots.map((s) => s.id));
    for (const id of Array.from(state.phMeshes.keys())) {
        if (!valid.has(id)) {
            const m = state.phMeshes.get(id);
            if (m && m.parent) m.parent.remove(m);
            state.phMeshes.delete(id);
        }
    }
    for (const slotId of Array.from(state.placed.keys())) {
        if (!valid.has(slotId)) unhang(slotId, false);
    }
    for (const slot of state.gallery.slots) {
        if (state.phMeshes.has(slot.id)) updateSlotPlaceholder(slot); else createSlotPlaceholder(slot);
    }
    wallIndexBuild();
    refreshPlaceholders();
}
function refreshPlaceholders() {
    if (!state.gallery) return;
    const editing = state.edit.active;
    if (state.phGroup) state.phGroup.visible = editing;
    for (const [id, mesh] of state.phMeshes) {
        mesh.material = (editing && state.edit.selectedId === id) ? state.placeholderSelMat : state.placeholderMat;
    }
}
function rebuildFrames() {
    const inst = state.frameInst;
    if (!inst || !state.gallery) return;
    const dummy = new THREE.Object3D();
    let i = 0;
    for (const [slotId, uid] of state.placed.entries()) {
        const slot = slotById(slotId); const item = state.byUid.get(uid);
        if (!slot || !item) continue;
        const aspect = (item.image && item.image.width && item.image.height) ? item.image.width / item.image.height : 1.4;
        const size = fitArtwork(aspect, slot);
        dummy.position.set(slot.pos[0] + slot.normal[0] * FRAME_GAP, slot.pos[1], slot.pos[2] + slot.normal[2] * FRAME_GAP);
        dummy.lookAt(slot.pos[0] + slot.normal[0] * 10, slot.pos[1], slot.pos[2] + slot.normal[2] * 10);
        dummy.scale.set(size.w + 0.075, size.h + 0.075, 0.028);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix); i++;
    }
    inst.count = i;
    inst.instanceMatrix.needsUpdate = true;
}

// ------------------------------------------------------------------ artworks
function getTexture(url) {
    if (state.textures.has(url)) return state.textures.get(url);
    const p = new Promise((resolve, reject) => {
        new THREE.TextureLoader().load(url, (tex) => {
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.anisotropy = 4;
            resolve(tex);
        }, undefined, reject);
    });
    state.textures.set(url, p);
    p.catch(() => state.textures.delete(url));
    return p;
}
async function hang(slotId, uid) {
    const slot = slotById(slotId), item = state.byUid.get(uid);
    if (!slot || !item || !isReady()) return;
    unhang(slotId, false);
    const aspect = (item.image && item.image.width && item.image.height) ? item.image.width / item.image.height : 1.4;
    const size = fitArtwork(aspect, slot);
    const mat = new THREE.MeshBasicMaterial({ color: 0x15110e, side: THREE.DoubleSide });
    const art = new THREE.Mesh(state.planeGeo || (state.planeGeo = new THREE.PlaneGeometry(1, 1)), mat);
    art.position.set(slot.pos[0] + slot.normal[0] * ART_GAP, slot.pos[1], slot.pos[2] + slot.normal[2] * ART_GAP);
    art.lookAt(slot.pos[0] + slot.normal[0] * 10, slot.pos[1], slot.pos[2] + slot.normal[2] * 10);
    art.scale.set(size.w, size.h, 1);
    art.userData.slotId = slotId; art.userData.uid = uid;
    state.artGroup.add(art);
    state.artMeshes.set(slotId, art);
    state.placed.set(slotId, uid);
    state.overlays.set(slotId, { center: slot.pos, normal: slot.normal, w: size.w, h: size.h });
    rebuildFrames(); refreshPlaceholders(); renderTray(); saveLayout();
    const raw = item.image && (item.image.thumb || item.image.detail);
    if (raw) {
        const url = raw.startsWith('/') ? raw : '/' + raw;
        try {
            const tex = await getTexture(url);
            if (state.placed.get(slotId) !== uid) return;
            const cur = state.artMeshes.get(slotId);
            if (!cur || cur !== art) return;
            mat.map = tex; mat.color.set(0xffffff); mat.needsUpdate = true;
        } catch (e) { /* keep dark panel */ }
    }
}
function unhang(slotId, save = true) {
    if (!state.placed.has(slotId) && !state.artMeshes.has(slotId)) return;
    const oldUid = state.placed.get(slotId);
    if (oldUid) removeSoldBadge(oldUid);
    const art = state.artMeshes.get(slotId);
    if (art) {
        if (art.parent) art.parent.remove(art);
        if (art.material) { const m = art.material; m.map = null; m.dispose(); }
        state.artMeshes.delete(slotId);
    }
    state.placed.delete(slotId); state.overlays.delete(slotId);
    rebuildFrames(); refreshPlaceholders(); renderTray();
    if (state.cardUid && !Array.from(state.placed.values()).includes(state.cardUid)) closeCard();
    if (save) saveLayout();
}
function clearWorks(save = true) {
    for (const slotId of Array.from(state.placed.keys())) unhang(slotId, false);
    rebuildFrames();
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
    if (!state.gallery || !isReady()) return;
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
    const e = state.engine; if (!e || !state.ready) return null;
    const rect = e.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const ndc = new THREE.Vector2(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1);
    state.raycaster.setFromCamera(ndc, e.camera);
    const o = state.raycaster.ray.origin, d = state.raycaster.ray.direction;
    return { o: [o.x, o.y, o.z], d: [d.x, d.y, d.z], camP: [state.cam.pos.x, state.cam.pos.y, state.cam.pos.z], rect };
}
// ------------------------------------------------------------------ drag ghost + tray / placeholder dragging
function ghostTexture(color) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 512;
    const g = c.getContext('2d');
    g.clearRect(0, 0, 512, 512);
    g.fillStyle = color + '2e'; g.fillRect(10, 10, 492, 492);
    g.strokeStyle = color; g.lineWidth = 12; g.setLineDash([28, 18]);
    g.strokeRect(18, 18, 476, 476);
    g.setLineDash([]); g.lineWidth = 8;
    g.beginPath(); g.moveTo(256, 210); g.lineTo(256, 302); g.moveTo(210, 256); g.lineTo(302, 256); g.stroke();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function ensureGhost() {
    if (state.ghost || !isReady()) return;
    state.ghostMats = {
        valid: new THREE.MeshBasicMaterial({ map: ghostTexture('#d8ff3d'), transparent: true, opacity: 0.92, depthWrite: false, side: THREE.DoubleSide }),
        invalid: new THREE.MeshBasicMaterial({ map: ghostTexture('#ff3b5c'), transparent: true, opacity: 0.92, depthWrite: false, side: THREE.DoubleSide })
    };
    state.ghost = new THREE.Mesh(state.planeGeo || (state.planeGeo = new THREE.PlaneGeometry(1, 1)), state.ghostMats.valid);
    state.ghost.visible = false; state.ghost.renderOrder = 6;
    state.engine.scene.add(state.ghost);
}
function showGhost(pos, normal, w, h, valid) {
    if (!isReady()) return;
    ensureGhost();
    if (!state.ghost) return;
    state.ghost.visible = true;
    state.ghost.material = valid ? state.ghostMats.valid : state.ghostMats.invalid;
    state.ghost.position.set(pos[0] + normal[0] * 0.06, pos[1], pos[2] + normal[2] * 0.06);
    state.ghost.lookAt(pos[0] + normal[0] * 10, pos[1], pos[2] + normal[2] * 10);
    state.ghost.scale.set(w, h, 1);
}
function hideGhost() { if (state.ghost) state.ghost.visible = false; }

function updateTrayDrag() {
    const d = state.dragWork;
    if (!d || !isReady()) return;
    const ray = rayFromClick(d.px, d.py);
    if (!ray) { hideGhost(); d.candidate = null; return; }
    const hit = snapRayToWalls(ray);
    if (!hit) { hideGhost(); d.candidate = null; return; }
    const clamped = clampSnap(hit, 1.05, 0.8);
    if (!clamped) { hideGhost(); d.candidate = null; return; }
    const free = findNearestSlotOnWall(hit.wall.id, clamped.t, clamped.y, 2.8, true);
    const aspect = itemAspect(d.item);
    if (free) {
        const size = fitArtwork(aspect, free);
        showGhost(free.pos, free.normal, size.w, size.h, true);
        d.candidate = { slotId: free.id, slot: free, size };
        d.invalidReason = '';
        return;
    }
    const size = fitArtwork(aspect, { w: 1.15, h: 0.9 });
    const c2 = clampSnap(hit, size.w, size.h);
    if (c2) showGhost(c2.pos, c2.normal, size.w, size.h, false); else hideGhost();
    d.candidate = null;
    d.invalidReason = 'No free spot on this wall';
}
function startTrayDrag(uid, e, btn) {
    const item = state.byUid.get(uid);
    if (!item || !isReady() || state.edit.active) { toggleItem(uid); return; }
    e.preventDefault();
    closeCard();
    const d = { uid, item, btn, sx: e.clientX, sy: e.clientY, px: e.clientX, py: e.clientY, moved: false, candidate: null, needUpdate: false, invalidReason: '' };
    state.dragWork = d;
    btn.classList.add('pressing');
    const move = (ev) => {
        const cur = state.dragWork; if (!cur) return;
        cur.px = ev.clientX; cur.py = ev.clientY;
        if (!cur.moved && Math.hypot(ev.clientX - cur.sx, ev.clientY - cur.sy) > 6) {
            cur.moved = true; btn.classList.add('dragging');
            ensureGhost();
            showToast('Drop on a wall to hang');
        }
        if (cur.moved) { cur.needUpdate = true; if (ev.cancelable) ev.preventDefault(); }
    };
    const cleanup = () => {
        window.removeEventListener('pointermove', move, true);
        window.removeEventListener('pointerup', up, true);
        window.removeEventListener('pointercancel', cancel, true);
    };
    const up = (ev) => {
        cleanup();
        const cur = state.dragWork;
        state.dragWork = null;
        btn.classList.remove('pressing', 'dragging');
        hideGhost();
        if (!cur) return;
        if (!cur.moved) { toggleItem(uid); return; }
        if (cur.candidate && cur.candidate.slotId) {
            hang(cur.candidate.slotId, uid);
        } else {
            showToast(cur.invalidReason || 'Drop a work on a gallery wall');
        }
    };
    const cancel = () => {
        cleanup();
        const cur = state.dragWork;
        state.dragWork = null;
        btn.classList.remove('pressing', 'dragging');
        hideGhost();
        if (cur && cur.moved) updateTrayDragStateCleanup();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', cancel, true);
}
function updateTrayDragStateCleanup() { /* no-op hook */ }

function updateEditDrag() {
    const ed = state.editDrag;
    if (!ed || !isReady()) return;
    const slot = slotById(ed.slotId);
    if (!slot) return;
    const ray = rayFromClick(ed.px, ed.py);
    if (!ray) return;
    const hit = snapRayToWalls(ray);
    if (!hit) return;
    const cand = findFreeSpotOnWall(hit.wall, hit.t, hit.y, slot.w, slot.h, slot.id, 2.4);
    ed.cand = cand;
    const mesh = state.phMeshes.get(slot.id);
    if (mesh && cand) {
        const sz = slotPlaceholderSize(slot);
        mesh.position.set(cand.pos[0] + cand.normal[0] * 0.018, cand.pos[1], cand.pos[2] + cand.normal[2] * 0.018);
        mesh.lookAt(cand.pos[0] + cand.normal[0] * 10, cand.pos[1], cand.pos[2] + cand.normal[2] * 10);
        mesh.scale.set(sz.w, sz.h, 1);
    }
}
function finishEditDrag() {
    const ed = state.editDrag;
    state.editDrag = null;
    if (!ed) return;
    const slot = slotById(ed.slotId);
    if (!slot) return;
    if (!ed.moved) { selectEditSlot(slot.id); return; }
    if (ed.cand) {
        slot.pos = ed.cand.pos.map(r3n);
        slot.normal = [r5n(ed.cand.normal[0]), 0, r5n(ed.cand.normal[2])];
        updateSlotPlaceholder(slot);
        wallIndexBuild();
        markEditDirty(); selectEditSlot(slot.id); renderEditPanel();
        showToast('Placeholder moved');
    } else {
        updateSlotPlaceholder(slot);
        showToast('No free wall space there — moved back');
    }
}

function hitSlotAtRay(ray, onlyPlaced) {
    if (!ray || !state.gallery) return null;
    const { o, d } = ray;
    let best = null;
    for (const slot of state.gallery.slots) {
        const placed = state.placed.has(slot.id);
        if (onlyPlaced && !placed) continue;
        const n = slot.normal;
        const c = [slot.pos[0] + n[0] * 0.03, slot.pos[1], slot.pos[2] + n[2] * 0.03];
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
        if (Math.abs(lx) <= hw && Math.abs(ly) <= hh) { if (!best || t < best.t) best = { slot, t }; }
    }
    return best ? best.slot : null;
}
function handleCanvasClick(cx, cy) {
    if (!isReady()) return;
    if (state.edit.active) { handleEditClick(cx, cy); return; }
    const ray = rayFromClick(cx, cy);
    if (!ray) return;
    const ndc = new THREE.Vector2(((cx - ray.rect.left) / ray.rect.width) * 2 - 1, -((cy - ray.rect.top) / ray.rect.height) * 2 + 1);
    state.raycaster.setFromCamera(ndc, state.engine.camera);
    if (state.artGroup) {
        const hits = state.raycaster.intersectObjects(state.artGroup.children, false);
        if (hits.length && hits[0].object.userData.uid) { openCard(hits[0].object.userData.uid); return; }
    }
    closeCard();
    if (state.viewsOpen) toggleViews(false);
    if (state.galleriesOpen) toggleGalleries(false);
}

// ------------------------------------------------------------------ admin edit mode
function newSlotId() {
    const used = new Set(state.gallery.slots.map((s) => s.id));
    for (let i = 1; i < 9999; i++) { const id = 'S' + i; if (!used.has(id)) return id; }
    return 'S' + Date.now();
}
async function handleEditClick(cx, cy) {
    if (!state.edit.active || !state.gallery || !isReady()) return;
    const ray = rayFromClick(cx, cy);
    if (!ray) return;
    const hit = snapRayToWalls(ray);
    if (!hit) {
        const slotHit = hitSlotAtRay(ray, false);
        if (slotHit) { selectEditSlot(slotHit.id); return; }
        showToast('Point at a wall to place a placeholder');
        return;
    }
    const clamped = clampSnap(hit, 0.6, 0.6);
    const near = clamped ? findNearestSlotOnWall(hit.wall.id, clamped.t, clamped.y, 0.62, false) : null;
    if (near) { selectEditSlot(near.id); return; }
    if (state.edit.pendingMoveId) {
        const slot = slotById(state.edit.pendingMoveId);
        state.edit.pendingMoveId = null;
        if (slot) {
            const cand = findFreeSpotOnWall(hit.wall, hit.t, hit.y, slot.w, slot.h, slot.id, 2.6);
            if (cand) {
                slot.pos = cand.pos.map(r3n);
                slot.normal = [r5n(cand.normal[0]), 0, r5n(cand.normal[2])];
                updateSlotPlaceholder(slot); wallIndexBuild(); markEditDirty();
                selectEditSlot(slot.id); renderEditPanel();
                showToast('Placeholder moved');
            } else { renderEditPanel(); showToast('No free wall space there'); }
        }
        return;
    }
    const w = 1.15, h = 0.9;
    const cand = findFreeSpotOnWall(hit.wall, hit.t, hit.y, w, h, null, 2.6);
    if (!cand) {
        const nearAny = clamped ? findNearestSlotOnWall(hit.wall.id, clamped.t, clamped.y, 1.6, false) : null;
        if (nearAny) { selectEditSlot(nearAny.id); return; }
        showToast('This wall is full — drag a placeholder to rearrange');
        return;
    }
    const slot = { id: newSlotId(), pos: cand.pos.map(r3n), normal: [r5n(cand.normal[0]), 0, r5n(cand.normal[2])], w, h };
    state.gallery.slots.push(slot);
    createSlotPlaceholder(slot);
    wallIndexBuild(); refreshPlaceholders(); markEditDirty(); selectEditSlot(slot.id); renderEditPanel();
    showToast('Placeholder added');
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
    if (!isReady() || !state.gallery) return;
    state.edit.active = true; state.edit.selectedId = null; state.edit.pendingMoveId = null;
    state.edit.dirty = false;
    state.edit.layoutBackup = new Map(state.placed);
    state.edit.savedJson = JSON.stringify(state.gallery);
    clearWorks(false);
    closeCard(); toggleTray(false); toggleViews(false); toggleGalleries(false);
    const panel = $('#edit'); if (panel) panel.hidden = false;
    const saveBtn = $('#edit-save'); if (saveBtn) saveBtn.textContent = 'Save';
    document.body.classList.add('editing');
    const hint = document.querySelector('#hint span');
    if (hint) hint.textContent = 'Click a wall to add · drag a placeholder to move · drag elsewhere to look';
    refreshPlaceholders();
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
    if (hint) hint.textContent = 'Drag to look · click a work · drag from Your works to hang · W A S D in Walk mode';
    const backup = state.edit.layoutBackup;
    state.edit.layoutBackup = null;
    if (backup && isReady()) {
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
        const savedRooms = (data.organization && data.organization.rooms) || data.rooms;
        if (savedRooms) {
            state.rooms = normalizeRooms(savedRooms);
            state.gallery = galleryById(state.galleryId) || state.gallery;
            syncSlotEntities();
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
function setOpeningView() {
    if (!state.edit.active || !isReady()) return;
    const p = state.cam.pos;
    const f = forwardVec();
    const r3 = (x) => Math.round(x * 1000) / 1000;
    state.gallery.initial = {
        position: [r3(p.x), r3(p.y), r3(p.z)],
        target: [r3(p.x + f.x * 0.55), r3(p.y + f.y * 0.55), r3(p.z + f.z * 0.55)],
        fov: Math.round(state.cam.fov * 10) / 10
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

// ------------------------------------------------------------------ wall auto-fill + programmatic placeholders
function autoFillWalls(opts) {
    opts = opts || {};
    if (!state.gallery) return 0;
    if (!getWalls().length) return 0;
    job: {
        const w = clamp(Number(opts.w) || 1.15, 0.3, 4.0);
        const h = clamp(Number(opts.h) || 0.9, 0.3, 4.0);
        const pitch = Math.max(w + 0.1, Number(opts.pitch) || 1.30);
        let added = 0;
        for (const wall of getWalls()) {
            const L = wallLength(wall), pad = wall.pad || 0;
            const tLo = pad + w / 2, tHi = L - pad - w / 2;
            if (tHi < tLo - 1e-3) continue;
            const yLo = wall.y0 + h / 2, yHi = wall.y1 - h / 2;
            if (yHi < yLo - 1e-3) continue;
            const nrows = Math.max(1, Math.floor((yHi - yLo) / (h + 0.14)) + 1);
            const rows = [];
            if (nrows === 1) rows.push((yLo + yHi) / 2);
            else for (let r = 0; r < nrows; r++) rows.push(yLo + (yHi - yLo) * (r / (nrows - 1)));
            for (const y of rows) {
                const n = Math.floor((tHi - tLo) / pitch) + 1;
                for (let i = 0; i < n; i++) {
                    const t = n === 1 ? (tLo + tHi) / 2 : tLo + (tHi - tLo) * i / (n - 1);
                    if (opts.skipOverlapCheck !== true && overlapsOnWall(wall.id, t, y, w, h, null, 0.02)) continue;
                    const pn = wallPointAt(wall, t, y);
                    const slot = { id: newSlotId(), pos: pn.pos.map(r3n), normal: [r5n(pn.normal[0]), 0, r5n(pn.normal[2])], w, h };
                    state.gallery.slots.push(slot);
                    if (isReady()) createSlotPlaceholder(slot);
                    if (!state.wallIndex.has(wall.id)) state.wallIndex.set(wall.id, []);
                    const entry = { slot, wall, t, y, w, h };
                    state.wallIndex.get(wall.id).push(entry);
                    state.slotMeta.set(slot.id, entry);
                    added++;
                }
            }
        }
        if (added) {
            if (state.edit.active) markEditDirty();
            refreshPlaceholders(); renderEditPanel();
        }
        return added;
    }
}
const placeholdersApi = {
    list() { return (state.gallery ? state.gallery.slots : []).map((s) => ({ id: s.id, pos: s.pos.slice(), normal: s.normal.slice(), w: s.w, h: s.h })); },
    walls() { return getWalls().map((w) => JSON.parse(JSON.stringify(w))); },
    add(opt) {
        opt = opt || {};
        if (!state.gallery) return { ok: false, error: 'no gallery loaded' };
        const w = clamp(Number(opt.w) || 1.15, 0.3, 4.0), h = clamp(Number(opt.h) || 0.9, 0.3, 4.0);
        let cand = null;
        if (opt.wallId) {
            const wall = getWalls().find((x) => x.id === opt.wallId);
            if (!wall) return { ok: false, error: 'unknown wall ' + opt.wallId };
            const t = opt.t != null ? Number(opt.t) : wallLength(wall) / 2;
            const y = opt.y != null ? Number(opt.y) : (wall.y0 + wall.y1) / 2;
            cand = findFreeSpotOnWall(wall, t, y, w, h, null, opt.nudge != null ? Number(opt.nudge) : 8.0);
        } else {
            cand = snapPointToNetwork(opt.pos || [0, 1.5, 0], w, h, null);
        }
        if (!cand) return { ok: false, error: 'no free wall space' };
        const slot = { id: newSlotId(), pos: cand.pos.map(r3n), normal: [r5n(cand.normal[0]), 0, r5n(cand.normal[2])], w, h };
        state.gallery.slots.push(slot);
        if (isReady()) createSlotPlaceholder(slot);
        wallIndexBuild(); refreshPlaceholders();
        if (state.edit.active) markEditDirty();
        renderEditPanel();
        return { ok: true, id: slot.id, slot: { id: slot.id, pos: slot.pos.slice(), normal: slot.normal.slice(), w: slot.w, h: slot.h } };
    },
    addMany(list) { return (Array.isArray(list) ? list : []).map((o) => placeholdersApi.add(o)); },
    fill(opts) { return autoFillWalls(opts); },
    remove(id) {
        if (!state.gallery) return { ok: false };
        const exists = state.gallery.slots.some((s) => s.id === id);
        if (!exists) return { ok: false, error: 'unknown placeholder' };
        if (state.placed.has(id)) unhang(id, false);
        state.gallery.slots = state.gallery.slots.filter((s) => s.id !== id);
        const mesh = state.phMeshes.get(id);
        if (mesh && mesh.parent) mesh.parent.remove(mesh);
        state.phMeshes.delete(id);
        wallIndexBuild(); refreshPlaceholders();
        if (state.edit.active) markEditDirty();
        renderEditPanel();
        return { ok: true, id };
    },
    move(id, opt) {
        const slot = slotById(id);
        if (!slot) return { ok: false, error: 'unknown placeholder' };
        opt = opt || {};
        let cand = null;
        if (opt.wallId) {
            const wall = getWalls().find((x) => x.id === opt.wallId);
            if (!wall) return { ok: false, error: 'unknown wall' };
            cand = findFreeSpotOnWall(wall, opt.t != null ? Number(opt.t) : wallLength(wall) / 2, opt.y != null ? Number(opt.y) : (wall.y0 + wall.y1) / 2, slot.w, slot.h, id, opt.nudge != null ? Number(opt.nudge) : 8.0);
        } else if (opt.pos) {
            cand = snapPointToNetwork(opt.pos, slot.w, slot.h, id);
        }
        if (!cand) return { ok: false, error: 'no free wall space' };
        slot.pos = cand.pos.map(r3n);
        slot.normal = [r5n(cand.normal[0]), 0, r5n(cand.normal[2])];
        updateSlotPlaceholder(slot); wallIndexBuild();
        if (state.edit.active) markEditDirty();
        return { ok: true, id, pos: slot.pos.slice(), normal: slot.normal.slice() };
    }
};

// ------------------------------------------------------------------ card / tray / views / galleries UI
// ------------------------------------------------------------------ sale celebration (SOLD swirl, confetti, flash)
let glowTexCache = null;
function getGlowTexture() {
    if (glowTexCache) return glowTexCache;
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.25, 'rgba(255,255,255,0.85)');
    gr.addColorStop(0.55, 'rgba(255,255,255,0.28)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    glowTexCache = new THREE.CanvasTexture(c);
    glowTexCache.colorSpace = THREE.SRGBColorSpace;
    return glowTexCache;
}
function makeSoldBadgeTexture() {
    const c = document.createElement('canvas'); c.width = 512; c.height = 192;
    const g = c.getContext('2d');
    g.clearRect(0, 0, 512, 192);
    g.fillStyle = 'rgba(230,0,122,0.94)';
    const r = 26; const x = 8, y = 8, w = 496, h = 176;
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); g.fill();
    g.strokeStyle = '#ffffff'; g.lineWidth = 10; g.stroke();
    g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '700 112px "Helvetica Neue", Helvetica, Arial, sans-serif';
    g.fillText('SOLD', 256, 102);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
let soldBadgeTex = null;
function cleanupCelebration() {
    for (const fx of state.fx) {
        try {
            if (fx.grp) { state.engine && state.engine.scene && state.engine.scene.remove(fx.grp); fx.grp.traverse((o) => { if (o.material) o.material.dispose(); }); }
        } catch (e) { /* ignore */ }
    }
    state.fx = [];
    for (const [, b] of state.soldBadges) {
        try { if (state.engine && state.engine.scene) state.engine.scene.remove(b); if (b.material) { if (b.material.map) b.material.map.dispose(); b.material.dispose(); } } catch (e) { /* ignore */ }
    }
    state.soldBadges = new Map();
    const c = document.getElementById('confetti'); if (c) c.remove();
    const f = document.getElementById('sale-flash'); if (f) f.classList.remove('on');
    const b = document.getElementById('sold-banner'); if (b) b.classList.remove('on');
    document.body.classList.remove('sale-flash');
    clearTimeout(state.bannerTimer);
}
function removeSoldBadge(uid) {
    const b = state.soldBadges.get(uid);
    if (!b) return;
    try { if (state.engine && state.engine.scene) state.engine.scene.remove(b); if (b.material) { if (b.material.map) b.material.map.dispose(); b.material.dispose(); } } catch (e) { /* ignore */ }
    state.soldBadges.delete(uid);
}
function addSoldBadge(slot, uid, center, n, right, size) {
    if (!isReady() || state.soldBadges.has(uid)) return;
    if (!soldBadgeTex) soldBadgeTex = makeSoldBadgeTexture();
    const mat = new THREE.MeshBasicMaterial({ map: soldBadgeTex, transparent: true, side: THREE.DoubleSide, depthWrite: false });
    const badge = new THREE.Mesh(state.planeGeo || (state.planeGeo = new THREE.PlaneGeometry(1, 1)), mat);
    const w = Math.min(0.72, Math.max(0.42, size.w * 0.55));
    badge.position.set(
        center.x + right.x * (size.w * 0.30) + n.x * 0.09,
        center.y + size.h * 0.34,
        center.z + right.z * (size.w * 0.30) + n.z * 0.09
    );
    badge.lookAt(center.x + n.x * 10, badge.position.y, center.z + n.z * 10);
    badge.rotateZ(-0.16);
    badge.scale.set(w, w * 0.375, 1);
    badge.userData = { slotId: slot.id, uid };
    state.engine.scene.add(badge);
    state.soldBadges.set(uid, badge);
}
function spawnSwirl(slot, uid) {
    if (!isReady()) return;
    const item = state.byUid.get(uid);
    const size = fitArtwork(itemAspect(item || {}), slot);
    const n = new THREE.Vector3(slot.normal[0], 0, slot.normal[2]).normalize();
    const center = new THREE.Vector3(slot.pos[0] + n.x * 0.10, slot.pos[1], slot.pos[2] + n.z * 0.10);
    const right = new THREE.Vector3(n.z, 0, -n.x);
    const grp = new THREE.Group(); state.engine.scene.add(grp);
    const tex = getGlowTexture();
    const colors = [0xffd45e, 0xff5aa5, 0xe6007a, 0xffffff, 0x8be9ff, 0xffb347];
    const parts = []; const N = 52;
    for (let i = 0; i < N; i++) {
        const mat = new THREE.SpriteMaterial({ map: tex, color: colors[i % colors.length], transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
        const sp = new THREE.Sprite(mat);
        grp.add(sp);
        parts.push({
            sp, phase: Math.random() * Math.PI * 2, spin: 1.3 + Math.random() * 2.5,
            rx: size.w * 0.42 + 0.10 + Math.random() * 0.32, ry: size.h * 0.30 + 0.08 + Math.random() * 0.24,
            wob: 0.05 + Math.random() * 0.16, size: 0.045 + Math.random() * 0.11, delay: Math.random() * 0.9
        });
    }
    const ringGeo = new THREE.TorusGeometry(0.5, 0.013, 6, 80);
    const ring1 = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffd45e, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    const ring2 = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xe6007a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    for (const ring of [ring1, ring2]) { ring.position.copy(center); ring.lookAt(center.clone().add(n)); }
    ring1.scale.set(size.w * 1.12, size.h * 1.12, 1);
    ring2.scale.set(size.w * 0.82, size.w * 0.82, 1);
    grp.add(ring1); grp.add(ring2);
    state.fx.push({ kind: 'swirl', t0: performance.now(), dur: 7.8, grp, parts, rings: [ring1, ring2], center, n, right, size });
    addSoldBadge(slot, uid, center, n, right, size);
}
function updateFx(now) {
    for (let i = state.fx.length - 1; i >= 0; i--) {
        const fx = state.fx[i];
        const t = (now - fx.t0) / 1000;
        const fade = t < 0.4 ? t / 0.4 : (t > fx.dur - 1.6 ? Math.max(0, (fx.dur - t) / 1.6) : 1);
        for (const p of fx.parts) {
            const tt = Math.max(0, t - p.delay);
            const a = p.phase + tt * p.spin;
            const px = Math.cos(a) * p.rx;
            const py = Math.sin(a * 1.35 + p.phase * 0.5) * p.ry;
            const pz = Math.sin(a * 2 + p.phase) * p.wob;
            p.sp.position.set(
                fx.center.x + fx.right.x * px + fx.n.x * (pz + 0.05),
                fx.center.y + py,
                fx.center.z + fx.right.z * px + fx.n.z * (pz + 0.05)
            );
            p.sp.material.opacity = fade * Math.min(1, tt * 2.2) * (0.55 + 0.45 * Math.sin(t * 10 + p.phase));
            p.sp.scale.setScalar(p.size * (0.8 + 0.45 * Math.sin(t * 7 + p.phase)));
        }
        const r1 = fx.rings[0], r2 = fx.rings[1];
        r1.rotation.z += 0.022; r2.rotation.z -= 0.032;
        r1.material.opacity = fade * 0.55 * (0.65 + 0.35 * Math.sin(t * 6));
        r2.material.opacity = fade * 0.45 * (0.6 + 0.4 * Math.sin(t * 7 + 1));
        const s1 = 1 + 0.06 * Math.sin(t * 6);
        r1.scale.set(fx.size.w * 1.12 * s1, fx.size.h * 1.12 * s1, 1);
        if (t >= fx.dur) {
            try {
                state.engine.scene.remove(fx.grp);
                fx.grp.traverse((o) => { if (o.material) o.material.dispose(); });
            } catch (e) { /* ignore */ }
            state.fx.splice(i, 1);
        }
    }
}
function launchConfetti() {
    const old = document.getElementById('confetti'); if (old) old.remove();
    const canvas = document.createElement('canvas'); canvas.id = 'confetti'; document.body.appendChild(canvas);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = innerWidth, h = innerHeight;
    canvas.width = Math.floor(w * dpr); canvas.height = Math.floor(h * dpr);
    const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const colors = ['#e6007a', '#ffd45e', '#ff7ab8', '#7ef9ff', '#ffffff', '#ff5a5a', '#b58cff'];
    const rnd = (a, b) => a + Math.random() * (b - a);
    const pieces = [];
    for (let i = 0; i < 170; i++) {
        const left = Math.random() < 0.5;
        pieces.push({
            x: left ? rnd(0, w * 0.25) : rnd(w * 0.75, w), y: h + 10,
            vx: left ? rnd(120, 640) : rnd(-640, -120), vy: rnd(-1550, -900),
            rot: rnd(0, 6.28), vr: rnd(-9, 9), w: rnd(6, 12), h: rnd(4, 8),
            color: colors[i % colors.length], tilt: rnd(0, 6.28), shape: i % 3, delay: rnd(0, 0.25)
        });
    }
    for (let i = 0; i < 140; i++) {
        pieces.push({
            x: rnd(w * 0.12, w * 0.88), y: rnd(-h * 0.45, 0),
            vx: rnd(-180, 180), vy: rnd(-120, 260),
            rot: rnd(0, 6.28), vr: rnd(-8, 8), w: rnd(5, 11), h: rnd(4, 7),
            color: colors[i % colors.length], tilt: rnd(0, 6.28), shape: i % 3, delay: rnd(0.35, 1.2)
        });
    }
    const t0 = performance.now(); let last = t0; const dur = 7.4;
    function frame(now) {
        if (!canvas.isConnected) return;
        const dt = Math.min(0.04, (now - last) / 1000); last = now;
        const elapsed = (now - t0) / 1000;
        ctx.clearRect(0, 0, w, h);
        let alive = false;
        for (const p of pieces) {
            if (elapsed < p.delay) { alive = true; continue; }
            p.vy += 1250 * dt; p.vx *= 0.992; p.x += p.vx * dt; p.y += p.vy * dt;
            p.rot += p.vr * dt; p.vr *= 0.995;
            if (p.y > h + 40 || p.x < -50 || p.x > w + 50) continue;
            alive = true;
            ctx.save();
            ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.scale(1, Math.max(0.15, Math.abs(Math.cos(p.tilt + p.rot * 1.7))));
            ctx.globalAlpha = Math.max(0, Math.min(1, (dur + 1.2 - elapsed)));
            ctx.fillStyle = p.color;
            if (p.shape === 0) ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
            else if (p.shape === 1) { ctx.beginPath(); ctx.arc(0, 0, p.w * 0.42, 0, Math.PI * 2); ctx.fill(); }
            else { ctx.beginPath(); ctx.moveTo(0, -p.h / 2); ctx.lineTo(p.w / 2, p.h / 2); ctx.lineTo(-p.w / 2, p.h / 2); ctx.closePath(); ctx.fill(); }
            ctx.restore();
        }
        if (alive && elapsed < dur + 1.4) requestAnimationFrame(frame); else canvas.remove();
    }
    requestAnimationFrame(frame);
}
function triggerFlash() {
    let el = document.getElementById('sale-flash');
    if (!el) { el = document.createElement('div'); el.id = 'sale-flash'; document.body.appendChild(el); }
    el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
    document.body.classList.add('sale-flash');
    setTimeout(() => document.body.classList.remove('sale-flash'), 2400);
}
function showSoldBanner(info) {
    let el = document.getElementById('sold-banner');
    if (!el) { el = document.createElement('div'); el.id = 'sold-banner'; document.body.appendChild(el); }
    el.innerHTML = '<b>SOLD</b><span>' + esc((info && info.name) || 'Janis work') + (info && info.price ? ' · ' + esc(info.price) : '') + '</span>';
    el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
    clearTimeout(state.bannerTimer);
    state.bannerTimer = setTimeout(() => { try { el.classList.remove('on'); } catch (e) { /* ignore */ } }, 5400);
}
function celebrateSale(uid, info) {
    if (!uid) return false;
    info = info || {};
    if (state.celebrated.has(uid) && !info.force) return false;
    state.celebrated.add(uid);
    state.soldUids.add(uid);
    const item = state.byUid.get(uid);
    if (item) { item.soldNow = true; item.listing = info.keepListing ? item.listing : null; }
    if (info.keepListing && item && info.listing) item.listing = info.listing;
    if (isReady() && state.engine) {
        for (const [sid, u] of state.placed.entries()) {
            if (u !== uid) continue;
            const slot = slotById(sid);
            if (slot) spawnSwirl(slot, uid);
            break;
        }
    }
    triggerFlash(); launchConfetti();
    showSoldBanner({ name: (info && info.name) || (item && item.name) || 'Janis work', price: info && info.price });
    if (state.cardUid === uid) refreshCard(uid);
    return true;
}
function initializeSaleSnap(items) {
    state.saleSnap = new Map();
    for (const it of (items || [])) {
        if (!it || it.platform !== 'objkt' || !it.listing || !it.listing.ask_id) continue;
        state.saleSnap.set(it.uid, {
            listed: true, ask: it.listing.ask_id,
            left: it.listing.amount_left != null ? Number(it.listing.amount_left) : 1,
            price: it.listing.price
        });
    }
}
function stopSalePolling() {
    if (state.saleTimer) { clearInterval(state.saleTimer); state.saleTimer = null; }
}
function startSalePolling() {
    stopSalePolling();
    state.saleTimer = setInterval(pollSales, 45000);
}
async function pollSales() {
    if (document.hidden) return;
    try {
        const res = await fetch('/api/catalog', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        const items = Array.isArray(data.items) ? data.items : [];
        if (!state.saleSnap) initializeSaleSnap(state.catalog);
        for (const it of items) {
            if (!it || it.platform !== 'objkt') continue;
            const item = state.byUid.get(it.uid);
            if (!item) continue;
            const prev = state.saleSnap.get(it.uid);
            const cur = (it.listing && it.listing.ask_id) ? {
                ask: it.listing.ask_id,
                left: it.listing.amount_left != null ? Number(it.listing.amount_left) : 1,
                price: it.listing.price
            } : null;
            if (prev && prev.listed) {
                if (!cur || (prev.left != null && cur.left < prev.left)) {
                    if (cur) { item.listing = it.listing; item.listing.amount_left = cur.left; }
                    celebrateSale(it.uid, {
                        name: it.name,
                        price: prev.price != null ? trimNum(prev.price) + ' XTZ' : '',
                        keepListing: !!cur, listing: cur ? item.listing : null
                    });
                } else if (cur) {
                    item.listing = it.listing;
                }
            } else if (cur) {
                item.listing = it.listing;
            }
            if (!cur && item.listing) item.listing = null;
            state.saleSnap.set(it.uid, { listed: !!cur, left: cur ? cur.left : null, ask: cur ? cur.ask : null, price: cur ? cur.price : null });
        }
    } catch (e) { /* ignore (offline) */ }
}

// ------------------------------------------------------------------ artwork card + in-room purchase
function cardBuyHtml(item) {
    const L = item.listing;
    let html = '';
    if (state.buy.pending[item.uid]) {
        return '<button class="card-btn buy" id="card-buy" disabled><span class="buy-spin" aria-hidden="true"></span>Confirming…</button>';
    }
    if (item.platform === 'objkt' && L && L.currency === 'XTZ' && L.ask_id) {
        const armed = !!state.buy.armed[item.uid];
        html += '<button class="card-btn buy' + (armed ? ' armed' : '') + '" id="card-buy">' +
            (armed ? 'Confirm purchase · ' + esc(fmtPrice(L)) : 'Buy now · ' + esc(fmtPrice(L))) + '</button>';
        return html;
    }
    if (state.soldUids.has(item.uid) || state.buy.owned.has(item.uid) || item.soldNow) {
        html += '<div class="card-sold">SOLD</div>';
    }
    if (L && L.currency !== 'XTZ' && L.url) {
        html += '<a class="card-btn" href="' + esc(L.url) + '" target="_blank" rel="noopener">Buy on ' + esc(L.platform || 'marketplace') + ' ↗</a>';
    }
    if (!html) html += '<div class="card-buy-note">' + (item.platform === 'objkt' ? 'Not currently listed on objkt' : '') + '</div>';
    return html;
}
function setCardStatus(html, kind) {
    const el = $('#card-buy-status');
    if (!el) return;
    el.className = 'card-buy-status' + (kind ? ' ' + kind : '');
    el.innerHTML = html || '';
}
function refreshCard(uid) {
    if (state.cardUid === uid && state.cardUid) openCard(uid);
}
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
        '<div class="card-buy" id="card-buy-wrap">' + cardBuyHtml(item) + '</div>' +
        '<div class="card-buy-status" id="card-buy-status">' + (state.buy.armed[item.uid] ? 'Click confirm, then approve in your wallet.' : '') + '</div>' +
        '<div class="card-actions">' +
        '<a class="card-btn" href="/?work=' + encodeURIComponent(item.slug || item.uid) + '">Open work ↗</a>' +
        (item.url ? '<a class="card-btn" href="' + esc(item.url) + '" target="_blank" rel="noopener">objkt ↗</a>' : '') +
        (!state.edit.active ? '<button class="card-btn" id="card-remove">Remove</button>' : '') +
        '</div>';
    card.hidden = false;
    $('#card-close').addEventListener('click', closeCard);
    const rm = $('#card-remove');
    if (rm) rm.addEventListener('click', () => { if (slotId) unhang(slotId); closeCard(); });
    const buyBtn = $('#card-buy');
    if (buyBtn && !buyBtn.disabled) buyBtn.addEventListener('click', (e) => { e.stopPropagation(); onRoomBuyClick(item); });
}
async function onRoomBuyClick(item) {
    const L = item.listing;
    if (!L || item.platform !== 'objkt' || L.currency !== 'XTZ' || !L.ask_id) return;
    try {
        if (!window.JanisWallet) {
            setCardStatus('Loading wallet…');
            await loadWalletScript();
        }
        let st = window.JanisWallet.getState ? window.JanisWallet.getState() : null;
        if (!st || !st.tez) {
            setCardStatus('Approve the connection in your Tezos wallet…');
            const b0 = $('#card-buy'); if (b0) b0.disabled = true;
            await window.JanisWallet.connectTezos();
            st = window.JanisWallet.getState ? window.JanisWallet.getState() : state.wallet;
            state.wallet = st || state.wallet;
            updateBar();
            if (!st || !st.tez) {
                setCardStatus('Wallet not connected.', 'err');
                const b1 = $('#card-buy'); if (b1) b1.disabled = false;
                return;
            }
        }
        if (!state.buy.armed[item.uid]) {
            state.buy.armed[item.uid] = true;
            refreshCard(item.uid);
            setCardStatus('Ready to buy <b>' + esc(item.name) + '</b> for <b>' + esc(fmtPrice(L)) + '</b>. Click confirm, then approve in your wallet.');
            return;
        }
        const btn = $('#card-buy');
        if (btn) { btn.disabled = true; btn.classList.remove('armed'); btn.innerHTML = '<span class="buy-spin" aria-hidden="true"></span>Confirming…'; }
        state.buy.pending[item.uid] = true;
        setCardStatus('Confirm the transaction in your wallet…');
        const res = await window.JanisWallet.buyObjkt({
            contract: L.marketplace_contract || L.marketplace,
            marketplace: L.marketplace_contract || L.marketplace,
            askId: L.ask_id,
            priceMutez: L.price_mutez,
            amount: 1,
            onApproved: () => { setCardStatus('Transaction sent — waiting for confirmation…'); }
        });
        state.buy.pending[item.uid] = false;
        state.buy.armed[item.uid] = false;
        const hash = res && res.hash;
        const priceLabel = fmtPrice(L);
        if (L.amount_left != null && Number(L.amount_left) > 1) {
            item.listing.amount_left = Number(L.amount_left) - 1;
            state.celebrated.delete(item.uid);
            celebrateSale(item.uid, { name: item.name, price: priceLabel, keepListing: true, listing: item.listing });
        } else {
            item.listing = null;
            state.celebrated.delete(item.uid);
            celebrateSale(item.uid, { name: item.name, price: priceLabel });
        }
        state.buy.owned.add(item.uid);
        refreshCard(item.uid);
        setCardStatus('Purchase confirmed ✓ <a href="https://tzkt.io/' + encodeURIComponent(hash || '') + '" target="_blank" rel="noopener">view on tzkt ↗</a>', 'ok');
        showToast('Purchase submitted · congratulations');
        setTimeout(async () => {
            const addr = state.wallet && state.wallet.tez && state.wallet.tez.address;
            if (!addr) return;
            try {
                const items = await fetchOwned(addr);
                if (items.length) {
                    state.ownItems = items; state.isPreview = false;
                    for (const it of items) state.byUid.set(it.uid, it);
                    renderTray();
                    if (!Array.from(state.placed.values()).includes(item.uid)) {
                        const sl = nextFreeSlot();
                        if (sl) hang(sl.id, item.uid);
                    }
                }
            } catch (e) { /* ignore */ }
        }, 2600);
    } catch (err) {
        console.error(err);
        state.buy.pending[item.uid] = false;
        state.buy.armed[item.uid] = false;
        let msg = (err && (err.message || err.description)) || String(err);
        if (err && err.data && err.data.message) msg = err.data.message;
        refreshCard(item.uid);
        const b = $('#card-buy'); if (b) b.disabled = false;
        setCardStatus('Purchase failed: ' + esc(String(msg).slice(0, 240)), 'err');
    }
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
    body.querySelectorAll('.tray-item').forEach((btn) => {
        btn.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            startTrayDrag(btn.dataset.uid, e, btn);
        });
    });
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
        const i = Number(b.dataset.i);
        flyToView(state.gallery.views[i]);
        toggleViews(false);
    }));
}
function renderGalleries() {
    const el = $('#galleries');
    if (!el || !state.rooms) return;
    el.innerHTML = state.rooms.galleries.map((g) => {
        const on = g.id === state.galleryId;
        const poster = g.scene && g.scene.posterUrl;
        return '<button class="gallery-item' + (on ? ' on' : '') + '" data-gid="' + esc(g.id) + '">' +
            (poster ? '<img src="' + esc(poster) + '" alt="" loading="lazy">' : '<span class="gallery-thumb"></span>') +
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
    if (!b) return;
    b.textContent = state.mode === 'look' ? 'Walk' : 'Look';
    b.title = state.mode === 'look' ? 'Walk through the gallery (W A S D)' : 'Back to look-around';
    const hint = document.querySelector('#hint span');
    if (hint && !state.edit.active) {
        hint.textContent = state.mode === 'walk' ? 'Drag to look · W A S D to walk · click a work' : 'Drag to look · click a work · switch to Walk to move';
    }
}
function toggleMode() {
    if (!isReady()) return;
    state.mode = state.mode === 'look' ? 'walk' : 'look';
    if (state.mode === 'walk') { state.cam.pos.y = 1.62; } else { state.keys.clear(); }
    updateModeBtn();
}
function updateCredit() {
    const a = state.gallery && state.gallery.attribution;
    let el = document.querySelector('#room-credit');
    if (!a) { if (el) el.remove(); return; }
    if (!el) {
        el = document.createElement('div');
        el.id = 'room-credit'; el.className = 'room-credit';
        document.body.appendChild(el);
    }
    el.innerHTML = 'Gallery: <a href="' + esc(a.url || '#') + '" target="_blank" rel="noopener">' + esc(a.title || 'Gallery') + '</a>' +
        ' by ' + esc(a.author || '') + (a.license ? ' · ' + esc(a.license) : '');
}
function updateBar() {
    const nameEl = $('#bar-gallery-name');
    if (nameEl) nameEl.textContent = state.gallery ? state.gallery.name : 'Room';
    const btnWallet = $('#btn-wallet');
    if (btnWallet) {
        const tez = state.wallet && state.wallet.tez && state.wallet.tez.address;
        const narrow = (window.innerWidth || 1200) < 560 || document.body.classList.contains('touch');
        btnWallet.textContent = tez ? (narrow ? shortAddr(tez) : 'Tezos ' + shortAddr(tez)) : 'Connect';
        btnWallet.classList.toggle('connected', !!tez);
    }
    const editBtn = $('#btn-edit');
    if (editBtn) editBtn.hidden = !(state.isAdmin && state.access === 'ok' && isReady());
    const multi = !!(state.rooms && state.rooms.galleries && state.rooms.galleries.length > 1);
    const galBtn = $('#btn-gallery');
    if (galBtn) galBtn.hidden = !multi;
    if (!multi) { const gp = $('#galleries'); if (gp) { state.galleriesOpen = false; gp.hidden = true; } }
    updateCredit();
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
            try { window.JanisWallet.onChange((st) => { state.wallet = st || { tez: null, evm: null }; onWalletChange(); }); } catch (e) { /* ignore */ }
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
    if (g && g.scene && g.scene.posterUrl) gate.style.setProperty('--gate-poster', 'url("' + g.scene.posterUrl + '")');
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
    if (state.wallet && state.wallet.tez && state.wallet.tez.address !== addr) return;
    state.ownedLoading = false;
    if (items.length > 0) { state.ownItems = items; state.isPreview = false; await grantAccess(); return; }
    if (state.isAdmin) { state.ownItems = pickPreviewItems(); state.isPreview = true; await grantAccess(); return; }
    state.ownItems = []; state.isPreview = false; showGate('none');
}
async function grantAccess() {
    const wasLocked = state.access !== 'ok' || !isReady();
    state.access = 'ok';
    hideGate(); updateBar(); renderTray();
    if (wasLocked) {
        const params = new URLSearchParams(location.search);
        let want = params.get('g');
        if (!want || !galleryById(want)) { try { want = localStorage.getItem('janis-room-gallery'); } catch (e) { want = null; } }
        if (!want || !galleryById(want)) want = (state.rooms && state.rooms.default) || (state.rooms.galleries[0] && state.rooms.galleries[0].id);
        await switchGallery(want, true);
        restoreWorks();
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
    updateBar(); updateCredit(); showVeil(0);
    try {
        await bootViewer();
        startSalePolling();
        updateCredit();
        if (state.access === 'ok') restoreWorks();
    } catch (err) {
        console.error(err);
        const veil = $('#veil');
        if (veil) { veil.hidden = false; veil.classList.remove('done'); veil.innerHTML = '<div class="veil-in"><b>Could not load the gallery</b><span>' + esc((err && err.message) || err) + '</span></div>'; }
    }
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
        initializeSaleSnap(state.catalog);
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
    startSalePolling();
    await restoreWallet();
    if (state.access === 'idle') showGate('connect');
}

function bindCanvasInput() {
    document.addEventListener('pointerdown', (e) => {
        const en = state.engine;
        if (!en || e.target !== en.canvas || e.button !== 0) return;
        const isTouchPtr = e.pointerType === 'touch' || e.pointerType === 'pen';
        if (isTouchPtr) document.body.classList.add('touch');
        if (state.edit.active) {
            const ray = rayFromClick(e.clientX, e.clientY);
            let hit = null;
            if (ray) {
                const wh = snapRayToWalls(ray);
                const cl = wh && clampSnap(wh, 0.6, 0.6);
                if (cl) hit = findNearestSlotOnWall(wh.wall.id, cl.t, cl.y, 0.62, false);
            }
            if (hit) {
                e.preventDefault();
                state.tween = null;
                state.editDrag = { slotId: hit.id, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, px: e.clientX, py: e.clientY, moved: false, cand: null, needUpdate: false };
                selectEditSlot(hit.id);
                return;
            }
        }
        if (isTouchPtr && state.joy && state.joyEl) {
            const r = en.canvas.getBoundingClientRect();
            const lx = (e.clientX - r.left) / Math.max(1, r.width);
            const ly = (e.clientY - r.top) / Math.max(1, r.height);
            if (lx < 0.5 && ly > 0.28) {
                state.joy.id = e.pointerId; state.joy.active = true;
                state.joy.cx = e.clientX; state.joy.cy = e.clientY;
                state.joy.x = 0; state.joy.y = 0;
                updateJoyUI();
                e.preventDefault();
                return;
            }
        }
        state.drag = { x: e.clientX, y: e.clientY, px: e.clientX, py: e.clientY, id: e.pointerId, moved: false, t: performance.now() };
        state.tween = null;
    }, true);
    document.addEventListener('pointermove', (e) => {
        if (state.joy && state.joy.active && e.pointerId === state.joy.id) {
            if (e.cancelable) e.preventDefault();
            let dx = e.clientX - state.joy.cx, dy = e.clientY - state.joy.cy;
            const max = 46, len = Math.hypot(dx, dy);
            if (len > max) { dx *= max / len; dy *= max / len; }
            state.joy.x = dx / max; state.joy.y = dy / max;
            updateJoyUI();
            return;
        }
        if (state.editDrag) {
            const ed = state.editDrag;
            if (ed.pointerId != null && e.pointerId != null && e.pointerId !== ed.pointerId) return;
            ed.px = e.clientX; ed.py = e.clientY;
            if (!ed.moved && Math.hypot(e.clientX - ed.startX, e.clientY - ed.startY) > 4) {
                ed.moved = true;
                const mesh = state.phMeshes.get(ed.slotId);
                if (mesh) mesh.material = state.placeholderSelMat;
                showToast('Drag to move · release to drop');
            }
            if (ed.moved) { ed.needUpdate = true; if (e.cancelable) e.preventDefault(); }
            return;
        }
        const d = state.drag;
        if (!d || !isReady()) return;
        if (d.id != null && e.pointerId != null && e.pointerId !== d.id) return;
        const dx = e.clientX - d.px, dy = e.clientY - d.py;
        d.px = e.clientX; d.py = e.clientY;
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) d.moved = true;
        state.cam.yaw -= dx * 0.0032;
        state.cam.pitch = clamp(state.cam.pitch - dy * 0.0028, -1.45, 1.45);
    }, true);
    document.addEventListener('pointerup', (e) => {
        if (state.joy && state.joy.active && e.pointerId === state.joy.id) {
            state.joy.active = false; state.joy.id = null; state.joy.x = 0; state.joy.y = 0; updateJoyUI();
            return;
        }
        if (state.editDrag) {
            if (state.editDrag.pointerId != null && e.pointerId != null && e.pointerId !== state.editDrag.pointerId) return;
            finishEditDrag();
            return;
        }
        const d = state.drag;
        if (d && d.id != null && e.pointerId != null && e.pointerId !== d.id) return;
        state.drag = null;
        if (!d || !isReady() || d.moved || performance.now() - d.t > 750) return;
        if (!state.engine || e.target !== state.engine.canvas) return;
        handleCanvasClick(e.clientX, e.clientY);
    }, true);
    document.addEventListener('pointercancel', (e) => {
        if (state.joy && state.joy.active && e.pointerId === state.joy.id) {
            state.joy.active = false; state.joy.id = null; state.joy.x = 0; state.joy.y = 0; updateJoyUI();
        }
        if (state.editDrag) state.editDrag = null;
        state.drag = null;
    }, true);
    document.addEventListener('wheel', (e) => {
        const en = state.engine;
        if (!en || !isReady() || e.target !== en.canvas) return;
        e.preventDefault();
        const step = clamp(-e.deltaY * 0.0022, -1.3, 1.3);
        const yaw = state.cam.yaw;
        state.cam.pos.x += -Math.sin(yaw) * step;
        state.cam.pos.z += -Math.cos(yaw) * step;
        clampCamPos();
        state.tween = null;
    }, { passive: false });
    document.addEventListener('keydown', (e) => {
        if (isTyping()) return;
        const k = (e.key || '').toLowerCase();
        if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
            if (state.mode === 'walk') { state.keys.add(k); if (k.startsWith('arrow')) e.preventDefault(); }
        }
        if (e.key === 'Shift') state.shift = true;
    });
    document.addEventListener('keyup', (e) => {
        const k = (e.key || '').toLowerCase();
        state.keys.delete(k);
        if (e.key === 'Shift') state.shift = false;
    });
    window.addEventListener('blur', () => { state.keys.clear(); state.shift = false; state.drag = null; });
    window.addEventListener('resize', resizeEngine);
}

function bindStaticUI() {
    bindCanvasInput();
    initTouchUI();
    document.addEventListener('visibilitychange', () => { if (!document.hidden && state.rooms) pollSales(); });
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
    on('#edit-fill', 'click', () => {
        const n = autoFillWalls();
        showToast(n ? n + ' placeholder' + (n === 1 ? '' : 's') + ' added' : 'No empty wall space left');
        renderEditPanel();
    });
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
            updateSlotPlaceholder(slot);
            wallIndexBuild();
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
            if (!hadPanel && state.mode === 'walk') { state.mode = 'look'; state.keys.clear(); updateModeBtn(); }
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
    toggleMode, flyToView,
    view(i) { if (!state.gallery || !state.gallery.views[i]) return null; flyToView(state.gallery.views[i]); return state.gallery.views[i].name; },
    placeholders: placeholdersApi,
    celebrate(uid, info) { return celebrateSale(uid, Object.assign({ force: true }, info || {})); },
    pollSales,
    snap: (pos, w, h) => { const c = snapPointToNetwork(pos || [0, 1.5, 0], Number(w) || 1.15, Number(h) || 0.9, null); return c ? { pos: c.pos.map(r3n), normal: [r5n(c.normal[0]), 0, r5n(c.normal[2])], wall: c.wall.id, t: c.t, y: c.y } : null; },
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
