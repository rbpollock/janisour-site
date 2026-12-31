/* Janisour gallery — elastic wall, detail view, objkt checkout, print orders.
   Vanilla JS, no build step for the app itself (wallet bridge is prebuilt in
   vendor/janis-wallet.js and lazy-loaded on first wallet interaction). */
(() => {
  'use strict';

  // ---------------------------------------------------------------- helpers
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const ESCMAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESCMAP[c]);
  const isMobile = () => window.innerWidth <= 700;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function fmtDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d)) return '—';
    const lang = window.I18N && window.I18N.lang;
    if (lang === 'ko') return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
    if (lang === 'fa') {
      try { return new Intl.DateTimeFormat('fa-IR-u-ca-gregory', { year: 'numeric', month: 'short', day: 'numeric' }).format(d); } catch (e) { /* fall through */ }
    }
    return MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
  }
  function trimNum(n) {
    const v = Number(n);
    if (!isFinite(v)) return String(n);
    return v.toLocaleString('en-US', { maximumFractionDigits: 4 });
  }
  function fmtPrice(L) {
    if (!L || L.price == null) return '';
    return trimNum(L.price) + ' ' + (L.currency === 'ETH' ? 'ETH' : L.currency === 'XTZ' ? 'XTZ' : L.currency);
  }
  function shortAddr(a) { return a ? a.slice(0, 6) + '…' + a.slice(-4) : ''; }
  function shortHash(h) { return h ? h.slice(0, 10) + '…' : ''; }
  const NEW_DAYS = 30;
  function isNewItem(it) {
    if (!it || !it.created_at) return false;
    const ts = Date.parse(it.created_at);
    return isFinite(ts) && (Date.now() - ts) <= NEW_DAYS * 86400000;
  }
  const IPFS_GATEWAYS = [
    'https://ipfs.transientusercontent.xyz/ipfs/',
    'https://ipfs.filebase.io/ipfs/',
    'https://gateway.pinata.cloud/ipfs/',
    'https://w3s.link/ipfs/',
  ];
  function gatewayUrl(uri) {
    if (!uri) return '';
    if (uri.startsWith('http')) return uri;
    return IPFS_GATEWAYS[0] + uri.replace('ipfs://', '');
  }
  async function fetchJSON(url, opts) {
    const r = await fetch(url, opts);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  function hashStr(s) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, rnd) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // ------------------------------------------------------------------ state
  const S = {
    meta: null,
    items: [],
    byUid: new Map(),
    about: null,
    filtered: [],
    wallOrder: [],
    filter: { platform: 'all', collection: 'all', sale: false, q: '', sort: 'newest' },
    openUid: null,
    aboutOpen: false,
    panelOpen: false,
    wallet: { tez: null, evm: null },
    walletScript: null,
    buyArmed: {},
    buyPending: {},
    liveHolders: {},
    optimisticOwners: {},
    liveReq: {},
    ownedKeys: new Set(),
    ownedReady: false,
    ownedSig: '',
    roomEligible: false,
    ownedAt: 0,
    ownedReq: 0,
    print: { options: null, quote: null },
    nonce: Math.floor(Math.random() * 1e9),
    imgLoaded: 0,
    imgTotal: 0,
    introDone: false,
    introTimer: null,
    adminConfig: null,
    highlights: [],
    hlOpen: null,
  };

  // ------------------------------------------------------------- DOM handles
  const root = document.documentElement;
  const wall = $('#wall');
  const detailEl = $('#detail');
  const aboutEl = $('#about-view');
  const emptyEl = $('#empty');
  const panelEl = $('#panel');
  const walletMenu = $('#wallet-menu');
  const loaderEl = $('#loader');
  const loaderCount = $('#loader-count');
  const loaderTotal = $('#loader-total');
  const barMeta = $('#bar-meta');
  const prevBtn = $('#arrow-prev');
  const nextBtn = $('#arrow-next');
  const printDialog = $('#print-dialog');
  const toastEl = $('#toast');
  const hlBlockEl = $('#hl-block');
  const hlViewEl = $('#hl-view');

  // ------------------------------------------------------------- geometry/L
  const L = { W: 0, H: 0, geom: null };
  const K = 0.05, D = 0.74; // recomposition spring (per 60fps step)
  const cells = []; // all cells incl. About
  let aboutCell = null;
  let roomCell = null;
  let allCell = null;
  const collCells = new Map();
  const cellByUid = new Map();
  let rafId = 0, running = false, lastT = 0;

  function measure() {
    L.W = root.clientWidth;
    L.H = window.innerHeight;
  }

  // --------------------------------------------------------------- wall core
  function planRows(w, h, n) {
    let r = 1, dev = Infinity;
    for (let q = 1; q <= n; q++) {
      const d = Math.abs(Math.log((w * q * q) / (n * h)));
      if (d < dev) { dev = d; r = q; }
    }
    return { r, dev };
  }

  function setTarget(c, x, y, w, h) {
    c.tx = x; c.ty = y; c.tw = Math.max(0, w); c.th = Math.max(0, h);
    c.sleep = false;
  }
  function hideCell(c) { setTarget(c, L.W / 2, L.H / 2, 0, 0); }

  function fillRect(x, y, w, h, list) {
    const n = list.length;
    if (!n || w <= 0 || h <= 0) { for (const c of list) hideCell(c); return; }
    const { r } = planRows(w, h, n);
    const k = Math.floor(n / r), rem = n % r;
    let idx = 0;
    for (let i = 0; i < r; i++) {
      const m = k + Math.floor(((i + 1) * rem) / r) - Math.floor((i * rem) / r);
      const cw = w / m, ch = h / r;
      for (let j = 0; j < m; j++) {
        const c = list[idx++];
        setTarget(c, x + j * cw, y + i * ch, cw, ch);
      }
    }
  }

  function allocate(regs, n) {
    const area = regs.map((g) => Math.max(0, g.w) * Math.max(0, g.h));
    const sum = area.reduce((a, b) => a + b, 0) || 1;
    const raw = area.map((a) => (a / sum) * n);
    const cnt = raw.map(Math.floor);
    let left = n - cnt.reduce((a, b) => a + b, 0);
    raw.map((v, j) => [v - Math.floor(v), j]).sort((a, b) => b[0] - a[0])
      .forEach(([, j]) => { if (left-- > 0) cnt[j]++; });
    return cnt;
  }

  // Wall cells for the closed state: About, then either the chosen collection's
  // works with an "All works" block to leave it, or — in the all-works view — a
  // solid collection block placed before the first work of each collection.
  function activeList() {
    const withRoom = (arr) => {
      if (S.roomEligible && roomCell) arr.splice(Math.min(2, arr.length), 0, roomCell);
      return arr;
    };
    const works = S.wallOrder.map((uid) => cellByUid.get(uid)).filter(Boolean);
    const inCollection = S.filter && S.filter.collection !== 'all';
    if (!works.length) return withRoom(inCollection ? [aboutCell, allCell] : [aboutCell]);
    if (inCollection) return withRoom([aboutCell, allCell, ...works]);
    // Collection blocks are spread evenly through the works instead of sitting
    // before each collection's first work (large collections start early in the
    // shuffle, which bunched most blocks near the top).
    const present = new Set();
    for (const w of works) {
      const slug = w.item && w.item.collection_slug;
      if (slug && collCells.has(slug)) present.add(slug);
    }
    const ordered = ((S.meta && S.meta.collections) || []).map((c) => c.slug).filter((slug) => present.has(slug));
    for (const slug of present) if (ordered.indexOf(slug) < 0) ordered.push(slug);
    const blocks = ordered.map((slug) => collCells.get(slug)).filter((cc) => cc && (cc.count || 0) > 0);
    const total = works.length + blocks.length;
    const out = [aboutCell];
    if (!blocks.length) { out.push(...works); return withRoom(out); }
    // Stratified random slots: every block stays inside its own slice of the
    // sequence (so they remain spread across the wall) but the spot inside each
    // slice is jittered deterministically per filter — less predictable rhythm.
    const rnd = mulberry32(hashStr((S.wallSig || '0') + '|blocks'));
    const stride = total / blocks.length;
    const minGap = Math.max(1, Math.floor(stride * 0.45));
    const slotSet = new Set();
    for (let k = 0; k < blocks.length; k++) {
      const lo = Math.max(1, Math.floor(k * stride) + 1);
      const hi = Math.max(lo, Math.min(total, Math.floor((k + 1) * stride)));
      let p = lo + Math.floor(rnd() * (hi - lo + 1));
      for (let tries = 0; tries < 10; tries++) {
        let clash = false;
        for (const q of slotSet) if (Math.abs(q - p) < minGap) { clash = true; break; }
        if (!clash) break;
        p = lo + Math.floor(rnd() * (hi - lo + 1));
      }
      while (slotSet.has(p)) p = p < total ? p + 1 : 1;
      slotSet.add(p);
    }
    const blockAt = new Map();
    [...slotSet].sort((a, b) => a - b).forEach((p, i) => blockAt.set(p, blocks[i]));
    let wi = 0;
    for (let idx = 1; idx <= total; idx++) {
      if (blockAt.has(idx)) out.push(blockAt.get(idx));
      else out.push(works[wi++]);
    }
    return withRoom(out);
  }

  function layoutClosed() {
    const W = L.W, H = L.H;
    const list = activeList();
    for (const c of cells) c.inSet = false;
    list.forEach((c) => { c.inSet = true; });
    for (const c of cells) if (!c.inSet) hideCell(c);

    if (S.wallOrder.length === 0) {
      // nothing matches: About (+ the All works block when inside a collection)
      const s = Math.min(W, H) * 0.3;
      if (S.filter && S.filter.collection !== 'all' && allCell) {
        setTarget(aboutCell, (W - s * 1.7) / 2, (H - s) / 2, s, s);
        setTarget(allCell, (W + s * 0.7) / 2, (H - s) / 2, s, s);
      } else {
        setTarget(aboutCell, (W - s) / 2, (H - s) / 2, s, s);
      }
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;
    if (hlGap && hlGap.active && hlGap.mode === 'desktop' && hlGap.n === list.length) {
      const reserved = new Set(hlGap.reserved);
      let si = 0;
      for (const c of list) {
        while (reserved.has(si)) si++;
        const slot = hlGap.slots[si];
        if (!slot) break;
        setTarget(c, slot.x, slot.y, slot.w, slot.h);
        si++;
      }
      return;
    }
    fillRect(0, 0, W, H, list);
    // keep About pinned top-left (first row, first cell) — already first in list
  }

  function regionsAround(px, py, pw, ph) {
    return [
      { x: 0, y: 0, w: L.W, h: py },
      { x: 0, y: py + ph, w: L.W, h: L.H - py - ph },
      { x: 0, y: py, w: px, h: ph },
      { x: px + pw, y: py, w: L.W - px - pw, h: ph },
    ];
  }

  function scatterOthers(others, regs) {
    const cnt = allocate(regs, others.length);
    const sorted = others.slice().sort((a, b) => (a.ty - b.ty) || (a.tx - b.tx));
    const topL = sorted.slice(0, cnt[0]);
    const botL = cnt[1] ? sorted.slice(sorted.length - cnt[1]) : [];
    const midRaw = sorted.slice(cnt[0], sorted.length - cnt[1]);
    const mid = midRaw.slice().sort((a, b) => (a.tx + a.tw / 2) - (b.tx + b.tw / 2));
    const leftL = mid.slice(0, cnt[2]);
    const rightL = mid.slice(cnt[2], cnt[2] + cnt[3]);
    [topL, botL, leftL, rightL].forEach((list, j) => fillRect(regs[j].x, regs[j].y, regs[j].w, regs[j].h, list));
  }

  function layoutOpenWork() {
    const W = L.W, H = L.H;
    const open = cellByUid.get(S.openUid);
    if (!open) { layoutClosed(); return; }
    const im = open.item.image || { width: 4, height: 5 };
    const ar = clamp((im.width || 4) / (im.height || 5), 0.35, 2.6);
    const paneW = Math.round(clamp(W * 0.27, 280, 400));
    const maxBlockW = W * 0.82;
    let ph = H * 0.84, pw = ph * ar;
    if (pw + paneW > maxBlockW) { pw = Math.max(160, maxBlockW - paneW); ph = pw / ar; }
    if (ph > H * 0.86) { ph = H * 0.86; pw = ph * ar; }
    const gw = pw + paneW;
    const px = Math.round((W - gw) / 2), py = Math.round((H - ph) / 2);
    L.geom = { px, py, pw, ph, paneW, paneX: px + pw, gw };
    for (const c of cells) c.inSet = false;
    open.inSet = true;
    setTarget(open, px, py, pw, ph);
    detailEl.style.transform = 'translate3d(' + (px + pw) + 'px,' + py + 'px,0)';
    detailEl.style.width = paneW + 'px';
    detailEl.style.height = ph + 'px';
    const others = cells.filter((c) => c !== open && !c.isColl);
    scatterOthers(others, regionsAround(px, py, gw, ph));
    for (const c of cells) if (!c.inSet) hideCell(c);
    emptyEl.hidden = true;
  }

  function layoutAbout() {
    const W = L.W, H = L.H;
    const pw = Math.round(Math.min(W * 0.62, 820));
    const ph = Math.round(H * 0.84);
    const px = Math.round((W - pw) / 2), py = Math.round((H - ph) / 2);
    aboutEl.style.transform = 'translate3d(' + px + 'px,' + py + 'px,0)';
    aboutEl.style.width = pw + 'px';
    aboutEl.style.height = ph + 'px';
    for (const c of cells) c.inSet = false;
    hideCell(aboutCell);
    const others = cells.filter((c) => c !== aboutCell && !c.isColl);
    scatterOthers(others, regionsAround(px, py, pw, ph));
    emptyEl.hidden = true;
  }

  function layoutMobile() {
    const W = L.W;
    const cols = W < 480 ? 3 : 4;
    const cw = W / cols;
    const padTop = 46;
    const list = activeList();
    if (hlGap && hlGap.active && hlGap.mode === 'mobile' && hlGap.n === list.length) {
      for (const c of cells) c.inSet = false;
      const reserved = new Set(hlGap.reserved);
      let si = 0;
      for (const c of list) {
        while (reserved.has(si)) si++;
        const slot = hlGap.slots[si];
        if (!slot) break;
        c.inSet = true;
        setTarget(c, slot.x, slot.y, slot.w, slot.h);
        si++;
      }
      for (const c of cells) if (!c.inSet) hideCell(c);
      wall.style.height = (hlGap.padTop + hlGap.rows * hlGap.cw) + 'px';
      emptyEl.hidden = true;
      snapAll();
      return;
    }
    for (const c of cells) c.inSet = false;
    list.forEach((c, i) => {
      c.inSet = true;
      const col = i % cols, row = Math.floor(i / cols);
      setTarget(c, col * cw, padTop + row * cw, cw, cw);
    });
    for (const c of cells) if (!c.inSet) hideCell(c);
    wall.style.height = (padTop + Math.ceil(list.length / cols) * cw) + 'px';
    emptyEl.hidden = true;
    snapAll();
  }

  function layout(initial) {
    if (hlVisible && (S.openUid || S.aboutOpen || S.panelOpen)) hideHighlight(true, true);
    measure();
    if (isMobile() && !S.openUid && !S.aboutOpen) {
      layoutMobile();
      if (!initial && !reducedMotion) wake();
      return;
    }
    if (!isMobile()) wall.style.height = '';
    if (S.aboutOpen) layoutAbout();
    else if (S.openUid) layoutOpenWork();
    else layoutClosed();
    if (initial) assignBloom();
    else if (reducedMotion) snapAll();
    wake();
  }

  function assignBloom() {
    const cx = L.W / 2, cy = L.H / 2;
    const maxD = Math.hypot(cx, cy) || 1;
    for (const c of cells) {
      c.x = cx; c.y = cy; c.w = 0; c.h = 0;
      c.vx = c.vy = c.vw = c.vh = 0;
      c.hold = reducedMotion ? 0 : (Math.hypot(c.tx + c.tw / 2 - cx, c.ty + c.th / 2 - cy) / maxD) * 460 + Math.random() * 260;
      c.sleep = false;
    }
  }

  function writeCell(c) {
    const el = c.el;
    if (c.w < 0.6 || c.h < 0.6) {
      el.style.opacity = '0';
      el.style.pointerEvents = 'none';
      el.style.visibility = 'hidden';
      el.style.width = '0px';
      el.style.height = '0px';
      el.style.transform = 'translate3d(' + ((c.x + c.w / 2) | 0) + 'px,' + ((c.y + c.h / 2) | 0) + 'px,0)';
      c.wasHidden = true;
      return;
    }
    if (c.wasHidden !== false) { el.style.visibility = 'visible'; c.wasHidden = false; }
    el.style.opacity = '';
    el.style.pointerEvents = '';
    el.style.width = c.w.toFixed(2) + 'px';
    el.style.height = c.h.toFixed(2) + 'px';
    el.style.transform = 'translate3d(' + c.x.toFixed(2) + 'px,' + c.y.toFixed(2) + 'px,0)';
  }

  function tick(now) {
    const dt = Math.min(80, now - lastT);
    lastT = now;
    const steps = Math.max(1, Math.round(dt / 16.67));
    let moving = false;
    for (const c of cells) {
      if (c.sleep) continue;
      if (c.hold > 0) {
        c.hold -= dt;
        if (c.hold > 0) { moving = true; continue; }
      }
      for (let k = 0; k < steps; k++) {
        c.vx = (c.vx + (c.tx - c.x) * K) * D; c.x += c.vx;
        c.vy = (c.vy + (c.ty - c.y) * K) * D; c.y += c.vy;
        c.vw = (c.vw + (c.tw - c.w) * K) * D; c.w += c.vw;
        c.vh = (c.vh + (c.th - c.h) * K) * D; c.h += c.vh;
      }
      const dist = Math.abs(c.tx - c.x) + Math.abs(c.ty - c.y) + Math.abs(c.tw - c.w) + Math.abs(c.th - c.h);
      const vel = Math.abs(c.vx) + Math.abs(c.vy) + Math.abs(c.vw) + Math.abs(c.vh);
      if (dist < 0.35 && vel < 0.05) {
        c.x = c.tx; c.y = c.ty; c.w = c.tw; c.h = c.th;
        c.vx = c.vy = c.vw = c.vh = 0;
        c.sleep = true;
      } else moving = true;
      writeCell(c);
    }
    if (moving) scheduleTick();
    else running = false;
  }

  function scheduleTick() {
    if (document.hidden) rafId = setTimeout(() => tick(performance.now()), 33);
    else rafId = requestAnimationFrame(tick);
  }

  function wake() {
    if (reducedMotion) { snapAll(); return; }
    if (running) return;
    running = true;
    lastT = performance.now();
    scheduleTick();
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && running) { lastT = performance.now(); }
  });

  function snapAll() {
    for (const c of cells) {
      c.x = c.tx; c.y = c.ty; c.w = c.tw; c.h = c.th;
      c.vx = c.vy = c.vw = c.vh = 0;
      c.hold = 0; c.sleep = true;
      writeCell(c);
    }
  }

  // ------------------------------------------------------------- build cells
  function buildCells() {
    // About tile
    aboutCell = {
      el: document.createElement('div'), img: null, item: null, uid: '__about__', isAbout: true,
      x: 0, y: 0, w: 0, h: 0, tx: 0, ty: 0, tw: 0, th: 0,
      vx: 0, vy: 0, vw: 0, vh: 0, hold: 0, sleep: false, inSet: false,
    };
    aboutCell.el.className = 'cell about-cell';
    aboutCell.el.setAttribute('role', 'button');
    aboutCell.el.setAttribute('aria-label', 'About Janis');
    aboutCell.el.innerHTML = '<div class="about-face"><b>About</b></div>';
    cells.push(aboutCell);

    // Owner-only magenta Room tile (opens /room). Kept out of the wall unless
    // S.roomEligible is true (connected owner / admin), see updateRoomLink().
    roomCell = {
      el: document.createElement('div'), img: null, item: null, uid: '__room__', isAbout: false, isColl: true,
      x: 0, y: 0, w: 0, h: 0, tx: 0, ty: 0, tw: 0, th: 0,
      vx: 0, vy: 0, vw: 0, vh: 0, hold: 0, sleep: false, inSet: false,
    };
    roomCell.el.className = 'cell room-cell';
    roomCell.el.setAttribute('role', 'button');
    roomCell.el.setAttribute('aria-label', 'Room');
    roomCell.el.innerHTML = '<div class="room-face"><b>Room</b></div>';
    cells.push(roomCell);

    // Solid collection blocks (full wall) and the "All works" block (inside a collection)
    const mkSolid = (cls, label, aria) => {
      const c = {
        el: document.createElement('div'), img: null, video: null, item: null, isAbout: false, isColl: true,
        x: 0, y: 0, w: 0, h: 0, tx: 0, ty: 0, tw: 0, th: 0,
        vx: 0, vy: 0, vw: 0, vh: 0, hold: 0, sleep: false, inSet: false, count: 0,
      };
      c.el.className = 'cell coll-cell ' + cls;
      c.el.setAttribute('role', 'button');
      c.el.setAttribute('aria-label', aria);
      c.el.innerHTML = '<div class="coll-face"><span class="coll-count"></span><span class="coll-name"></span></div>';
      c.el.querySelector('.coll-name').textContent = label;
      cells.push(c);
      return c;
    };
    allCell = mkSolid('all-cell', 'All works', 'Show all works');
    allCell.uid = '__all__';
    allCell.isAllBlock = true;
    allCell.el.dataset.coll = '__all__';
    for (const col of (S.meta.collections || [])) {
      const cc = mkSolid('', col.name || col.slug, 'Collection: ' + (col.name || col.slug));
      cc.uid = '__coll__' + col.slug;
      cc.slug = col.slug;
      cc.name = col.name || col.slug;
      cc.count = col.count || 0;
      cc.el.dataset.coll = col.slug;
      collCells.set(col.slug, cc);
    }

    S.imgLoaded = 0;
    S.imgTotal = S.items.length;
    root.style.setProperty('--n', S.items.length);
    const frag = document.createDocumentFragment();
    for (const item of S.items) {
      const el = document.createElement('div');
      el.className = 'cell work';
      if (isNewItem(item)) el.classList.add('is-new');
      el.dataset.uid = item.uid;
      const inner = document.createElement('div');
      inner.className = 'inner';
      const img = document.createElement('img');
      img.alt = '';
      img.decoding = 'async';
      img.draggable = false;
      img.loading = 'eager';
      img.fetchPriority = 'low';
      img.addEventListener('load', () => {
        img.classList.add('ld'); S.imgLoaded++;
        if (item.listing) el.classList.add('listed');
      }, { once: true });
      img.addEventListener('error', () => { img.classList.add('ld'); S.imgLoaded++; }, { once: true });
      if (item.image) img.src = item.image.thumb;
      inner.appendChild(img);
      let video = null;
      if (item.video && item.video.src) {
        video = document.createElement('video');
        video.muted = true;
        video.loop = true;
        video.playsInline = true;
        video.setAttribute('playsinline', '');
        video.setAttribute('muted', '');
        video.preload = 'none';
        video.dataset.src = item.video.src;
        if (item.image) video.poster = item.image.thumb;
        inner.appendChild(video);
      }
      const label = document.createElement('span');
      label.className = 'cell-label';
      label.textContent = (video ? '▶ ' : '') + item.name + (item.listing ? ' · ' + fmtPrice(item.listing) : '');
      el.appendChild(inner);
      el.appendChild(label);
      frag.appendChild(el);

      const c = {
        el, img, video, item, uid: item.uid, isAbout: false,
        x: 0, y: 0, w: 0, h: 0, tx: 0, ty: 0, tw: 0, th: 0,
        vx: 0, vy: 0, vw: 0, vh: 0, hold: 0, sleep: false, inSet: false,
      };
      cells.push(c);
      cellByUid.set(item.uid, c);
    }
    wall.appendChild(aboutCell.el);
    wall.appendChild(roomCell.el);
    for (const cc of collCells.values()) wall.appendChild(cc.el);
    wall.appendChild(allCell.el);
    wall.appendChild(frag);
  }

  // ------------------------------------------------------------------ filter
  function sortList(list, sort) {
    const byNew = (a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''));
    const s = {
      newest: byNew,
      oldest: (a, b) => -byNew(a, b),
      az: (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'en', { sensitivity: 'base' }),
      price_asc: (a, b) => {
        const pa = a.listing && a.listing.price != null ? a.listing.price : Infinity;
        const pb = b.listing && b.listing.price != null ? b.listing.price : Infinity;
        return pa - pb || byNew(a, b);
      },
      price_desc: (a, b) => {
        const pa = a.listing && a.listing.price != null ? a.listing.price : -Infinity;
        const pb = b.listing && b.listing.price != null ? b.listing.price : -Infinity;
        return pb - pa || byNew(a, b);
      },
    }[sort] || byNew;
    return list.slice().sort((a, b) => s(a, b) || String(a.uid).localeCompare(String(b.uid)));
  }

  function applyFilter(opts = {}) {
    if (hlVisible) hideHighlight(true, true);
    const f = S.filter;
    const q = f.q.trim().toLowerCase();
    const list = S.items.filter((it) => {
      if (f.platform !== 'all' && it.platform !== f.platform) return false;
      if (f.collection !== 'all' && it.collection_slug !== f.collection) return false;
      if (f.sale && !it.listing) return false;
      if (f.notOwned && isOwnedByViewer(it)) return false;
      if (q) {
        const hay = ((it.name || '') + ' ' + (it.collection || '') + ' ' + (it.description || '')).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    S.filtered = sortList(list, f.sort);
    const sig = [f.platform, f.collection, f.sale ? 1 : 0, f.notOwned ? 1 : 0, q, f.sort, S.nonce].join('|');
    S.wallSig = sig;
    S.wallOrder = shuffle(S.filtered, mulberry32(hashStr(sig))).map((it) => it.uid);
    updateBarMeta();
    renderIndexState();
    if (S.openUid && !S.filtered.some((x) => x.uid === S.openUid)) closeOpen();
    if (!opts.noLayout) layout();
    updateArrows();
    if (!opts.skipSync) syncHash();
  }

  function updateBarMeta() {
    const f = S.filter;
    const bits = [S.filtered.length + ' works'];
    if (f.collection !== 'all') {
      const c = S.meta && S.meta.collections.find((x) => x.slug === f.collection);
      bits.push(c ? c.name : f.collection);
    }
    if (f.platform !== 'all') bits.push(f.platform === 'objkt' ? 'objkt.com' : 'transient.xyz');
    if (f.sale) bits.push('for sale');
    if (f.notOwned) bits.push('not owned');
    if (f.q) bits.push('“' + f.q + '”');
    barMeta.textContent = bits.join(' · ');
  }

  // ------------------------------------------------------------- index panel
  // Collections count only works that pass the current base filters
  // (platform / for-sale / search), so toggling “For sale only” updates the
  // list counts immediately while a collection's own filter is ignored.
  const IDX_PAGE = 60;

  function renderIndexState() {
    const f = S.filter;
    const m = S.meta || { collections: [], platforms: {} };
    const q = f.q.trim().toLowerCase();
    const matchBase = (it) => {
      if (f.platform !== 'all' && it.platform !== f.platform) return false;
      if (f.sale && !it.listing) return false;
      if (f.notOwned && isOwnedByViewer(it)) return false;
      if (q) {
        const hay = ((it.name || '') + ' ' + (it.collection || '') + ' ' + (it.description || '')).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    };
    const base = S.items.filter(matchBase);
    const counts = new Map();
    for (const it of base) counts.set(it.collection_slug, (counts.get(it.collection_slug) || 0) + 1);
    const pc = $('#panel-count');
    if (pc) pc.textContent = S.filtered.length + ' / ' + base.length + ' works';
    $$('#platform-chips .chip').forEach((b) => b.classList.toggle('on', b.dataset.platform === f.platform));
    const saleEl = $('#sale-only');
    if (saleEl) saleEl.checked = !!f.sale;
    const notOwnedEl = $('#not-owned');
    if (notOwnedEl) notOwnedEl.checked = !!f.notOwned;
    const sortEl = $('#sort');
    if (sortEl) sortEl.value = f.sort;
    const searchEl = $('#search');
    if (searchEl && document.activeElement !== searchEl) searchEl.value = f.q;

    // Thumbnails for the current filter set (respects collection too)
    const results = sortList(f.collection === 'all' ? base : base.filter((it) => it.collection_slug === f.collection), f.sort);
    const idxSig = [f.platform, f.collection, f.sale ? 1 : 0, f.notOwned ? 1 : 0, q, f.sort].join('|');
    if (S.idxSig !== idxSig) { S.idxSig = idxSig; S.idxLimit = IDX_PAGE; }
    const limit = Math.min(results.length, S.idxLimit || IDX_PAGE);
    const resEl = $('#idx-results');
    if (resEl) {
      resEl.innerHTML = results.slice(0, limit).map((it) => {
        const thumb = (it.image && (it.image.thumb || it.image.detail)) || '';
        return '<button class="idx-thumb" type="button" data-uid="' + esc(it.uid) + '" title="' + esc(it.name) + '" aria-label="' + esc(it.name) + '">' +
          (thumb ? '<img src="' + esc(thumb) + '" alt="' + esc(it.name) + '" loading="lazy" decoding="async">' : '') + '</button>';
      }).join('');
    }
    const rc = $('#idx-results-count');
    if (rc) rc.textContent = results.length + ' work' + (results.length === 1 ? '' : 's');
    const more = $('#idx-more');
    if (more) {
      const rest = results.length - limit;
      more.hidden = rest <= 0;
      if (rest > 0) more.textContent = 'Show ' + Math.min(IDX_PAGE, rest) + ' more (' + rest + ' left)';
    }

    const newWrap = $('#idx-new');
    if (newWrap) {
      const newItems = S.items.filter((it) => isNewItem(it) && matchBase(it) && (f.collection === 'all' || it.collection_slug === f.collection))
        .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
      newWrap.hidden = !newItems.length;
      if (newItems.length) {
        const nc = $('#new-count');
        if (nc) nc.textContent = newItems.length + (newItems.length === 1 ? ' new work' : ' new works');
        const ng = $('#new-grid');
        if (ng) ng.innerHTML = newItems.slice(0, 24).map((it) => {
          const thumb = (it.image && (it.image.thumb || it.image.detail)) || '';
          return '<button class="idx-thumb new-thumb" type="button" data-uid="' + esc(it.uid) + '" title="' + esc(it.name) + '" aria-label="' + esc(it.name) + '">' +
            (thumb ? '<img src="' + esc(thumb) + '" alt="' + esc(it.name) + '" loading="lazy" decoding="async">' : '') + '</button>';
        }).join('');
      }
    }

    const filtered = q || f.platform !== 'all' || f.sale || f.notOwned;
    const hint = $('#coll-hint');
    if (hint) hint.textContent = filtered ? 'applicable / total' : '';
    const fmtN = (n, total) => (filtered && total != null && n !== total)
      ? n + '<span class="tot">/' + total + '</span>'
      : String(n);
    const totalWorks = S.items.length;
    let html = '<button class="coll-item all ' + (f.collection === 'all' ? 'on' : '') + '" data-slug="all"><span>All works</span><span class="n">' +
      fmtN(base.length, totalWorks) + '</span></button>';
    for (const c of m.collections || []) {
      const n = counts.get(c.slug) || 0;
      html += '<button class="coll-item ' + (f.collection === c.slug ? 'on' : '') + (n === 0 ? ' zero' : '') + '" data-slug="' + esc(c.slug) + '"><span>' + esc(c.name) + '</span><span class="n">' +
        fmtN(n, c.count) + '</span></button>';
    }
    const grid = $('#coll-grid');
    if (grid) grid.innerHTML = html;

    // keep the solid collection blocks on the wall in sync with the filters
    for (const [slug, cc] of collCells) {
      const n = counts.get(slug) || 0;
      cc.count = n;
      const face = cc.el.firstChild;
      if (face) {
        face.querySelector('.coll-count').textContent = String(n);
        face.querySelector('.coll-name').textContent = cc.name;
      }
    }
    if (allCell) {
      allCell.count = base.length;
      const face = allCell.el.firstChild;
      if (face) {
        face.querySelector('.coll-count').textContent = String(base.length);
        face.querySelector('.coll-name').textContent = 'All works';
      }
    }
  }

  function openPanel() {
    if (!S.meta) return;
    if (hlVisible) hideHighlight(true);
    S.panelOpen = true;
    closeWalletMenu();
    renderIndexState();
    panelEl.classList.add('open');
    setTimeout(() => { const s = $('#search'); if (s) s.focus(); }, 80);
  }
  function closePanel() {
    if (!S.panelOpen) return;
    S.panelOpen = false;
    panelEl.classList.remove('open');
    if (document.activeElement && panelEl.contains(document.activeElement)) document.activeElement.blur();
  }

  // ------------------------------------------------------------------- about
  function renderAbout() {
    const a = S.about || { title: 'About', name: 'Janis', tagline: '', paragraphs: [], links: [], footer: '' };
    const links = (a.links || []).map((l) => '<a href="' + esc(l.url) + '" target="_blank" rel="noopener">' + esc(l.label) + ' ↗</a>').join('');
    const paras = (a.paragraphs || []).map((p) => '<p>' + esc(p) + '</p>').join('');
    aboutEl.innerHTML =
      '<button class="ab-close" id="ab-close" aria-label="Close About">×</button>' +
      '<div class="ab-inner">' +
        '<div class="ab-kicker">' + esc(a.title || 'About') + (a.handle ? ' · @' + esc(a.handle) : '') + '</div>' +
        '<h1 class="ab-name">' + esc(a.name || 'Janis') + '</h1>' +
        (a.tagline ? '<p class="ab-tagline">' + esc(a.tagline) + '</p>' : '') +
        '<div class="ab-text">' + paras + '</div>' +
        (a.contact ? '<div class="ab-contact">' + esc(a.contact) + '</div>' : '') +
        '<div class="ab-links">' + links + '</div>' +
        '<div class="ab-footer"><span>' + esc(a.footer || '') + '</span>' +
          (a.editable ? '<a href="/admin">Edit content</a>' : '') +
        '</div>' +
      '</div>';
    const abClose = $('#ab-close', aboutEl);
    if (abClose) abClose.addEventListener('click', (e) => { e.stopPropagation(); closeOpen(); });
  }

  function openAbout() {
    closePanel(); closeWalletMenu();
    S.aboutOpen = true; S.openUid = null;
    stopAllVideos();
    detailEl.classList.remove('show');
    renderAbout();
    aboutEl.classList.add('show');
    root.classList.add('has-open');
    setMetaTags({ title: 'About — Janis (janisour33)', desc: INITIAL_DESC, image: location.origin + '/og.jpg', url: location.origin + '/' });
    if (isMobile()) document.body.classList.add('modal-open');
    for (const c of cells) c.el.classList.remove('is-open');
    layout();
    updateArrows();
    syncHash();
    aboutEl.scrollTop = 0;
  }

  // ------------------------------------------------------------------ detail
  function canHideWorks() {
    const c = S.adminConfig || {};
    if (c.backend === 'local') return c.writable !== false;
    return c.backend === 'storyblok' && !!c.editing && !!c.authed;
  }

  function detailLoaderHtml() {
    return '<div class="dm-load" aria-hidden="true">' +
      '<svg class="dm-svg" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" focusable="false">' +
        '<rect class="dm-bg" x="0" y="0" width="100" height="100"/>' +
        '<g class="dm-px-cluster">' +
          '<rect class="dm-px" x="21" y="19" width="17" height="17"/>' +
          '<rect class="dm-px" x="41" y="14" width="12" height="12"/>' +
          '<rect class="dm-px" x="56" y="22" width="18" height="15"/>' +
          '<rect class="dm-px" x="31" y="39" width="20" height="13"/>' +
          '<rect class="dm-px" x="54" y="40" width="10" height="10"/>' +
          '<rect class="dm-px" x="15" y="42" width="11" height="14"/>' +
          '<rect class="dm-px" x="70" y="43" width="9" height="13"/>' +
          '<rect class="dm-px" x="39" y="57" width="14" height="14"/>' +
          '<rect class="dm-px" x="57" y="60" width="11" height="9"/>' +
          '<rect class="dm-px" x="25" y="61" width="9" height="9"/>' +
          '<rect class="dm-px" x="48" y="75" width="12" height="8"/>' +
        '</g>' +
      '</svg>' +
    '</div>';
  }

  const TZKT_BALANCES_API = 'https://api.tzkt.io/v1/tokens/balances';
  const TEZOS_BURN_ADDRESS = 'tz1burnburnburnburnburnburnburjAYjjX';

  function applyLiveHolders(item, holders) {
    if (!item || !Array.isArray(holders) || !holders.length) return;
    const opt = S.optimisticOwners && S.optimisticOwners[item.uid];
    let merged = holders.slice();
    if (opt && opt.address) {
      if (merged.some((h) => h && h.address === opt.address)) {
        delete S.optimisticOwners[item.uid];
      } else {
        merged.push({ address: opt.address, quantity: Math.max(1, Number(opt.quantity) || 1) });
      }
    }
    item.holders = merged;
    item.owners = merged.length;
    if (S.openUid === item.uid) {
      const ownersEl = $('#d-owners', detailEl);
      if (ownersEl) ownersEl.textContent = String(item.owners);
      updateOwnedBadge(item);
    }
  }

  function fetchLiveHolders(item, opts) {
    if (!item || item.platform !== 'objkt' || !item.contract || !item.token_id) return;
    const uid = item.uid;
    const cached = S.liveHolders && S.liveHolders[uid];
    if (!(opts && opts.force) && cached && (Date.now() - cached.ts) < 5000) {
      applyLiveHolders(item, cached.holders.map((h) => ({ address: h.address, quantity: h.quantity })));
      return;
    }
    const reqId = (fetchLiveHolders._seq = (fetchLiveHolders._seq || 0) + 1);
    S.liveReq[uid] = reqId;
    const url = TZKT_BALANCES_API +
      '?token.contract=' + encodeURIComponent(item.contract) +
      '&token.tokenId=' + encodeURIComponent(item.token_id) +
      '&balance.gt=0&select=account.address,balance';
    let ctrl = null, timer = null;
    try { if (typeof AbortController !== 'undefined') { ctrl = new AbortController(); timer = setTimeout(() => ctrl.abort(), 7000); } } catch (e) { ctrl = null; }
    fetch(url, ctrl ? { signal: ctrl.signal, headers: { Accept: 'application/json' } } : { headers: { Accept: 'application/json' } })
      .then((r) => (r && r.ok ? r.json() : null))
      .then((rows) => {
        if (timer) clearTimeout(timer);
        if (!Array.isArray(rows) || !rows.length) return;
        if (S.liveReq[uid] !== reqId) return;
        const seen = {};
        const holders = [];
        for (const row of rows) {
          if (!row || typeof row !== 'object') continue;
          const addr = row['account.address'] || (row.account && row.account.address) || row.address || '';
          if (!addr || addr === TEZOS_BURN_ADDRESS) continue;
          const qty = Number(row.balance != null ? row.balance : row.quantity);
          if (!(qty > 0) || seen[addr]) continue;
          seen[addr] = 1;
          holders.push({ address: addr, quantity: qty });
        }
        if (!holders.length) return;
        S.liveHolders[uid] = { ts: Date.now(), holders: holders.map((h) => ({ address: h.address, quantity: h.quantity })) };
        applyLiveHolders(item, holders);
      })
      .catch(() => { if (timer) clearTimeout(timer); });
  }

  function hasWalletConnected() {
    const w = S.wallet || {};
    return !!(String((w.tez && w.tez.address) || '').trim() || String((w.evm && w.evm.address) || '').trim());
  }

  function ownedKeyFor(it) {
    if (!it) return '';
    if (it.platform === 'objkt' && it.contract && it.token_id != null) {
      return 'tez:' + it.contract + ':' + String(it.token_id);
    }
    if (it.platform === 'transient') return 'evm:' + it.uid;
    return '';
  }

  function isOwnedByViewer(it) {
    if (!it || !hasWalletConnected()) return false;
    const key = ownedKeyFor(it);
    if (S.ownedReady && S.ownedKeys) return !!key && S.ownedKeys.has(key);
    // While live ownership is loading, fall back to the catalogue snapshot.
    const w = S.wallet || {};
    const tez = String((w.tez && w.tez.address) || '').trim();
    const evm = String((w.evm && w.evm.address) || '').trim().toLowerCase();
    const hs = Array.isArray(it.holders) ? it.holders : [];
    return hs.some((h) => {
      const a = String((h && h.address) || '');
      return (!!tez && a === tez) || (!!evm && a.toLowerCase() === evm);
    });
  }

  function fetchOwnedHoldings(opts) {
    const w = S.wallet || {};
    const tez = String((w.tez && w.tez.address) || '').trim();
    const evm = String((w.evm && w.evm.address) || '').trim().toLowerCase();
    if (!tez && !evm) return;
    const sig = tez + '|' + evm;
    if (S.ownedSig !== sig) {
      S.ownedSig = sig;
      S.ownedKeys = new Set();
      S.ownedReady = false;
      S.ownedAt = 0;
    }
    if (!(opts && opts.force) && S.ownedReady && (Date.now() - S.ownedAt) < 15000) return;
    const reqId = ++S.ownedReq;
    const set = new Set();
    const finish = () => {
      if (S.ownedReq !== reqId || S.ownedSig !== sig) return;
      if (evm) {
        for (const it of S.items) {
          if (it.platform !== 'transient') continue;
          if ((it.holders || []).some((h) => String((h && h.address) || '').toLowerCase() === evm)) {
            set.add('evm:' + it.uid);
          }
        }
      }
      S.ownedKeys = set;
      S.ownedReady = true;
      S.ownedAt = Date.now();
      updateRoomLink();
      if (S.filter && S.filter.notOwned) applyFilter();
    };
    const contracts = Array.from(new Set(
      S.items.filter((it) => it.platform === 'objkt' && it.contract && it.token_id != null).map((it) => it.contract)
    ));
    if (tez && contracts.length) {
      const url = 'https://api.tzkt.io/v1/tokens/balances?account=' + encodeURIComponent(tez) +
        '&balance.gt=0&token.contract.in=' + contracts.map(encodeURIComponent).join(',') +
        '&select=token.contract.address,token.tokenId,balance';
      fetch(url, { headers: { Accept: 'application/json' } })
        .then((r) => { if (!r || !r.ok) throw new Error('tzkt'); return r.json(); })
        .then((rows) => {
          if (!Array.isArray(rows)) return;
          for (const row of rows) {
            if (!row) continue;
            const addr = row['token.contract.address'] || (row.token && row.token.contract && row.token.contract.address) || '';
            const tid = row['token.tokenId'] != null ? row['token.tokenId'] : (row.token && row.token.tokenId);
            const bal = Number(row.balance != null ? row.balance : row.quantity);
            if (addr && tid != null && bal > 0) set.add('tez:' + addr + ':' + String(tid));
          }
        })
        .catch(() => {
          // TzKT unreachable: fall back to holders from the catalogue snapshot.
          for (const it of S.items) {
            if (it.platform !== 'objkt' || !it.holders) continue;
            if (it.holders.some((h) => h && h.address === tez)) {
              const k = ownedKeyFor(it);
              if (k) set.add(k);
            }
          }
        })
        .then(finish);
    } else {
      if (tez) {
        for (const it of S.items) {
          if (it.platform !== 'objkt' || !it.holders) continue;
          if (it.holders.some((h) => h && h.address === tez)) {
            const k = ownedKeyFor(it);
            if (k) set.add(k);
          }
        }
      }
      finish();
    }
  }

  function onWalletOwnershipChanged() {
    const w = S.wallet || {};
    const tez = String((w.tez && w.tez.address) || '').trim();
    const evm = String((w.evm && w.evm.address) || '').trim().toLowerCase();
    const sig = tez + '|' + evm;
    if (!sig) {
      if (S.ownedSig) {
        S.ownedSig = '';
        S.ownedKeys = new Set();
        S.ownedReady = false;
        S.ownedAt = 0;
        if (S.filter && S.filter.notOwned) {
          S.filter.notOwned = false;
          const cb = $('#not-owned');
          if (cb) cb.checked = false;
          applyFilter();
        }
      }
      return;
    }
    if (S.ownedSig !== sig) {
      S.ownedSig = sig;
      S.ownedKeys = new Set();
      S.ownedReady = false;
      S.ownedAt = 0;
    }
    if (S.filter && S.filter.notOwned) fetchOwnedHoldings({ force: true });
  }

  function renderDetail(item) {
    const img = item.image || {};
    const Ls = item.listing;
    const isObj = item.platform === 'objkt';
    const platformName = isObj ? 'objkt.com' : 'transient.xyz';
    const byline = esc(item.artist || 'Janis') + (item.collaborators && item.collaborators.length ? ' with ' + esc(item.collaborators.join(', ')) : '');
    let action = '';
    if (Ls && isObj && Ls.currency === 'XTZ') {
      action =
        '<div class="d-price-row"><div class="d-price">' + esc(fmtPrice(Ls)) + '</div>' +
        '<div class="d-price-note">' + (Ls.amount_left > 1 ? esc(Ls.amount_left) + ' editions available' : '1 edition') + ' · objkt order book</div></div>' +
        '<button class="d-btn" id="btn-buy">Buy now</button>' +
        '<div class="d-status" id="buy-status"></div>';
    } else if (Ls && !isObj) {
      const kind = Ls.type === 'RESERVE_AUCTION' ? 'Live auction · reserve ' + fmtPrice(Ls) : 'Listed · ' + fmtPrice(Ls);
      action =
        '<div class="d-price-row"><div class="d-price">' + esc(fmtPrice(Ls)) + '</div>' +
        '<div class="d-price-note">' + esc(kind) + ' · transient.xyz</div></div>' +
        '<button class="d-btn" id="btn-transient">Bid on transient.xyz ↗</button>' +
        '<div class="d-status">Ethereum checkout on transient.xyz opens on their site — in-wallet order book here is next.</div>';
    } else if (Ls) {
      action =
        '<div class="d-price-row"><div class="d-price">' + esc(fmtPrice(Ls)) + '</div><div class="d-price-note">Listed on objkt</div></div>' +
        '<a class="d-btn" href="' + esc(Ls.url || item.url) + '" target="_blank" rel="noopener">Buy on objkt ↗</a>';
    } else {
      action =
        '<div class="d-price-note">' + (isObj ? 'Not listed — make an offer on objkt.com' : 'Not currently listed on transient.xyz') + '</div>' +
        '<a class="d-btn ghost" href="' + esc(item.url) + '" target="_blank" rel="noopener">View on ' + platformName + ' ↗</a>';
    }
    const mediaLink = (item.media_type && item.media_type !== 'image')
      ? '<a class="d-link" target="_blank" rel="noopener" href="' + esc(gatewayUrl(item.artifact_uri)) + '">Original media · ' + esc((item.mime || '').replace('application/', '').toUpperCase()) + ' ↗</a>'
      : '';
    const hasVideo = !!(item.video && item.video.src);
    const imgW = Number(img.width) || 0;
    const imgH = Number(img.height) || 0;
    const mediaStyle = (imgW > 0 && imgH > 0)
      ? ' style="aspect-ratio: ' + imgW + ' / ' + imgH + '; max-height: 62vh;"'
      : '';
    const mediaHtml = hasVideo
      ? '<div class="detail-media"' + mediaStyle + '><video id="detail-video" controls muted loop playsinline preload="metadata" poster="' + esc(img.detail || '') + '" src="' + esc(item.video.src) + '"></video></div>'
      : '<div class="detail-media loading"' + mediaStyle + '>' + detailLoaderHtml() + '<img class="dm-img" src="' + esc(img.detail || '') + '" alt="' + esc(item.name) + '"></div>';
    const mediaLinks = (hasVideo || mediaLink)
      ? '<div class="d-medialinks">' +
          (hasVideo && !isMobile() ? '<button class="d-link" id="btn-sound">Sound on</button>' : '') +
          mediaLink +
        '</div>'
      : '';
    const openIdx = S.filtered.findIndex((x) => x.uid === item.uid);
    detailEl.innerHTML =
      '<button class="d-close" id="d-close" aria-label="Close">×</button>' +
      mediaHtml +
      '<div class="detail-body">' +
        '<div class="d-kicker"><button class="d-coll" id="d-coll" type="button" title="Show the ' + esc(item.collection) + ' collection">' + esc(item.collection) + '</button> · ' + platformName + (hasVideo ? ' · motion' : '') + '</div>' +
        '<h2 class="d-title">' + esc(item.name) + '</h2>' +
        '<div class="d-byline">' + byline + '</div>' +
        '<div class="d-owned" id="d-owned"></div>' +
        (item.description ? '<p class="d-desc">' + esc(item.description) + '</p>' : '') +
        mediaLinks +
        '<div class="d-stats">' +
          '<div class="stat"><span>Created</span><b>' + esc(fmtDate(item.created_at)) + '</b></div>' +
          '<div class="stat"><span>Editions</span><b>' + esc(item.supply) + '</b></div>' +
          '<div class="stat"><span>Owners</span><b id="d-owners">' + esc(item.owners) + '</b></div>' +
          '<div class="stat"><span>Token</span><b title="' + esc(item.contract) + '">#' + esc(item.token_id) + '</b></div>' +
        '</div>' +
        '<div class="d-action">' + action + '</div>' +
        '<div class="d-print">' +
          '<button class="d-btn ghost" id="btn-print">Order a fine-art print</button>' +
          '<div class="d-note">Archival giclée · ships worldwide · from our print partner</div>' +
        '</div>' +
        '<div class="d-foot">' +
          '<a class="d-link" href="' + esc(item.url) + '" target="_blank" rel="noopener">View on ' + platformName + ' ↗</a>' +
          '<button class="d-link" id="btn-copy">Copy link</button>' +
          (canHideWorks() ? '<button class="d-link d-hide" id="btn-hide-work" type="button">Hide from site</button>' : '') +
        '</div>' +
      '</div>' +
      (openIdx >= 0 && S.filtered.length > 1
        ? '<div class="d-mnav">' +
            '<button class="d-mbtn" id="d-prev" type="button" aria-label="Previous work">←</button>' +
            '<span class="d-mpos">' + (openIdx + 1) + ' / ' + S.filtered.length + '</span>' +
            '<button class="d-mbtn" id="d-next" type="button" aria-label="Next work">→</button>' +
          '</div>'
        : '');

    const q = (sel) => $(sel, detailEl);
    const dmImg = q('.detail-media img');
    if (dmImg) {
      const media = dmImg.closest('.detail-media');
      const reveal = () => {
        if (!media) return;
        media.classList.add('loaded');
        media.classList.remove('loading');
      };
      if (dmImg.complete && dmImg.naturalWidth > 0) reveal();
      else {
        dmImg.addEventListener('load', reveal, { once: true });
        dmImg.addEventListener('error', reveal, { once: true });
      }
    }
    if (q('#d-close')) q('#d-close').onclick = (e) => { e.stopPropagation(); closeOpen(); };
    if (q('#d-prev')) q('#d-prev').onclick = (e) => { e.stopPropagation(); step(-1); };
    if (q('#d-next')) q('#d-next').onclick = (e) => { e.stopPropagation(); step(1); };
    if (q('#btn-hide-work')) {
      let hideArmed = false, hideTimer = null;
      const hb = q('#btn-hide-work');
      hb.onclick = async (e) => {
        e.stopPropagation();
        if (!hideArmed) {
          hideArmed = true; hb.textContent = 'Confirm hide?'; hb.classList.add('armed');
          hideTimer = setTimeout(() => {
            hideArmed = false; hb.textContent = 'Hide from site'; hb.classList.remove('armed');
          }, 4000);
          return;
        }
        clearTimeout(hideTimer);
        hideArmed = false; hb.disabled = true; hb.textContent = 'Hiding…';
        try {
          const r = await fetch('/api/organization', {
            method: 'POST', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'hide_work', uid: item.uid }),
          });
          const j = await r.json().catch(() => ({}));
          if (!r.ok || j.ok === false) throw new Error(j.error || ('HTTP ' + r.status));
          toast('Hidden from the site');
          const params = new URLSearchParams(location.search);
          params.delete('work');
          const qs = params.toString();
          setTimeout(() => { location.href = location.pathname + (qs ? '?' + qs : ''); }, 500);
        } catch (err) {
          hb.disabled = false; hb.textContent = 'Hide from site'; hb.classList.remove('armed');
          toast(((err && err.message) || 'Could not hide this work').slice(0, 140));
        }
      };
    }
    if (q('#d-coll')) q('#d-coll').onclick = (e) => {
      e.stopPropagation();
      if (!item.collection_slug) return;
      closeOpen();
      S.filter.collection = item.collection_slug;
      applyFilter();
    };
    if (q('#btn-copy')) q('#btn-copy').onclick = (e) => { e.stopPropagation(); copyWorkLink(item); };
    if (q('#btn-print')) q('#btn-print').onclick = (e) => { e.stopPropagation(); openPrint(item); };
    if (q('#btn-buy')) q('#btn-buy').onclick = (e) => { e.stopPropagation(); onBuyClick(item); };
    if (q('#btn-transient')) q('#btn-transient').onclick = (e) => { e.stopPropagation(); window.open(item.listing.url, '_blank', 'noopener'); };
    if (q('#btn-sound')) q('#btn-sound').onclick = (e) => {
      e.stopPropagation();
      const cell = cellByUid.get(S.openUid);
      const v = cell && cell.video;
      if (!v) return;
      v.muted = !v.muted;
      if (!v.muted && v.paused) { try { const p = v.play(); if (p && p.catch) p.catch(() => {}); } catch (err) { /* ignore */ } }
      q('#btn-sound').textContent = v.muted ? 'Sound on' : 'Sound off';
    };
    updateBuyButton(item);
    fetchLiveHolders(item);
  }

  function setBuyStatus(html, kind) {
    const el = $('#buy-status', detailEl);
    if (!el) return;
    el.className = 'd-status' + (kind ? ' ' + kind : '');
    el.innerHTML = html;
  }

  function flashPurchase() {
    let el = document.getElementById('buy-flash');
    if (!el) {
      el = document.createElement('div');
      el.id = 'buy-flash';
      el.className = 'buy-flash';
      el.setAttribute('aria-hidden', 'true');
      document.body.appendChild(el);
    }
    el.classList.remove('on');
    void el.offsetWidth;
    el.classList.add('on');
    setTimeout(() => el.classList.remove('on'), 950);
  }

  function ownedLabel(item) {
    if (!item || !Array.isArray(item.holders) || !item.holders.length) return '';
    const w = S.wallet || {};
    const tez = String((w.tez && w.tez.address) || '').trim();
    const evm = String((w.evm && w.evm.address) || '').trim().toLowerCase();
    if (!tez && !evm) return '';
    let matched = null;
    for (const h of item.holders) {
      const addr = String((h && h.address) || '');
      if (!addr) continue;
      if ((tez && addr === tez) || (evm && addr.toLowerCase() === evm)) { matched = h; break; }
    }
    if (!matched) return '';
    const owners = Math.max(1, Number(item.owners) || item.holders.length || 1);
    return owners <= 1 ? 'Owned' : 'You are 1 of ' + owners + ' owners';
  }

  function updateOwnedBadge(item) {
    if (!item || S.openUid !== item.uid) return;
    const el = $('#d-owned', detailEl);
    if (!el) return;
    const label = ownedLabel(item);
    el.textContent = label;
    el.classList.toggle('on', !!label);
  }

  function markOptimisticOwner(item) {
    const st = (window.JanisWallet && typeof window.JanisWallet.getState === 'function') ? window.JanisWallet.getState() : (S.wallet || {});
    const addr = String((st && st.tez && st.tez.address) || '').trim();
    if (!item || !addr) return;
    if (!Array.isArray(item.holders)) item.holders = [];
    const existing = item.holders.find((h) => h && h.address === addr);
    if (existing) existing.quantity = (Number(existing.quantity) || 0) + 1;
    else item.holders.push({ address: addr, quantity: 1 });
    item.owners = Math.max(Number(item.owners) || 0, item.holders.length);
    const rec = item.holders.find((h) => h && h.address === addr);
    S.optimisticOwners[item.uid] = { address: addr, quantity: Math.max(1, Number(rec && rec.quantity) || 1) };
  }

  function updateBuyButton(item) {
    if (!item || S.openUid !== item.uid) return;
    updateOwnedBadge(item);
    const btn = $('#btn-buy', detailEl);
    if (!btn) return;
    if (S.buyPending && S.buyPending[item.uid]) {
      btn.disabled = true;
      btn.classList.remove('armed');
      btn.classList.add('busy');
      btn.setAttribute('aria-busy', 'true');
      if (!btn.querySelector('.buy-progress')) {
        btn.innerHTML = '<span class="buy-spin" aria-hidden="true"></span><span>Confirming…</span><span class="buy-progress" aria-hidden="true"></span>';
      }
      return;
    }
    if (btn.classList.contains('busy')) {
      btn.classList.remove('busy');
      btn.removeAttribute('aria-busy');
    }
    const armed = !!S.buyArmed[item.uid];
    if (!S.wallet.tez) {
      btn.textContent = armed ? 'Connecting wallet…' : 'Connect Tezos wallet & buy';
      btn.classList.remove('armed');
      btn.disabled = false;
    } else if (!armed) {
      btn.textContent = 'Buy now · ' + fmtPrice(item.listing);
      btn.classList.remove('armed');
      btn.disabled = false;
    } else {
      btn.textContent = 'Confirm purchase · ' + fmtPrice(item.listing);
      btn.classList.add('armed');
      btn.disabled = false;
    }
  }

  function updateBuyButtonNow() {
    if (S.openUid) {
      const it = S.byUid.get(S.openUid);
      if (it) { updateBuyButton(it); fetchLiveHolders(it); }
    }
  }

  function stopAllVideos() {
    for (const c of cells) {
      if (!c.video) continue;
      const v = c.video;
      try { v.pause(); } catch (e) { /* ignore */ }
      if (v.getAttribute('src')) { v.removeAttribute('src'); v.load(); }
      v.muted = true;
    }
    const dv = detailEl.querySelector('#detail-video');
    if (dv) { try { dv.pause(); } catch (e) { /* ignore */ } }
  }

  function startMediaForOpen() {
    stopAllVideos();
    if (!S.openUid) return;
    if (isMobile()) {
      const dv = detailEl.querySelector('#detail-video');
      if (dv) {
        dv.muted = true;
        try { const p = dv.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ignore */ }
      }
      return;
    }
    const open = cellByUid.get(S.openUid);
    if (open && open.video) {
      const v = open.video;
      if (!v.getAttribute('src')) v.src = v.dataset.src;
      v.muted = true;
      try { const p = v.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ignore */ }
    }
  }

  function selectWork(uid) {
    const item = S.byUid.get(uid);
    if (!item) return;
    S.aboutOpen = false;
    S.openUid = uid;
    aboutEl.classList.remove('show');
    renderDetail(item);
    updateWorkMeta(item);
    root.classList.add('has-open');
    for (const c of cells) c.el.classList.toggle('is-open', c.uid === uid);
    layout();
    detailEl.classList.add('show');
    detailEl.scrollTop = 0;
    startMediaForOpen();
    updateArrows();
    syncHash();
    if (isMobile()) { window.scrollTo(0, 0); document.body.classList.add('modal-open'); }
  }

  function openWork(uid) {
    if (!S.byUid.has(uid)) return;
    closePanel(); closeWalletMenu();
    selectWork(uid);
  }

  function closeOpen() {
    if (!S.openUid && !S.aboutOpen) return;
    S.openUid = null; S.aboutOpen = false;
    stopAllVideos();
    detailEl.classList.remove('show');
    aboutEl.classList.remove('show');
    root.classList.remove('has-open');
    document.body.classList.remove('modal-open');
    resetMeta();
    for (const c of cells) c.el.classList.remove('is-open');
    layout();
    updateArrows();
    syncHash();
  }

  function updateArrows() {
    const show = !!S.openUid && S.filtered.length > 1 && !isMobile();
    prevBtn.classList.toggle('show', show);
    nextBtn.classList.toggle('show', show);
  }

  function step(dir) {
    if (!S.openUid) return;
    const idx = S.filtered.findIndex((x) => x.uid === S.openUid);
    if (idx < 0) return;
    const nxt = S.filtered[(idx + dir + S.filtered.length) % S.filtered.length];
    if (nxt && nxt.uid !== S.openUid) selectWork(nxt.uid);
  }

  function copyWorkLink(item) {
    const url = location.origin + location.pathname + '?work=' + encodeURIComponent(item.uid);
    const fallback = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        toast('Link copied');
      } catch (e) {
        toast('Copy failed — ' + url);
      }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => toast('Link copied')).catch(fallback);
    } else {
      fallback();
    }
  }

  // Keep document <title> and share meta in sync with the open view (crawlers
  // get server-rendered per-work meta from /api/page; this covers browser tabs
  // and share sheets that read the live DOM).
  const INITIAL_TITLE = 'Janis — photographs';
  const INITIAL_DESC = 'The complete photographic collection of Janis (janisour33) across objkt.com and transient.xyz — 431 works in one wall.';
  function setMetaTags(t) {
    document.title = t.title || INITIAL_TITLE;
    const put = (sel, attr, val) => { const el = document.querySelector(sel); if (el && val != null) el.setAttribute(attr, val); };
    put('meta[name="description"]', 'content', t.desc);
    put('meta[property="og:title"]', 'content', t.title);
    put('meta[property="og:description"]', 'content', t.desc);
    put('meta[property="og:image"]', 'content', t.image);
    put('meta[property="og:url"]', 'content', t.url);
    put('meta[name="twitter:title"]', 'content', t.title);
    put('meta[name="twitter:description"]', 'content', t.desc);
    put('meta[name="twitter:image"]', 'content', t.image);
    put('link[rel="canonical"]', 'href', t.url);
  }
  function resetMeta() {
    setMetaTags({ title: INITIAL_TITLE, desc: INITIAL_DESC, image: location.origin + '/og.jpg', url: location.origin + '/' });
  }
  function updateWorkMeta(item) {
    const base = location.origin;
    const platformName = item.platform === 'objkt' ? 'objkt.com' : 'transient.xyz';
    let desc = String(item.description || '').replace(/\s+/g, ' ').trim();
    if (!desc) desc = item.name + ' — ' + (item.collection || 'Works') + ' · ' + platformName + ' · Janis (janisour33)';
    if (desc.length > 200) desc = desc.slice(0, 199).replace(/\s+\S*$/, '') + '…';
    setMetaTags({
      title: item.name + ' — Janis (janisour33)',
      desc,
      image: base + '/data/og/' + encodeURIComponent(item.uid) + '.jpg',
      url: base + '/?work=' + encodeURIComponent(item.uid),
    });
  }

  function syncHash() {
    if (!S.meta) return;
    const p = new URLSearchParams(location.search);
    if (S.openUid) p.set('work', S.openUid); else p.delete('work');
    if (S.hlOpen) p.set('highlight', S.hlOpen); else p.delete('highlight');
    for (const [k, v] of [['c', S.filter.collection], ['platform', S.filter.platform], ['q', S.filter.q], ['sort', S.filter.sort]]) {
      if (v && v !== 'all' && v !== 'newest') p.set(k, v); else p.delete(k);
    }
    if (S.filter.sale) p.set('sale', '1'); else p.delete('sale');
    if (S.filter.notOwned) p.set('notowned', '1'); else p.delete('notowned');
    const qs = p.toString();
    try { history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '')); } catch (e) { /* ignore */ }
  }

  // ------------------------------------------------------------------ wallet
  function loadWalletScript() {
    if (window.JanisWallet) return Promise.resolve();
    if (S.walletScript) return S.walletScript;
    S.walletScript = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/vendor/janis-wallet.js?v=8';
      s.async = true;
      s.onload = () => {
        if (!window.JanisWallet) { reject(new Error('Wallet bundle missing')); return; }
        try {
          window.JanisWallet.onChange((st) => {
            S.wallet = st;
            updateWalletUI();
            updateBuyButtonNow();
          });
        } catch (e) { /* ignore */ }
        resolve();
      };
      s.onerror = () => reject(new Error('Could not load wallet bundle'));
      document.head.appendChild(s);
    });
    return S.walletScript;
  }

  // If Beacon already holds a connected account from a previous visit, quietly
  // load the wallet bundle and restore it so the site picks the session up
  // without the visitor clicking Connect again (important after mobile wallet
  // deep links that reload the tab).
  function maybeRestoreWallet() {
    try {
      const persisted = localStorage.getItem('beacon:active-account');
      if (!persisted || persisted === 'undefined' || persisted === 'null') return;
      loadWalletScript().then(() => window.JanisWallet.restore()).then((st) => {
        S.wallet = st || { tez: null, evm: null };
        updateWalletUI();
        updateAdminButton();
        updateBuyButtonNow();
      }).catch(() => {});
    } catch (e) { /* storage unavailable — ignore */ }
  }

  // Show an Admin shortcut when the connected wallet is on the editor allowlist
  // (Janis's Tezos address, plus any addresses added in data/admins.json or
  // ADMIN_TEZ / ADMIN_EVM). Purely a UI gate — the admin API enforces its own auth.
  function updateAdminButton() {
    const btn = $('#btn-admin');
    if (!btn) return;
    const cfg = S.adminConfig || {};
    const tezAddr = String((S.wallet && S.wallet.tez && S.wallet.tez.address) || '').trim();
    const evmAddr = String((S.wallet && S.wallet.evm && S.wallet.evm.address) || '').trim().toLowerCase();
    const tezList = (cfg.tezos || cfg.tez || []).map((a) => String(a).trim());
    const evmList = (cfg.ethereum || cfg.evm || []).map((a) => String(a).trim().toLowerCase());
    const allowed = (!!tezAddr && tezList.includes(tezAddr)) || (!!evmAddr && evmList.includes(evmAddr));
    btn.hidden = !allowed;
    btn.title = allowed ? 'Open the content manager' : '';
  }

  // The Room link only appears for connected wallets that hold at least one
  // Janis work (or an admin wallet, who can edit the Room's wall slots).
  function updateRoomLink() {
    const w = S.wallet || {};
    const tez = String((w.tez && w.tez.address) || '').trim();
    const evm = String((w.evm && w.evm.address) || '').trim().toLowerCase();
    const connected = !!(tez || evm);
    const owns = !!(connected && S.ownedReady && S.ownedKeys && S.ownedKeys.size > 0);
    const cfg = S.adminConfig || {};
    const tezList = (cfg.tezos || cfg.tez || []).map((a) => String(a).trim());
    const evmList = (cfg.ethereum || cfg.evm || []).map((a) => String(a).trim().toLowerCase());
    const isAdmin = !!((tez && tezList.includes(tez)) || (evm && evmList.includes(evm)));
    const show = !!(owns || isAdmin);
    const changed = S.roomEligible !== show;
    S.roomEligible = show;
    if (roomCell) roomCell.enabled = show;
    if (changed && roomCell && S.items && S.items.length && L.W) {
      try { layout(); } catch (e) { /* ignore */ }
    }
  }

  // Admin link: if the connected wallet is an admin and we do not have a
  // session yet, sign the one-time login message right here so /admin opens
  // already unlocked (no second connect/sign-in step on the admin page).
  async function onAdminClick(e) {
    const cfg = S.adminConfig || {};
    if (cfg.backend !== 'storyblok' || !cfg.editing || cfg.authed) return;
    const tez = S.wallet && S.wallet.tez && S.wallet.tez.address;
    if (!tez || !(cfg.tezos || []).includes(tez)) return;
    if (!window.JanisWallet || typeof window.JanisWallet.signAdminPayload !== 'function') return;
    e.preventDefault();
    const btn = $('#btn-admin');
    const prev = btn.textContent;
    btn.textContent = 'Signing…';
    btn.style.pointerEvents = 'none';
    try {
      const ch = await fetchJSON('/api/admin/nonce', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: tez }),
      });
      const signed = await window.JanisWallet.signAdminPayload(ch.payload);
      await fetchJSON('/api/admin/session', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: tez, challenge: ch.challenge, signature: signed.signature, publicKey: signed.publicKey || null }),
      });
      location.href = '/admin';
    } catch (err) {
      btn.textContent = prev;
      btn.style.pointerEvents = '';
      location.href = '/admin';
    }
  }

  function updateWalletUI() {
    const btn = $('#btn-wallet');
    if (!btn) return;
    const tez = S.wallet && S.wallet.tez, evm = S.wallet && S.wallet.evm;
    if (tez) { btn.textContent = 'Tezos ' + shortAddr(tez.address); btn.classList.add('connected'); }
    else if (evm) { btn.textContent = 'Eth ' + shortAddr(evm.address); btn.classList.add('connected'); }
    else { btn.textContent = 'Connect'; btn.classList.remove('connected'); }
    if (walletMenu && !walletMenu.hidden) renderWalletMenu();
    updateAdminButton();
    onWalletOwnershipChanged();
    updateRoomLink();
    if (S.wallet && ((S.wallet.tez && S.wallet.tez.address) || (S.wallet.evm && S.wallet.evm.address)) && S.items && S.items.length) fetchOwnedHoldings();
  }

  function closeWalletMenu() { if (walletMenu) walletMenu.hidden = true; }

  function renderWalletMenu() {
    const tez = S.wallet && S.wallet.tez, evm = S.wallet && S.wallet.evm;
    let html = '<div class="wm-title">Wallet</div>';
    if (tez) {
      html += '<div class="wm-acct"><div>Tezos' +
        (tez.balanceMutez != null ? ' · <span class="bal">' + trimNum(tez.balanceMutez / 1e6) + ' XTZ</span>' : '') +
        '</div><code>' + esc(tez.address) + '</code><br><button class="wm-disconnect" data-act="tez-off">Disconnect Tezos</button></div>';
    } else {
      html += '<button class="wm-btn" data-act="tez-on">Connect Tezos wallet<small>Beacon · Temple, Kukai, Umami, Plenty · buys from the objkt order book</small></button>';
    }
    if (evm) {
      html += '<div class="wm-acct"><div>Ethereum · chain ' + esc(evm.chainId) + '</div><code>' + esc(evm.address) + '</code><br><button class="wm-disconnect" data-act="evm-off">Disconnect Ethereum</button></div>';
    } else {
      html += '<button class="wm-btn" data-act="evm-on">Connect Ethereum wallet<small>MetaMask &amp; injected wallets · for transient.xyz (checkout integration next)</small></button>';
    }
    walletMenu.innerHTML = html;
    $$('[data-act]', walletMenu).forEach((b) => {
      b.onclick = async (ev) => {
        ev.stopPropagation();
        try {
          b.disabled = true;
          if (b.dataset.act === 'tez-on') {
            await window.JanisWallet.connectTezos();
          } else if (b.dataset.act === 'tez-off') {
            await window.JanisWallet.disconnectTezos();
            S.buyArmed = {};
          } else if (b.dataset.act === 'evm-on') {
            await window.JanisWallet.connectEvm();
          } else if (b.dataset.act === 'evm-off') {
            window.JanisWallet.disconnectEvm();
          }
          S.wallet = window.JanisWallet.getState();
          updateWalletUI();
          updateBuyButtonNow();
        } catch (err) {
          toast(((err && err.message) || 'Wallet connection cancelled').slice(0, 120));
          renderWalletMenu();
        }
      };
    });
  }

  async function onWalletClick(e) {
    e.stopPropagation();
    if (!window.JanisWallet) {
      const btn = $('#btn-wallet');
      const prev = btn.textContent;
      btn.textContent = 'Loading…';
      try {
        await loadWalletScript();
        const st = await window.JanisWallet.restore();
        S.wallet = st || { tez: null, evm: null };
      } catch (err) {
        btn.textContent = prev;
        toast('Wallet unavailable');
        return;
      }
      updateWalletUI();
    }
    if (walletMenu.hidden) {
      renderWalletMenu();
      walletMenu.hidden = false;
    } else {
      walletMenu.hidden = true;
    }
  }

  async function onBuyClick(item) {
    const Ls = item.listing;
    if (!Ls || item.platform !== 'objkt' || Ls.currency !== 'XTZ') return;
    const btn = $('#btn-buy', detailEl);
    try {
      if (!window.JanisWallet) {
        if (btn) { btn.disabled = true; }
        setBuyStatus('Loading wallet…');
        await loadWalletScript();
        if (btn) btn.disabled = false;
      }
      let st = window.JanisWallet.getState();
      if (!st.tez) {
        setBuyStatus('Approve the connection in your Tezos wallet…');
        if (btn) btn.disabled = true;
        await window.JanisWallet.connectTezos();
        st = window.JanisWallet.getState();
        S.wallet = st;
        updateWalletUI();
        if (btn) btn.disabled = false;
        if (!st.tez) { setBuyStatus('Wallet not connected.', 'err'); return; }
      }
      if (!S.buyArmed[item.uid]) {
        S.buyArmed[item.uid] = true;
        updateBuyButton(item);
        setBuyStatus('Ready to buy <b>' + esc(item.name) + '</b> for <b>' + esc(fmtPrice(Ls)) + '</b>. Click confirm, then approve in your wallet.');
        return;
      }
      if (btn) { btn.disabled = true; btn.classList.remove('armed'); }
      setBuyStatus('Confirm the transaction in your wallet…');
      const res = await window.JanisWallet.buyObjkt({
        contract: Ls.marketplace_contract || Ls.marketplace,
        marketplace: Ls.marketplace_contract || Ls.marketplace,
        askId: Ls.ask_id,
        priceMutez: Ls.price_mutez,
        amount: 1,
        onApproved: () => {
          S.buyPending[item.uid] = true;
          setBuyStatus('');
          updateBuyButton(item);
        },
      });
      S.buyPending[item.uid] = false;
      const link = 'https://tzkt.io/' + esc(res.hash);
      markOptimisticOwner(item);
      const ownersEl = $('#d-owners', detailEl);
      if (ownersEl) ownersEl.textContent = String(item.owners);
      S.buyArmed[item.uid] = false;
      if (btn) btn.disabled = false;
      updateBuyButton(item);
      if (res.confirmed) setBuyStatus('Purchase confirmed ✓ <a href="' + link + '" target="_blank" rel="noopener">view on tzkt ↗</a>', 'ok');
      else setBuyStatus('Transaction submitted ✓ <a href="' + link + '" target="_blank" rel="noopener">track on tzkt ↗</a>', 'ok');
      const boughtKey = ownedKeyFor(item);
      if (boughtKey && S.ownedKeys && S.ownedKeys.add) S.ownedKeys.add(boughtKey);
      flashPurchase();
      setTimeout(() => {
        if (S.byUid.get(item.uid)) fetchLiveHolders(item, { force: true });
        if (S.filter && S.filter.notOwned) fetchOwnedHoldings({ force: true });
      }, 2500);
      toast('Purchase submitted · ' + shortHash(res.hash));
    } catch (err) {
      console.error(err);
      let msg = (err && (err.message || err.description)) || String(err);
      if (err && err.data && err.data.message) msg = err.data.message;
      setBuyStatus('Purchase failed: ' + esc(String(msg).slice(0, 240)), 'err');
      S.buyArmed[item.uid] = false;
      S.buyPending[item.uid] = false;
      const b = $('#btn-buy', detailEl);
      if (b) b.disabled = false;
      updateBuyButton(item);
    }
  }

  // ------------------------------------------------------------------- print
  async function openPrint(item) {
    if (!item.image) { toast('No cached image for this work'); return; }
    const content = $('#print-content');
    content.innerHTML = '<div class="pr-kicker">Fine-art print</div><div class="pr-title">' + esc(item.name) + '</div><div class="pr-status">Loading print options…</div>';
    if (!printDialog.open) printDialog.showModal();
    let opts;
    try {
      if (!S.print.options) S.print.options = await fetchJSON('/api/print/options');
      opts = S.print.options;
    } catch (e) {
      content.innerHTML = '<div class="pr-kicker">Fine-art print</div><div class="pr-title">' + esc(item.name) + '</div><div class="pr-status err">Could not load print options. Please try again.</div>';
      return;
    }
    S.print.quote = null;
    const sizeOpts = (opts.sizes || []).map((s) => '<option value="' + esc(s.id) + '">' + esc(s.label) + ' — $' + esc(s.base) + '</option>').join('');
    const paperOpts = (opts.papers || []).map((p) => '<option value="' + esc(p.id) + '">' + esc(p.label) + (p.add ? ' (+$' + esc(p.add) + ')' : '') + '</option>').join('');
    const uiLang = (window.I18N && window.I18N.lang) || 'en';
    const shipWord = uiLang === 'ko' ? '배송' : uiLang === 'fa' ? 'ارسال' : 'ship';
    let regionNames = null;
    if (uiLang !== 'en') { try { regionNames = new Intl.DisplayNames([uiLang], { type: 'region' }); } catch (e) { regionNames = null; } }
    const countryLabel = (c) => {
      if (uiLang === 'en') return c.label;
      if (c.code === 'OTHER') return uiLang === 'ko' ? '기타 국가 (지역을 알려주세요)' : 'سایر کشورها (به ما بگویید)';
      if (regionNames && /^[A-Z]{2}$/.test(c.code || '')) {
        try { const n = regionNames.of(c.code); if (n && n !== c.code) return n; } catch (e) { /* ignore */ }
      }
      return c.label;
    };
    const countryOpts = (opts.countries || []).map((c) => '<option value="' + esc(c.code) + '">' + esc(countryLabel(c)) + ' (+$' + esc(c.shipping) + ' ' + shipWord + ')</option>').join('');
    const qtyOpts = [1, 2, 3, 4, 5].map((n) => '<option value="' + n + '">' + n + '</option>').join('');
    content.innerHTML =
      '<div class="pr-kicker">Fine-art print · ' + esc(item.collection) + '</div>' +
      '<div class="pr-title">' + esc(item.name) + '</div>' +
      '<div class="pr-sub">' + esc(item.artist || 'Janis') + ' · archival giclée · print on demand</div>' +
      '<form id="pr-form" novalidate>' +
        '<div class="pr-grid">' +
          '<div class="pr-field"><label for="pr-size">Size</label><select id="pr-size">' + sizeOpts + '</select></div>' +
          '<div class="pr-field"><label for="pr-paper">Paper</label><select id="pr-paper">' + paperOpts + '</select></div>' +
          '<div class="pr-field"><label for="pr-qty">Quantity</label><select id="pr-qty">' + qtyOpts + '</select></div>' +
          '<div class="pr-field"><label for="pr-country">Ship to</label><select id="pr-country">' + countryOpts + '</select></div>' +
          '<div class="pr-field wide"><label for="pr-name">Full name</label><input id="pr-name" autocomplete="name" required></div>' +
          '<div class="pr-field wide"><label for="pr-email">Email</label><input id="pr-email" type="email" autocomplete="email" required></div>' +
          '<div class="pr-field wide"><label for="pr-addr1">Street address</label><input id="pr-addr1" autocomplete="address-line1" required></div>' +
          '<div class="pr-field wide"><label for="pr-addr2">Apartment, suite (optional)</label><input id="pr-addr2" autocomplete="address-line2"></div>' +
          '<div class="pr-field"><label for="pr-city">City</label><input id="pr-city" autocomplete="address-level2" required></div>' +
          '<div class="pr-field"><label for="pr-region">State / region</label><input id="pr-region" autocomplete="address-level1"></div>' +
          '<div class="pr-field"><label for="pr-postal">Postal code</label><input id="pr-postal" autocomplete="postal-code" required></div>' +
        '</div>' +
        '<div class="pr-breakdown" id="pr-breakdown"></div>' +
        '<p class="pr-note">' + esc(opts.note || '') + '</p>' +
        '<div class="pr-actions"><button type="submit" class="pr-btn" id="pr-submit">Place print order</button></div>' +
        '<div class="pr-status" id="pr-status"></div>' +
      '</form>';

    const sizeEl = $('#pr-size'), paperEl = $('#pr-paper'), qtyEl = $('#pr-qty'), countryEl = $('#pr-country');
    let qTimer = null;
    const refreshQuote = async () => {
      clearTimeout(qTimer);
      const br = $('#pr-breakdown');
      br.innerHTML = '<div class="pr-row"><span>Calculating…</span><span></span></div>';
      try {
        const data = await fetchJSON('/api/print/quote', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uid: item.uid, size: sizeEl.value, paper: paperEl.value, qty: Number(qtyEl.value), country: countryEl.value }),
        });
        if (!data.ok) throw new Error(data.error || 'Quote failed');
        const q = data.quote;
        S.print.quote = q;
        br.innerHTML =
          '<div class="pr-row"><span>' + esc(q.size_label) + ' · ' + esc(q.paper_label) + '</span><span>$' + esc(q.unit_price) + '</span></div>' +
          '<div class="pr-row"><span>Quantity</span><span>× ' + esc(q.qty) + '</span></div>' +
          '<div class="pr-row"><span>Shipping · ' + esc((() => { const qc = (opts.countries || []).find((c) => c.code === q.country_code || c.label === q.country_label); return qc ? countryLabel(qc) : q.country_label; })()) + '</span><span>$' + esc(q.shipping) + '</span></div>' +
          '<div class="pr-row total"><span>Total</span><span>$' + esc(q.total) + ' ' + esc(q.currency) + '</span></div>';
      } catch (err) {
        br.innerHTML = '<div class="pr-row"><span>Quote unavailable</span><span>' + esc(String((err && err.message) || err).slice(0, 120)) + '</span></div>';
      }
    };
    [sizeEl, paperEl, qtyEl, countryEl].forEach((el) => el.addEventListener('change', refreshQuote));
    refreshQuote();

    $('#pr-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const status = $('#pr-status');
      const btn = $('#pr-submit');
      const payload = {
        uid: item.uid,
        size: sizeEl.value,
        paper: paperEl.value,
        qty: Number(qtyEl.value),
        country: countryEl.value,
        customer: {
          name: $('#pr-name').value.trim(),
          email: $('#pr-email').value.trim(),
          address1: $('#pr-addr1').value.trim(),
          address2: $('#pr-addr2').value.trim(),
          city: $('#pr-city').value.trim(),
          region: $('#pr-region').value.trim(),
          postal: $('#pr-postal').value.trim(),
        },
      };
      if (!payload.customer.name || !payload.customer.email || !payload.customer.address1 || !payload.customer.city || !payload.customer.postal) {
        status.className = 'pr-status err';
        status.textContent = 'Please fill in name, email, street address, city and postal code.';
        return;
      }
      btn.disabled = true;
      status.className = 'pr-status';
      status.textContent = 'Placing print order…';
      try {
        const data = await fetchJSON('/api/print/order', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
        });
        if (!data.ok) throw new Error(data.error || 'Order failed');
        content.innerHTML =
          '<div class="pr-kicker">Fine-art print</div>' +
          '<div class="pr-title">' + esc(item.name) + '</div>' +
          '<div class="pr-done"><b>' + (data.mode === 'prodigi' ? 'Order placed' : 'Print request received') + '</b>' +
            esc(data.message) + '<br><br>Total $' + esc(data.total) + ' ' + esc(data.currency) +
            (data.mode === 'prodigi' && data.provider_order_id ? '<br>Lab reference: ' + esc(data.provider_order_id) : '') +
          '</div>' +
          '<div class="pr-actions"><button class="pr-btn alt" id="pr-done-close">Close</button></div>';
        $('#pr-done-close').onclick = () => printDialog.close();
        toast('Print reference ' + data.order_id);
      } catch (err) {
        btn.disabled = false;
        status.className = 'pr-status err';
        status.textContent = String((err && err.message) || err).slice(0, 240);
      }
    });
  }

  // ------------------------------------------------------------------- toast
  let toastTimer = null;
  function toast(msg, ms = 3200) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('on'), ms);
  }

  // ------------------------------------------------------------------- intro
  function runIntro(skip) {
    const s = skip || reducedMotion || sessionStorage.getItem('janis-intro');
    if (s) {
      root.classList.remove('intro');
      loaderEl.style.display = 'none';
      snapAll();
      S.introDone = true;
      hlScheduleIdle();
      return;
    }
    root.classList.add('intro');
    const n = Math.max(1, S.wallOrder.length + 1);
    const cols = Math.max(1, Math.round(Math.sqrt((n * L.W) / Math.max(1, L.H))));
    const cellSide = L.W / cols;
    loaderEl.style.setProperty('--loader', Math.round(clamp(cellSide * 2.1, 110, 250)) + 'px');
    loaderCount.textContent = '0';
    loaderTotal.textContent = '/ ' + S.imgTotal;
    loaderEl.classList.add('on');
    const started = performance.now();
    S.introTimer = setInterval(() => {
      loaderCount.textContent = String(Math.min(S.imgLoaded, S.imgTotal));
      const elapsed = performance.now() - started;
      if (S.imgLoaded >= S.imgTotal || elapsed > 3200) finishIntro();
    }, 30);
  }

  function finishIntro() {
    if (S.introDone) return;
    S.introDone = true;
    if (S.introTimer) { clearInterval(S.introTimer); S.introTimer = null; }
    loaderCount.textContent = String(S.imgTotal);
    root.classList.remove('intro');
    loaderEl.classList.remove('on');
    hlScheduleIdle();
    setTimeout(() => { loaderEl.style.display = 'none'; }, 700);
    try { sessionStorage.setItem('janis-intro', '1'); } catch (e) { /* ignore */ }
  }

  // --------------------------------------------------------------- highlights
  // Floating bright block: appears after 30s of inactivity, takes a multi-cell
  // rectangle in the grid (works slide aside once to make room), stays ~20s
  // unless hovered or clicked, then disappears and the grid closes back up.
  // Next appearance rotates to the next highlight in a new section of the grid.
  const HL_IDLE_MS = 30000;
  const HL_SHOW_MS = 20000;
  let hlIdleTimer = null, hlHideTimer = null, hlHideTO = null;
  let hlVisible = false, hlHovered = false, hlRemain = 0, hlResumeAt = 0;
  let hlCurrent = null, hlIndex = 0, hlLastSection = null;
  let hlGap = null;

  function hlList() { return Array.isArray(S.highlights) ? S.highlights : []; }
  function hlFind(slug) { return hlList().find((h) => h.slug === slug) || null; }
  function hlCanShow() {
    return hlList().length > 0 && S.introDone && !S.openUid && !S.aboutOpen && !S.panelOpen && !S.hlOpen
      && !(printDialog && printDialog.open) && !document.hidden;
  }
  function hlClearIdle() { if (hlIdleTimer) { clearTimeout(hlIdleTimer); hlIdleTimer = null; } }
  function hlScheduleIdle(ms) {
    hlClearIdle();
    if (hlVisible || !hlList().length) return;
    hlIdleTimer = setTimeout(() => {
      hlIdleTimer = null;
      if (hlCanShow()) showHighlight();
      else hlScheduleIdle(4000);
    }, typeof ms === 'number' ? ms : HL_IDLE_MS);
  }
  function hlNoteActivity() {
    if (hlVisible) return;
    hlScheduleIdle();
  }
  function hlPickNext() {
    const list = hlList();
    if (!list.length) return null;
    if (!(hlIndex >= 0 && hlIndex < list.length)) hlIndex = 0;
    return list[hlIndex];
  }

  // Desktop closed-wall layout with a reserved multi-cell rectangle. The grid
  // is planned for n + reserve slots so all cells still get a spot; cells are
  // assigned to the remaining slots and the highlight covers the reserved one.
  function hlComputeGapDesktop(list) {
    const W = L.W, H = L.H;
    const n = list.length;
    if (n < 2 || W <= 0 || H <= 0) return null;
    const base = planRows(W, H, n);
    const estCols = Math.max(1, Math.round(n / Math.max(1, base.r)));
    // Find a clean uniform grid C x R where C*R === n + blockSlots and the block
    // is a generous rectangle (aim for ~20–35 cells). Keeping rows uniform means
    // the block aligns exactly with the grid and pushes works aside cleanly.
    let best = null, bestScore = Infinity;
    const rMin = Math.max(3, base.r - 4), rMax = base.r + 4;
    for (let spanR = 2; spanR <= 5; spanR++) {
      for (let spanC = 2; spanC <= 8; spanC++) {
        const total = n + spanC * spanR;
        for (let R = rMin; R <= rMax; R++) {
          if (total % R !== 0) continue;
          const C = total / R;
          if (C < 4 || C > estCols * 2) continue;
          if (spanC > C - 2 || spanR > R - 1) continue;
          const dev = Math.abs(C - estCols) / Math.max(1, estCols) + Math.abs(R - base.r) * 0.5;
          if (dev > 1.0) continue;
          const area = spanC * spanR;
          let score = dev
            + Math.max(0, 20 - area) * 0.16
            + Math.max(0, area - 40) * 0.05
            - Math.min(area, 40) * 0.008
            - Math.min(spanC, spanR) * 0.01
            - spanC * 0.004; // slight preference for landscape
          if (score < bestScore) { bestScore = score; best = { C, R, spanC, spanR, total }; }
        }
      }
    }
    if (!best) return null;
    const { C, R, spanC, spanR, total } = best;
    const cw = W / C, ch = H / R;
    const slots = [];
    for (let i = 0; i < R; i++) {
      for (let j = 0; j < C; j++) slots.push({ x: j * cw, y: i * ch, w: cw, h: ch });
    }
    const minRow = (R - spanR >= 1) ? 1 : 0; // leave the top row clear of the fixed bar
    let sel = null, bestDist = -1;
    for (let t = 0; t < 90; t++) {
      const r0 = minRow + Math.floor(Math.random() * Math.max(1, R - spanR - minRow + 1));
      const c0 = Math.floor(Math.random() * (C - spanC + 1));
      if (r0 === 0 && c0 === 0) continue; // keep About pinned top-left
      const sec = { fx: (c0 + spanC / 2) / C, fy: (r0 + spanR / 2) / R };
      const d = hlLastSection ? Math.hypot(sec.fx - hlLastSection.fx, sec.fy - hlLastSection.fy) : 1;
      if (d > bestDist) { bestDist = d; sel = { r0, c0, sec }; }
      if (d >= 0.5) break;
    }
    if (!sel) return null;
    const { r0, c0, sec } = sel;
    const reserved = [];
    for (let i = r0; i < r0 + spanR; i++) {
      for (let j = c0; j < c0 + spanC; j++) reserved.push(i * C + j);
    }
    const rect = { x: c0 * cw, y: r0 * ch, w: spanC * cw, h: spanR * ch };
    return { active: true, mode: 'desktop', n, total, slots, reserved, rect, section: sec };
  }

  // Mobile flow grid: reserve a 2x2 block in the 3/4 column grid. Placement is
  // always inside the currently visible viewport (using visualViewport when
  // available) and biased toward the vertical middle of the screen so it never
  // lands at the bottom edge or far down the page.
  function hlComputeGapMobile(list) {
    const W = L.W;
    const cols = W < 480 ? 3 : 4;
    const cw = W / cols;
    const padTop = 46;
    const n = list.length;
    if (n < 2 || cw <= 0) return null;
    const spanC = 2, spanR = 2;
    const total = n + spanC * spanR;
    const rows = Math.ceil(total / cols);
    const valid = [];
    for (let r0 = 0; r0 + spanR <= rows; r0++) {
      if ((r0 + spanR - 1) * cols + spanC - 1 < total) valid.push(r0);
    }
    if (!valid.length) return null;
    const vv = window.visualViewport;
    const viewTop = vv && typeof vv.pageTop === 'number' ? vv.pageTop : window.scrollY;
    const viewH = vv && vv.height ? vv.height : window.innerHeight;
    const viewBottom = viewTop + viewH;
    const wallRect = wall.getBoundingClientRect();
    const wallTopDoc = wallRect.top + window.scrollY;
    const blockH = spanR * cw;
    const topDoc = viewTop + 56;           // keep clear of the fixed top bar
    const bottomDoc = viewBottom - 18;
    const rMinVis = Math.ceil((topDoc - wallTopDoc - padTop) / cw);
    const rMaxVis = Math.floor((bottomDoc - wallTopDoc - padTop - blockH) / cw);
    let visible = valid.filter((r0) => r0 >= rMinVis && r0 <= rMaxVis);
    const centerRow = Math.round((viewTop + viewH * 0.5 - wallTopDoc - padTop) / cw - spanR / 2);
    if (!visible.length) {
      visible = valid.slice().sort((a, b) => Math.abs(a - centerRow) - Math.abs(b - centerRow)).slice(0, 2);
    }
    // Prefer rows whose block sits near the middle of the visible screen.
    const offsetOf = (r0) => Math.abs((wallTopDoc + padTop + (r0 + spanR / 2) * cw) - (viewTop + viewH * 0.5));
    const minOff = Math.min.apply(null, visible.map(offsetOf));
    const near = visible.filter((r0) => offsetOf(r0) <= minOff + cw * 0.6);
    if (near.length) visible = near;
    let sel = null, bestScore = -1e9;
    for (let t = 0; t < 80; t++) {
      const r0 = visible[Math.floor(Math.random() * visible.length)];
      const c0 = Math.floor(Math.random() * (cols - spanC + 1));
      if (r0 === 0 && c0 === 0) continue;
      const sec = { fx: (c0 + spanC / 2) / cols, fy: (r0 + spanR / 2) / rows };
      const dHoriz = hlLastSection ? Math.abs(sec.fx - hlLastSection.fx) : 1;
      const dVert = hlLastSection ? Math.abs(sec.fy - hlLastSection.fy) : 0;
      const score = dHoriz * 0.75 + dVert * 0.25 - offsetOf(r0) / Math.max(1, viewH) * 0.4 + Math.random() * 0.03;
      if (score > bestScore) { bestScore = score; sel = { r0, c0, sec }; }
    }
    if (!sel) return null;
    const { r0, c0, sec } = sel;
    const slots = [];
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) slots.push({ x: col * cw, y: padTop + row * cw, w: cw, h: cw });
    }
    const reserved = [];
    for (let rr = r0; rr < r0 + spanR; rr++) {
      for (let cc = c0; cc < c0 + spanC; cc++) reserved.push(rr * cols + cc);
    }
    const rect = { x: c0 * cw, y: padTop + r0 * cw, w: spanC * cw, h: spanR * cw };
    return { active: true, mode: 'mobile', n, total, slots, reserved, rect, section: sec, rows, cols, cw, padTop };
  }

  function hlComputeGap(list) {
    return isMobile() ? hlComputeGapMobile(list) : hlComputeGapDesktop(list);
  }

  function hlPaint(h) {
    if (!hlBlockEl || !h) return;
    if (window.I18N && window.I18N.localizeHighlight) h = window.I18N.localizeHighlight(h);
    const kick = h.date ? (h.date + ' · Highlight') : 'Highlight';
    hlBlockEl.innerHTML =
      '<div class="hlb-top"><span>' + esc(kick) + '</span><span aria-hidden="true">★</span></div>' +
      '<div class="hlb-body"><div class="hlb-title">' + esc(h.title || 'Highlight') + '</div>' +
        (h.short ? '<div class="hlb-short">' + esc(h.short) + '</div>' : '') +
      '</div>' +
      '<div class="hlb-foot"><span>View</span><span class="hlb-arrow" aria-hidden="true">→</span></div>';
  }

  function showHighlight() {
    if (!hlCanShow() || !hlBlockEl) return;
    const h = hlPickNext();
    const list = activeList();
    const gap = hlComputeGap(list);
    if (!h || !gap) { hlScheduleIdle(5000); return; }
    hlGap = gap;
    hlCurrent = h;
    hlLastSection = gap.section;
    hlIndex = (hlList().indexOf(h) + 1) % Math.max(1, hlList().length);
    layout(); // reflow once: cells move aside to make room for the block
    hlPaint(h);
    const pos = gap.rect;
    hlBlockEl.hidden = false;
    hlBlockEl.style.width = pos.w + 'px';
    hlBlockEl.style.height = pos.h + 'px';
    hlVisible = true; hlHovered = false;
    hlBlockEl.style.transition = 'none';
    hlBlockEl.style.transform = 'translate(' + pos.x + 'px,' + pos.y + 'px)' + (reducedMotion ? '' : ' scale(.94)');
    void hlBlockEl.offsetWidth; // reflow before animating in
    hlBlockEl.style.transition = '';
    hlBlockEl.style.transform = 'translate(' + pos.x + 'px,' + pos.y + 'px)';
    hlBlockEl.classList.add('on');
    if (isMobile()) {
      const r = hlBlockEl.getBoundingClientRect();
      const vv = window.visualViewport;
      const vTop = vv ? vv.offsetTop : 0;
      const vH = vv && vv.height ? vv.height : window.innerHeight;
      const topSafe = vTop + 54;
      const bottomSafe = vTop + vH - 14;
      if (r.top < topSafe || r.bottom > bottomSafe) {
        const delta = r.top < topSafe ? (r.top - topSafe) : (r.bottom - bottomSafe);
        window.scrollBy(0, delta);
      }
    }
    hlRemain = HL_SHOW_MS;
    hlResumeAt = Date.now();
    hlArmHide();
  }
  function hlPauseTimers() {
    if (!hlVisible) return;
    if (hlHideTimer) {
      clearTimeout(hlHideTimer); hlHideTimer = null;
      hlRemain = Math.max(0, hlRemain - (Date.now() - hlResumeAt));
    }
  }
  function hlResumeTimers() {
    if (!hlVisible) return;
    hlArmHide();
  }
  function hlArmHide() {
    if (hlHideTimer) clearTimeout(hlHideTimer);
    hlResumeAt = Date.now();
    hlHideTimer = setTimeout(() => { hlHideTimer = null; hideHighlight(); }, Math.max(250, hlRemain));
  }
  function hideHighlight(instant, noLayout) {
    if (!hlBlockEl) return;
    const wasVisible = hlVisible || !!hlGap;
    const hadGap = !!hlGap;
    hlVisible = false; hlHovered = false;
    if (hlHideTimer) { clearTimeout(hlHideTimer); hlHideTimer = null; }
    hlBlockEl.classList.remove('on');
    if (instant) {
      hlBlockEl.hidden = true;
    } else {
      clearTimeout(hlHideTO);
      hlHideTO = setTimeout(() => { if (!hlVisible) hlBlockEl.hidden = true; }, 550);
    }
    hlCurrent = null;
    hlGap = null;
    if (wasVisible) hlScheduleIdle();
    if (hadGap && !noLayout && !S.openUid && !S.aboutOpen && !S.panelOpen && !S.hlOpen) {
      layout(); // grid closes back up
    }
  }
  function highlightHtml(h) {
    if (window.I18N && window.I18N.localizeHighlight) h = window.I18N.localizeHighlight(h);
    const photos = (h.photos || []).map((p) =>
      '<figure class="hl-photo"><a href="' + esc(p.url) + '" target="_blank" rel="noopener">' +
        '<img src="' + esc(p.url) + '" alt="' + esc(p.caption || h.title || 'Highlight photo') + '" loading="lazy">' +
      '</a>' + (p.caption ? '<figcaption>' + esc(p.caption) + '</figcaption>' : '') + '</figure>').join('');
    const quotes = (h.quotes || []).map((qt) =>
      '<blockquote class="hl-quote"><p>' + esc(qt.text) + '</p>' +
      (qt.attribution ? '<cite>' + esc(qt.attribution) + '</cite>' : '') + '</blockquote>').join('');
    const links = (h.links || []).map((l) =>
      '<a class="hl-link" href="' + esc(l.url) + '" target="_blank" rel="noopener">' + esc(l.label || l.url) + ' ↗</a>').join('');
    const videos = (h.videos || []).map((v) =>
      '<figure class="hl-video"><video controls playsinline preload="metadata" src="' + esc(v.url) + '"></video>' +
      (v.caption ? '<figcaption>' + esc(v.caption) + '</figcaption>' : '') + '</figure>').join('');
    return '<div class="hl-sheet" role="dialog" aria-modal="true" aria-label="' + esc(h.title || 'Highlight') + '">' +
      '<div class="hl-hero">' +
        '<button class="hl-close" id="hl-close" type="button" aria-label="Close highlight">×</button>' +
        '<div class="hl-kicker">Highlight' + (h.date ? ' · ' + esc(h.date) : '') + '</div>' +
        '<h2 class="hl-title">' + esc(h.title || '') + '</h2>' +
        (h.short ? '<p class="hl-short">' + esc(h.short) + '</p>' : '') +
      '</div>' +
      '<div class="hl-body">' +
        (h.description ? '<div class="hl-desc">' + esc(h.description) + '</div>' : '') +
        (links ? '<div class="hl-links">' + links + '</div>' : '') +
        (photos ? '<div class="hl-photos-wrap"><h3 class="hl-photos-head">Photos</h3><div class="hl-photos">' + photos + '</div></div>' : '') +
        (videos ? '<div class="hl-videos-wrap"><h3 class="hl-photos-head">Video</h3><div class="hl-videos">' + videos + '</div></div>' : '') +
        (quotes ? '<div class="hl-quotes"><h3>Selected words</h3>' + quotes + '</div>' : '') +
      '</div>' +
    '</div>';
  }
  function openHighlight(slug, opts) {
    const h = hlFind(slug);
    if (!h || !hlViewEl) return;
    hideHighlight(true);
    hlClearIdle();
    if (S.panelOpen) closePanel();
    if (S.openUid || S.aboutOpen) closeOpen();
    S.hlOpen = slug;
    hlViewEl.innerHTML = highlightHtml(h);
    hlViewEl.classList.add('show');
    hlViewEl.setAttribute('aria-hidden', 'false');
    if (isMobile()) document.body.classList.add('modal-open');
    const c = $('#hl-close'); if (c) c.focus({ preventScroll: true });
    syncHash();
  }
  function closeHighlight(opts) {
    if (!S.hlOpen || !hlViewEl) return;
    S.hlOpen = null;
    hlViewEl.classList.remove('show');
    hlViewEl.setAttribute('aria-hidden', 'true');
    if (isMobile() && !S.openUid && !S.aboutOpen) document.body.classList.remove('modal-open');
    if (!(opts && opts.keepUrl)) syncHash();
    if (!(opts && opts.silent)) hlScheduleIdle();
    setTimeout(() => { if (!S.hlOpen) hlViewEl.innerHTML = ''; }, 520);
  }

  // ------------------------------------------------------------------- events
  function bindEvents() {
    wall.addEventListener('click', (e) => {
      if (e.target.closest('#detail, #about-view')) return;
      if (S.openUid || S.aboutOpen) { closeOpen(); return; }
      const cellEl = e.target.closest('.cell');
      if (!cellEl) return;
      if (cellEl === roomCell.el) { location.href = '/room'; return; }
      if (cellEl === aboutCell.el) openAbout();
      else if (cellEl.dataset.coll) {
        const slug = cellEl.dataset.coll;
        S.filter.collection = (slug === '__all__') ? 'all' : slug;
        closePanel(); closeWalletMenu();
        applyFilter();
      } else if (cellEl.dataset.uid) openWork(cellEl.dataset.uid);
    });

    $('#btn-brand').addEventListener('click', () => {
      S.filter = { platform: 'all', collection: 'all', sale: false, notOwned: false, q: '', sort: 'newest' };
      closePanel(); closeWalletMenu(); closeOpen();
      applyFilter();
    });
    $('#btn-index').addEventListener('click', (e) => { e.stopPropagation(); if (S.panelOpen) closePanel(); else openPanel(); });
    $('#btn-about').addEventListener('click', (e) => { e.stopPropagation(); if (S.aboutOpen) closeOpen(); else openAbout(); });
    $('#btn-wallet').addEventListener('click', onWalletClick);
    const adminLink = $('#btn-admin');
    if (adminLink) adminLink.addEventListener('click', onAdminClick);

    $('#panel-close').addEventListener('click', closePanel);
    $('#platform-chips').addEventListener('click', (e) => {
      const b = e.target.closest('.chip'); if (!b) return;
      S.filter.platform = b.dataset.platform;
      applyFilter();
    });
    $('#sale-only').addEventListener('change', (e) => { S.filter.sale = e.target.checked; applyFilter(); });
    $('#not-owned').addEventListener('change', (e) => {
      if (e.target.checked && !hasWalletConnected()) {
        e.target.checked = false;
        toast('Connect your wallet to filter by ownership');
        const wb = $('#btn-wallet');
        if (wb) wb.click();
        return;
      }
      S.filter.notOwned = e.target.checked;
      if (S.filter.notOwned) fetchOwnedHoldings({ force: true });
      applyFilter();
    });
    $('#sort').addEventListener('change', (e) => { S.filter.sort = e.target.value; applyFilter(); });
    let searchTimer = null;
    $('#search').addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      const v = e.target.value;
      searchTimer = setTimeout(() => { S.filter.q = v; applyFilter(); }, 180);
    });
    $('#coll-grid').addEventListener('click', (e) => {
      const b = e.target.closest('.coll-item'); if (!b) return;
      const slug = b.dataset.slug;
      S.filter.collection = (slug === 'all' || S.filter.collection === slug) ? 'all' : slug;
      applyFilter();
      closePanel();
    });
    const idxResults = $('#idx-results');
    if (idxResults) idxResults.addEventListener('click', (e) => {
      const b = e.target.closest('.idx-thumb'); if (!b || !b.dataset.uid) return;
      openWork(b.dataset.uid);
    });
    const newGrid = $('#new-grid');
    if (newGrid) newGrid.addEventListener('click', (e) => {
      const b = e.target.closest('.idx-thumb'); if (!b || !b.dataset.uid) return;
      openWork(b.dataset.uid);
    });
    const idxMore = $('#idx-more');
    if (idxMore) idxMore.addEventListener('click', () => {
      S.idxLimit = (S.idxLimit || IDX_PAGE) + IDX_PAGE;
      renderIndexState();
    });

    prevBtn.addEventListener('click', (e) => { e.stopPropagation(); step(-1); });
    nextBtn.addEventListener('click', (e) => { e.stopPropagation(); step(1); });

    // floating highlight block + detail sheet
    if (hlBlockEl) {
      hlBlockEl.addEventListener('click', (e) => {
        e.stopPropagation();
        if (hlCurrent) openHighlight(hlCurrent.slug);
      });
      hlBlockEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (hlCurrent) openHighlight(hlCurrent.slug);
        }
      });
      hlBlockEl.addEventListener('mouseenter', () => {
        if (!hlVisible) return;
        hlHovered = true;
        hlPauseTimers();
      });
      hlBlockEl.addEventListener('mouseleave', () => {
        if (!hlVisible) return;
        hlHovered = false;
        hlResumeTimers();
      });
    }
    if (hlViewEl) {
      hlViewEl.addEventListener('click', (e) => {
        if (e.target === hlViewEl || (e.target.closest && e.target.closest('#hl-close'))) closeHighlight();
      });
    }
    ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach((ev) => {
      window.addEventListener(ev, hlNoteActivity, { passive: true });
    });
    setInterval(() => {
      if (hlVisible && !hlCanShow()) hideHighlight(true);
    }, 800);

    // swipe left/right on the mobile detail to move between works
    let tX = 0, tY = 0, tT = 0;
    detailEl.addEventListener('touchstart', (e) => {
      if (!isMobile() || !S.openUid || !e.touches || e.touches.length !== 1) return;
      tX = e.touches[0].clientX; tY = e.touches[0].clientY; tT = Date.now();
    }, { passive: true });
    detailEl.addEventListener('touchend', (e) => {
      if (!isMobile() || !S.openUid || !e.changedTouches || e.changedTouches.length !== 1) return;
      const dx = e.changedTouches[0].clientX - tX;
      const dy = e.changedTouches[0].clientY - tY;
      if (Date.now() - tT > 700 || Math.abs(dx) < 55 || Math.abs(dy) > Math.abs(dx) * 0.7) return;
      const tgt = e.target && e.target.closest && e.target.closest('video, a, button, input, select, textarea, .d-action, .d-print');
      if (tgt) return;
      step(dx < 0 ? 1 : -1);
    }, { passive: true });

    printDialog.addEventListener('click', (e) => { if (e.target === printDialog) printDialog.close(); });
    $('#print-close').addEventListener('click', () => printDialog.close());

    document.addEventListener('click', (e) => {
      if (!walletMenu.hidden && !e.target.closest('#wallet-menu, #btn-wallet')) closeWalletMenu();
    });
    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName || '').toLowerCase();
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
      if (printDialog.open) return;
      if (e.key === 'Escape') {
        if (S.hlOpen) { closeHighlight(); return; }
        if (S.panelOpen) { closePanel(); return; }
        if (!walletMenu.hidden) { closeWalletMenu(); return; }
        if (S.openUid || S.aboutOpen) { closeOpen(); return; }
      }
      if (typing) return;
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && S.openUid && !S.panelOpen) {
        e.preventDefault(); step(e.key === 'ArrowLeft' ? -1 : 1); return;
      }
      if ((e.key === '/' || e.key === 's' || e.key === 'S') && !S.panelOpen) {
        e.preventDefault(); openPanel(); return;
      }
    });

    // skip intro on first interaction
    const skipHandler = () => { if (!S.introDone) finishIntro(); };
    wall.addEventListener('pointerdown', skipHandler, { once: true });
    window.addEventListener('keydown', (e) => {
      if (!S.introDone && (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ')) finishIntro();
    });

    window.addEventListener('resize', () => {
      clearTimeout(bindEvents._rt);
      bindEvents._rt = setTimeout(() => {
        if (hlVisible) hideHighlight(true);
        measure();
        if (isMobile()) { layoutMobile(); return; }
        wall.style.height = '';
        layout();
        snapAll();
      }, 120);
    });
  }

  // --------------------------------------------------------------------- boot
  async function boot() {
    let cat;
    try {
      cat = await fetchJSON('/api/catalog');
    } catch (e) {
      try { cat = await fetchJSON('data/catalog.json'); }
      catch (e2) {
        document.body.innerHTML = '<p style="padding:24px;font:14px Helvetica,Arial,sans-serif">Could not load the catalogue. Start the server with <code>python3 server.py</code> and reload.</p>';
        return;
      }
    }
    S.meta = cat.meta || {};
    S.highlights = (S.meta.organization && Array.isArray(S.meta.organization.highlights)) ? S.meta.organization.highlights : [];
    S.items = Array.isArray(cat.items) ? cat.items : [];
    S.byUid = new Map(S.items.map((it) => [it.uid, it]));
    try { S.about = await fetchJSON('/api/about'); } catch (e) { S.about = null; }
    fetchJSON('/api/admin/config')
      .then((cfg) => { S.adminConfig = cfg; updateAdminButton(); updateRoomLink(); })
      .catch(() => { /* admin endpoints unavailable: keep Admin button hidden */ });

    const df = (S.meta.organization && S.meta.organization.default_filter) || {};
    S.filter = {
      platform: df.platform || 'all',
      collection: df.collection || 'all',
      sale: !!df.sale,
      notOwned: false,
      q: '',
      sort: df.sort || 'newest',
    };
    const slugs = new Set((S.meta.collections || []).map((c) => c.slug));
    const urlp = new URLSearchParams(location.search);
    if (urlp.get('c') && slugs.has(urlp.get('c'))) S.filter.collection = urlp.get('c');
    if (['all', 'objkt', 'transient'].includes(urlp.get('platform'))) S.filter.platform = urlp.get('platform');
    if (urlp.get('sale') === '1') S.filter.sale = true;
    if (urlp.get('notowned') === '1') S.filter.notOwned = true;
    if (urlp.get('q')) S.filter.q = urlp.get('q');
    if (['newest', 'oldest', 'az', 'price_asc', 'price_desc'].includes(urlp.get('sort'))) S.filter.sort = urlp.get('sort');
    const deepWork = urlp.get('work');
    if (deepWork) {
      S.nonce = 7; // stable layout for shared links
      if (!S.items.some((it) => it.uid === deepWork)) { /* unknown id: ignore */ }
      else if (S.filter.collection !== 'all' || S.filter.platform !== 'all' || S.filter.sale || S.filter.notOwned || S.filter.q) {
        // if the filters hide the deep-linked work, drop the filters so it is reachable with ← →
        const visible = S.items.some((it) => it.uid === deepWork
          && (S.filter.collection === 'all' || it.collection_slug === S.filter.collection)
          && (S.filter.platform === 'all' || it.platform === S.filter.platform)
          && (!S.filter.sale || it.listing)
          && (!S.filter.notOwned || !isOwnedByViewer(it)));
        if (!visible) { S.filter.collection = 'all'; S.filter.platform = 'all'; S.filter.sale = false; S.filter.notOwned = false; S.filter.q = ''; }
      }
    }

    measure();
    buildCells();
    renderAbout();
    applyFilter({ skipSync: true, noLayout: true });
    layout(true);
    runIntro(!!deepWork);
    bindEvents();
    updateWalletUI();
    maybeRestoreWallet();
    if (deepWork && S.byUid.has(deepWork)) {
      setTimeout(() => openWork(deepWork), 60);
    }
    const deepHl = urlp.get('highlight');
    if (deepHl && hlFind(deepHl) && !(deepWork && S.byUid.has(deepWork))) {
      setTimeout(() => openHighlight(deepHl, { silent: true }), 90);
    }
    window.__janis = { S, layout, cells, cellByUid, applyFilter, openWork, openAbout, closeOpen, selectWork, updateAdminButton, updateRoomLink, startMediaForOpen,
      hl: { show: showHighlight, hide: hideHighlight, open: openHighlight, close: closeHighlight, isVisible: () => hlVisible } };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
