/* Content admin for the Janisour gallery: About, Organisation, Print, Catalogue. */
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function api(url, opts) {
    const r = await fetch(url, opts);
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }
  function setStatus(el, msg, kind) {
    if (!el) return;
    el.textContent = msg || '';
    el.className = 'adm-status' + (kind ? ' ' + kind : '');
  }
  function postJSON(url, body) {
    return api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  }

  // ------------------------------------------------------------------ tabs
  const TABS = ['about', 'organisation', 'highlights', 'print', 'catalogue', 'help'];
  let adminCfg = null;
  let currentTab = 'about';
  const shortAddr = (a) => (a && a.length > 12 ? a.slice(0, 6) + '…' + a.slice(-4) : a || '');
  let walletState = { tez: null, evm: null };
  let walletWired = false;
  let authBusy = false;
  let walletScriptPromise = null;

  function canEdit() {
    const c = adminCfg || {};
    if (c.backend === 'local' && c.writable !== false) return true;
    return c.backend === 'storyblok' && !!c.editing && !!c.authed;
  }

  function loadWalletScript() {
    if (window.JanisWallet) return Promise.resolve();
    if (walletScriptPromise) return walletScriptPromise;
    walletScriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/vendor/janis-wallet.js?v=6';
      s.async = true;
      s.onload = () => (window.JanisWallet ? resolve() : reject(new Error('Wallet bundle missing')));
      s.onerror = () => reject(new Error('Could not load the wallet bundle'));
      document.head.appendChild(s);
    });
    return walletScriptPromise;
  }

  async function ensureWallet() {
    await loadWalletScript();
    if (!walletWired) {
      walletWired = true;
      try {
        window.JanisWallet.onChange((st) => {
          walletState = st || { tez: null, evm: null };
          if (!authBusy) renderAuth();
        });
      } catch (e) { /* ignore */ }
    }
    try {
      walletState = (await window.JanisWallet.restore()) || { tez: null, evm: null };
    } catch (e) { /* ignore */ }
    renderAuth();
    return walletState;
  }

  async function refreshAdminState() {
    await loadAdminConfig();
    try { await loadAbout(); } catch (e) { /* ignore */ }
    try { await loadOrganisation(); } catch (e) { /* ignore */ }
    try { await loadHighlights(); } catch (e) { /* ignore */ }
    applyVisibility();
  }

  async function signOutAdmin() {
    try { await postJSON('/api/admin/logout', {}); } catch (e) { /* ignore */ }
    await refreshAdminState();
  }

  async function signInWithWallet(statusEl, btn) {
    const c = adminCfg || {};
    const address = walletState && walletState.tez && walletState.tez.address;
    if (!address) { setStatus(statusEl, 'Connect an admin wallet first.', 'err'); return; }
    if (!(c.tezos || []).includes(address)) {
      setStatus(statusEl, 'This wallet is not on the admin allowlist.', 'err');
      return;
    }
    if (!window.JanisWallet || typeof window.JanisWallet.signAdminPayload !== 'function') {
      setStatus(statusEl, 'Wallet bundle is missing sign support — reload the page.', 'err');
      return;
    }
    if (btn) btn.disabled = true;
    try {
      setStatus(statusEl, 'Requesting a one-time challenge…');
      const ch = await postJSON('/api/admin/nonce', { address });
      setStatus(statusEl, 'Confirm the signature request in your wallet (free — not a transaction)…');
      const signed = await window.JanisWallet.signAdminPayload(ch.payload);
      setStatus(statusEl, 'Verifying signature…');
      await postJSON('/api/admin/session', {
        address,
        challenge: ch.challenge,
        signature: signed.signature,
        publicKey: signed.publicKey || null,
      });
      setStatus(statusEl, 'Signed in ✓', 'ok');
      authBusy = false;
      await refreshAdminState();
      renderSession();
    } catch (err) {
      setStatus(statusEl, String((err && err.message) || err), 'err');
      if (btn) btn.disabled = false;
    }
  }

  function renderAuth() {
    const el = $('#adm-auth');
    if (!el) return;
    const c = adminCfg || {};
    if (c.backend !== 'storyblok') { el.hidden = true; el.innerHTML = ''; return; }
    if (!c.editing) {
      el.hidden = false;
      el.innerHTML = '<p>Inline editing is not enabled here — set STORYBLOK_PERSONAL_TOKEN and ADMIN_SECRET.' +
        (c.storyblok_editor ? ' <a class="adm-link" style="color:#f4f4f4" href="' + esc(c.storyblok_editor) + '" target="_blank" rel="noopener">Storyblok ↗</a>' : '') + '</p>';
      return;
    }
    if (c.authed) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    const addr = walletState && walletState.tez && walletState.tez.address;
    const allowed = addr && (c.tezos || []).includes(addr);
    el.innerHTML = '<p>Sign in with an admin wallet to edit.</p>' +
      '<button class="adm-btn" id="auth-go" type="button">' + (allowed ? 'Sign in as ' + esc(shortAddr(addr)) : 'Sign in') + '</button>' +
      '<span class="adm-status" id="auth-status"></span>';
    const status = $('#auth-status', el);
    const go = $('#auth-go', el);
    go.addEventListener('click', async () => {
      authBusy = true;
      go.disabled = true;
      try {
        let st = await ensureWallet();
        if (!(st && st.tez && st.tez.address)) {
          setStatus(status, 'Approve the connection in your wallet…');
          await window.JanisWallet.connectTezos();
          walletState = window.JanisWallet.getState();
        }
        const a = walletState && walletState.tez && walletState.tez.address;
        if (!a || !(c.tezos || []).includes(a)) {
          setStatus(status, a ? 'That wallet is not an admin wallet.' : 'Wallet not connected.', 'err');
          go.disabled = false;
          authBusy = false;
          return;
        }
        await signInWithWallet(status, go);
      } catch (err) {
        setStatus(status, String((err && err.message) || err), 'err');
        go.disabled = false;
      } finally {
        authBusy = false;
      }
    });
  }

  function applyVisibility() {
    TABS.forEach((t) => { $('#tab-' + t).hidden = t !== currentTab; });
    const hc = $('#handoff-card');
    if (hc) hc.hidden = !canEdit();
  }

  function showTab(name) {
    if (!TABS.includes(name)) name = 'about';
    currentTab = name;
    TABS.forEach((t) => {
      const btn = document.querySelector('.adm-tab[data-tab="' + t + '"]');
      if (btn) btn.classList.toggle('on', t === name);
    });
    applyVisibility();
    if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
    if (name === 'print') loadPrint();
    if (name === 'catalogue') loadCatalogue();
    if (name === 'organisation') loadOrganisation();
    if (name === 'highlights') loadHighlights();
  }

  async function loadAdminConfig() {
    try { adminCfg = await api('/api/admin/config'); }
    catch (e) {
      adminCfg = { backend: 'local', writable: true, storyblok: false, tezos: [], ethereum: [] };
    }
    renderSession();
    return adminCfg;
  }

  function toggleOrgEditor() {
    const c = adminCfg || {};
    const editable = canEdit();
    const editor = $('#org-editor');
    const ro = $('#org-readonly');
    if (editor) editor.hidden = !editable;
    if (ro) {
      ro.hidden = editable;
      if (!editable) {
        ro.innerHTML = c.backend === 'storyblok'
          ? (c.editing ? 'Sign in above to edit the organisation.' : 'Organisation is managed in Storyblok.') +
            (c.storyblok_editor ? ' <a class="adm-link" href="' + esc(c.storyblok_editor) + '" target="_blank" rel="noopener">Open Storyblok editor ↗</a>' : '')
          : 'This deployment is read-only — set STORYBLOK_TOKEN to manage content in Storyblok.';
      }
    }
  }

  function renderSession() {
    const c = adminCfg || {};
    const el = $('#adm-session');
    const sourceLabel = c.backend === 'storyblok'
      ? 'Storyblok · space ' + (c.storyblok_space || '')
      : c.backend === 'local' ? 'Local files' : 'Read-only';
    let html = 'Content: <b>' + esc(sourceLabel) + '</b>';
    if (c.backend === 'storyblok' && c.storyblok_editor) {
      html += ' &nbsp;·&nbsp; <a class="adm-link" href="' + esc(c.storyblok_editor) + '" target="_blank" rel="noopener">Storyblok editor ↗</a>';
    }
    if (el) el.innerHTML = html;
    const user = $('#adm-user');
    if (user) {
      if (c.backend === 'storyblok' && c.editing && c.authed) {
        user.innerHTML = '<span>Signed in <code>' + esc(shortAddr(c.admin_address || '')) + '</code></span>' +
          '<button type="button" id="auth-signout">Sign out</button>';
        const out = $('#auth-signout', user);
        if (out) out.addEventListener('click', signOutAdmin);
      } else {
        user.innerHTML = '';
      }
    }
    const orgBtn = $('#org-save');
    if (orgBtn) { orgBtn.disabled = !canEdit(); }
    renderAuth();
    toggleOrgEditor();
    applyVisibility();
  }

  $$('.adm-tab').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

  // ------------------------------------------------------------------ about
  let aboutData = null;

  function linkRow(label, url) {
    const row = document.createElement('div');
    row.className = 'adm-row';
    row.innerHTML =
      '<input type="text" class="label" placeholder="Label (e.g. Instagram)" value="' + esc(label || '') + '">' +
      '<input type="text" class="url" placeholder="https://…" value="' + esc(url || '') + '">' +
      '<button type="button" class="adm-x" aria-label="Remove link">×</button>';
    row.querySelector('.adm-x').addEventListener('click', () => row.remove());
    return row;
  }

  function renderAboutSource(data) {
    const src = $('#about-source');
    const isSb = data.source === 'storyblok';
    src.innerHTML = 'Source: <b>' + (isSb ? 'Storyblok' + (canEdit() ? ' · inline editing' : '') : 'local JSON (data/about.json)') + '</b>' +
      (data.updated_at ? ' · updated ' + esc(String(data.updated_at).replace('T', ' ').slice(0, 16)) + ' UTC' : '');
  }

  async function loadAbout() {
    const data = await api('/api/about');
    aboutData = data;
    const editable = canEdit();
    renderAboutSource(data);
    $('#about-form').hidden = !editable;
    const locked = $('#about-locked');
    locked.hidden = editable;
    if (!editable) {
      const c = adminCfg || {};
      locked.innerHTML = data.source === 'storyblok'
        ? (c.editing ? 'Sign in above to edit the About story.' : 'About is managed in Storyblok.' +
            (c.storyblok_editor ? ' <a class="adm-link" href="' + esc(c.storyblok_editor) + '" target="_blank" rel="noopener">Open Storyblok editor ↗</a>' : ''))
        : 'This deployment is read-only.';
    }
    $('#a-title').value = data.title || '';
    $('#a-handle').value = data.handle || '';
    $('#a-name').value = data.name || '';
    $('#a-tagline').value = data.tagline || '';
    $('#a-paras').value = (data.paragraphs || []).join('\n\n');
    $('#a-contact').value = data.contact || '';
    $('#a-footer').value = data.footer || '';
    const list = $('#links-list');
    list.innerHTML = '';
    (data.links || []).forEach((l) => list.appendChild(linkRow(l.label, l.url)));
    if (!(data.links || []).length) list.appendChild(linkRow('', ''));
  }

  $('#add-link').addEventListener('click', () => $('#links-list').appendChild(linkRow('', '')));

  $('#about-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const status = $('#about-status');
    const btn = $('#about-save');
    const links = $$('#links-list .adm-row').map((r) => ({
      label: r.querySelector('.label').value.trim(),
      url: r.querySelector('.url').value.trim(),
    })).filter((l) => l.url);
    const payload = {
      title: $('#a-title').value.trim(),
      handle: $('#a-handle').value.trim(),
      name: $('#a-name').value.trim(),
      tagline: $('#a-tagline').value.trim(),
      paragraphs: $('#a-paras').value,
      contact: $('#a-contact').value.trim(),
      footer: $('#a-footer').value.trim(),
      links,
    };
    btn.disabled = true;
    setStatus(status, 'Saving…');
    try {
      const saved = await postJSON('/api/about', payload);
      aboutData = saved;
      if (saved && saved.source === 'storyblok') {
        setStatus(status, 'Saved & published to Storyblok ✓ Live on the site within a minute.', 'ok');
      } else {
        setStatus(status, 'Saved ✓ Visible on the site now.', 'ok');
      }
      renderAboutSource(saved || {});
    } catch (err) {
      setStatus(status, String(err.message || err), 'err');
    } finally {
      btn.disabled = false;
    }
  });

  // ------------------------------------------------------------- organisation
  let orgState = null;

  async function loadOrganisation() {
    const data = await api('/api/organization');
    const org = data.organization || {};
    const collections = data.collections || [];
    let covers = {};
    try {
      const cat = await api('/api/catalog');
      for (const it of cat.items || []) {
        if (!it.collection_slug || covers[it.collection_slug]) continue;
        if (it.image && it.image.thumb) covers[it.collection_slug] = it.image.thumb;
      }
    } catch (e) { /* covers are optional */ }
    orgState = {
      org, collections, covers,
      order: collections.map((c) => c.slug),
      hidden: new Set(org.hidden_collections || []),
      renames: Object.assign({}, org.collection_renames || {}),
      adminTezos: (org.admin_tezos || []).slice(),
      adminEth: (org.admin_ethereum || []).slice(),
      hiddenWorks: (org.hidden_works || []).slice(),
    };
    renderCollRows();
    renderHiddenWorks();

    const df = org.default_filter || {};
    $('#df-platform').value = df.platform || 'all';
    $('#df-sort').value = df.sort || 'newest';
    $('#df-sale').value = df.sale ? '1' : '0';
    const sel = $('#df-collection');
    sel.innerHTML = '<option value="all">All collections</option>' + collections.map((c) => '<option value="' + esc(c.slug) + '">' + esc(c.name) + ' (' + c.count + ')</option>').join('');
    sel.value = df.collection || 'all';
    if (!sel.value) sel.value = 'all';
    renderAdminChips();
  }

  function renderHiddenWorks() {
    const el = $('#hidden-works');
    if (!el || !orgState) return;
    const list = orgState.hiddenWorks || [];
    if (!list.length) {
      el.innerHTML = '<p class="adm-note" style="margin:0">No hidden works. Use “Hide from site” on a work’s detail view to hide it.</p>';
      return;
    }
    el.innerHTML = list.map((uid) =>
      '<div class="adm-hw-row"><span class="adm-slug" style="padding:0">' + esc(uid) + '</span>' +
      '<button type="button" class="adm-btn alt" data-show-uid="' + esc(uid) + '">Show again</button></div>').join('');
    el.querySelectorAll('button[data-show-uid]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        await postJSON('/api/organization', { action: 'unhide_work', uid: b.dataset.showUid });
        await loadOrganisation();
        setStatus($('#org-status'), 'Work shown again', 'ok');
      } catch (err) {
        setStatus($('#org-status'), String((err && err.message) || err), 'err');
        b.disabled = false;
      }
    }));
  }

  function renderAdminChips() {
    if (!orgState) return;
    const me = (adminCfg && adminCfg.admin_address) || '';
    const draw = (sel, arr) => {
      const el = $(sel);
      if (!el) return;
      if (!arr.length) { el.innerHTML = '<span class="adm-note" style="margin:0">None</span>'; return; }
      el.innerHTML = arr.map((a, i) =>
        '<span class="adm-chip' + (a === me ? ' self' : '') + '" data-i="' + i + '">' + esc(a) +
        '<button type="button" aria-label="Remove ' + esc(a) + '">×</button></span>').join('');
      el.querySelectorAll('.adm-chip button').forEach((b) => b.addEventListener('click', () => {
        const idx = Number(b.parentElement.dataset.i);
        arr.splice(idx, 1);
        renderAdminChips();
      }));
    };
    draw('#admin-tez-chips', orgState.adminTezos);
    draw('#admin-eth-chips', orgState.adminEth);
  }

  function renderCollRows() {
    if (!orgState) return;
    const bySlug = new Map(orgState.collections.map((c) => [c.slug, c]));
    const tbody = $('#coll-rows');
    if (!tbody) return;
    const term = (($('#coll-filter') && $('#coll-filter').value) || '').trim().toLowerCase();
    tbody.innerHTML = '';
    orgState.order.forEach((slug) => {
      const c = bySlug.get(slug);
      if (!c) return;
      const label = orgState.renames[slug] || c.name;
      if (term && !((c.name + ' ' + slug + ' ' + label).toLowerCase().includes(term))) return;
      const idx = orgState.order.indexOf(slug);
      const hidden = orgState.hidden.has(slug);
      const tr = document.createElement('tr');
      tr.dataset.slug = slug;
      if (hidden) tr.classList.add('is-hidden');
      const cover = orgState.covers[slug];
      tr.innerHTML =
        '<td style="white-space:nowrap"><button class="adm-order-btn up" ' + (idx === 0 ? 'disabled' : '') + ' aria-label="Move up">↑</button> ' +
        '<button class="adm-order-btn down" ' + (idx === orgState.order.length - 1 ? 'disabled' : '') + ' aria-label="Move down">↓</button></td>' +
        '<td class="adm-cover-cell">' + (cover ? '<img class="adm-thumb" src="' + esc(cover) + '" alt="" loading="lazy">' : '') + '</td>' +
        '<td><input type="text" class="rename" value="' + esc(label) + '" placeholder="' + esc(c.name) + '"><div class="adm-slug">' + esc(slug) + '</div></td>' +
        '<td class="adm-n">' + esc(c.count || 0) + '</td>' +
        '<td><input type="checkbox" class="visible" ' + (hidden ? '' : 'checked') + ' aria-label="Visible"></td>';
      tr.querySelector('.rename').addEventListener('input', (e) => {
        const v = e.target.value.trim();
        if (!v || v === c.name) delete orgState.renames[slug]; else orgState.renames[slug] = v;
      });
      tr.querySelector('.visible').addEventListener('change', (e) => {
        if (e.target.checked) orgState.hidden.delete(slug); else orgState.hidden.add(slug);
        tr.classList.toggle('is-hidden', !e.target.checked);
      });
      tr.querySelector('.up').addEventListener('click', () => {
        if (idx === 0) return;
        [orgState.order[idx - 1], orgState.order[idx]] = [orgState.order[idx], orgState.order[idx - 1]];
        renderCollRows();
      });
      tr.querySelector('.down').addEventListener('click', () => {
        if (idx === orgState.order.length - 1) return;
        [orgState.order[idx + 1], orgState.order[idx]] = [orgState.order[idx], orgState.order[idx + 1]];
        renderCollRows();
      });
      tbody.appendChild(tr);
    });
  }

  const collFilterEl = $('#coll-filter');
  if (collFilterEl) collFilterEl.addEventListener('input', renderCollRows);
  const adminTezAdd = $('#admin-tez-add');
  if (adminTezAdd) adminTezAdd.addEventListener('click', () => {
    if (!orgState) return;
    const inp = $('#admin-tez-input');
    const v = inp.value.trim();
    if (!v) return;
    if (!/^tz[123][1-9A-HJ-NP-Za-km-z]{33}$/.test(v)) { setStatus($('#org-status'), 'Enter a valid Tezos address.', 'err'); return; }
    if (!orgState.adminTezos.includes(v)) orgState.adminTezos.push(v);
    inp.value = '';
    renderAdminChips();
  });
  const adminEthAdd = $('#admin-eth-add');
  if (adminEthAdd) adminEthAdd.addEventListener('click', () => {
    if (!orgState) return;
    const inp = $('#admin-eth-input');
    const v = inp.value.trim().toLowerCase();
    if (!v) return;
    if (!/^0x[0-9a-f]{40}$/.test(v)) { setStatus($('#org-status'), 'Enter a valid Ethereum address.', 'err'); return; }
    if (!orgState.adminEth.includes(v)) orgState.adminEth.push(v);
    inp.value = '';
    renderAdminChips();
  });

  $('#org-save').addEventListener('click', async () => {
    if (!orgState) return;
    const status = $('#org-status');
    const btn = $('#org-save');
    const payload = {
      collection_order: orgState.order,
      collection_renames: orgState.renames,
      hidden_collections: Array.from(orgState.hidden),
      default_filter: {
        platform: $('#df-platform').value,
        collection: $('#df-collection').value,
        sort: $('#df-sort').value,
        sale: $('#df-sale').value === '1',
      },
      admin_tezos: orgState.adminTezos.slice(),
      admin_ethereum: orgState.adminEth.slice(),
    };
    btn.disabled = true;
    setStatus(status, 'Saving…');
    try {
      await postJSON('/api/organization', payload);
      await loadAdminConfig();
      setStatus(status, (adminCfg && adminCfg.backend === 'storyblok')
        ? 'Saved & published to Storyblok ✓ Live on the site within a minute.'
        : 'Saved ✓ The site uses this on next load.', 'ok');
      await loadOrganisation();
    } catch (err) {
      setStatus(status, String(err.message || err), 'err');
    } finally {
      btn.disabled = false;
    }
  });

  // ------------------------------------------------------------------ print
  async function loadPrint() {
    try {
      const [opts, orders, health] = await Promise.all([
        api('/api/print/options'),
        api('/api/print/orders').catch((e) => ({ ok: false, orders: [], error: String((e && e.message) || e), auth_required: /sign in/i.test(String((e && e.message) || '')) })),
        api('/api/health').catch(() => ({})),
      ]);
      const list = orders.orders || [];
      const mode = health.print_provider === 'prodigi' ? 'Prodigi (live)' : 'Studio requests (lab not connected)';
      $('#print-kpis').innerHTML =
        '<div class="adm-kpi"><span>Provider</span><b style="font-size:14px">' + esc(mode) + '</b></div>' +
        '<div class="adm-kpi"><span>Requests logged</span><b>' + list.length + '</b></div>' +
        '<div class="adm-kpi"><span>Currency</span><b style="font-size:16px">' + esc(opts.currency || 'USD') + '</b></div>' +
        '<div class="adm-kpi"><span>Sizes</span><b>' + (opts.sizes || []).length + '</b></div>';

      let html = '<table class="adm-table"><thead><tr><th>Size</th><th>Base</th><th>Papers (add-on)</th><th>Prodigi SKU</th></tr></thead><tbody>';
      (opts.sizes || []).forEach((s) => {
        const sku = s.prodigi_sku ? Object.values(s.prodigi_sku).filter((v, i, a) => a.indexOf(v) === i).join(', ') : '—';
        html += '<tr><td>' + esc(s.label) + '</td><td>$' + esc(s.base) + '</td><td>' + (opts.papers || []).map((p) => esc(p.id) + (p.add ? ' +$' + esc(p.add) : '')).join(' · ') + '</td><td style="font-size:11px;opacity:.65">' + esc(sku) + '</td></tr>';
      });
      html += '</tbody></table>';
      html += '<p class="adm-note">Shipping: ' + (opts.countries || []).map((c) => esc(c.code) + ' $' + esc(c.shipping)).join(' · ') + '. Edit prices, sizes, countries and SKUs in <code>data/print_products.json</code>.</p>';
      $('#print-sheet').innerHTML = html;

      if (orders.ok === false) {
        $('#print-orders').innerHTML = '<p class="adm-note" style="margin:0">' + (orders.auth_required
          ? 'Sign in with an admin wallet above to view print orders saved in Storyblok.'
          : 'Print orders could not be loaded: ' + esc(orders.error || 'unknown error')) + '</p>';
      } else if (!list.length) {
        $('#print-orders').innerHTML = '<p class="adm-note" style="margin:0">No print requests yet. They appear here when someone completes the print order dialog on the site' + (orders.storage === 'storyblok' ? ' (saved in the Storyblok draft story <code>print-orders</code>).' : '.') + '</p>';
      } else {
        let rows = '<table class="adm-table"><thead><tr><th>Reference</th><th>Artwork</th><th>Spec</th><th>Ship to</th><th>Total</th><th>Mode</th><th>When</th></tr></thead><tbody>';
        list.forEach((o) => {
          rows += '<tr><td style="font-family:monospace;font-size:11px">' + esc(o.order_id) + '</td><td>' + esc(o.artwork) + '</td><td>' + esc(o.size_label) + '<br><span style="opacity:.55">' + esc(o.paper_label) + ' ×' + esc(o.qty) + '</span></td><td>' + esc((o.customer || {}).name || '') + '<br><span style="opacity:.55">' + esc((o.customer || {}).city || '') + ' ' + esc(o.customer ? o.customer.country : '') + '</span></td><td>$' + esc(o.total) + '</td><td><span class="adm-tag">' + esc(o.mode || 'studio') + '</span></td><td style="opacity:.55;font-size:11px">' + esc(String(o.created_at || '').replace('T', ' ').slice(0, 16)) + '</td></tr>';
        });
        rows += '</tbody></table>';
        $('#print-orders').innerHTML = rows;
      }
    } catch (err) {
      $('#print-orders').innerHTML = '<p class="adm-status err">' + esc(String(err.message || err)) + '</p>';
    }
  }

  // -------------------------------------------------------------- catalogue
  function renderHiddenItems(hidden) {
    const el = $('#cat-hidden');
    if (!el) return;
    if (!hidden || hidden.ok === false) {
      el.innerHTML = '<p class="adm-note" style="margin:0">' + esc((hidden && hidden.error) || 'Hidden items are not available.') + '</p>';
      return;
    }
    const items = hidden.items || [];
    const c = hidden.counts || {};
    if (!items.length) {
      el.innerHTML = '<p class="adm-note" style="margin:0">No hidden items. Works burned on-chain (0 owners) hide automatically, and “Hide from site” on a work hides it manually.</p>';
      return;
    }
    el.innerHTML =
      '<p class="adm-note" style="margin:0 0 8px">' + esc(String(c.total || items.length) + ' hidden · ' + String(c.burned || 0) + ' burned (0 owners)' + (c.manual ? ' · ' + c.manual + ' manually hidden' : '') + (c.manual_overlap ? ' · ' + c.manual_overlap + ' also on manual hide list' : '') + (c.hidden_collections ? ' · ' + c.hidden_collections + ' hidden collections' : '')) + '</p>' +
      '<div style="max-height:460px;overflow:auto;border:1px solid rgba(17,17,17,.1)">' +
      '<table class="adm-table"><thead><tr><th></th><th>Title</th><th>Collection</th><th>Reason</th><th>Owners</th></tr></thead><tbody>' +
      items.map((it) => {
        const rowAttrs = it.url
          ? ' data-hid-url="' + esc(it.url) + '" tabindex="0" role="link" title="Open on ' + esc(it.platform === 'transient' ? 'transient.xyz' : 'objkt.com') + '"'
          : '';
        return '<tr' + rowAttrs + '>' +
          '<td style="width:42px">' + (it.thumb ? '<img src="' + esc(it.thumb) + '" alt="" loading="lazy" style="width:34px;height:34px;object-fit:cover;display:block">' : '') + '</td>' +
          '<td><b>' + esc(it.name || '(untitled)') + (it.url ? ' <span aria-hidden="true" style="opacity:.45;font-weight:400">↗</span>' : '') + '</b><div class="adm-slug" style="padding:0">' + esc(it.uid) + (it.platform ? ' · ' + esc(it.platform) : '') + '</div></td>' +
          '<td>' + esc(it.collection || '—') + '</td>' +
          '<td>' + (it.burned ? '<span class="adm-hid-tag burned">Burned · 0 owners</span>' : '<span class="adm-hid-tag">Hidden manually</span>') +
            (it.manual && !it.burned ? '<button type="button" class="adm-btn alt" data-hidden-show="' + esc(it.uid) + '">Show again</button>' : '') + '</td>' +
          '<td>' + esc(it.owners == null ? '—' : it.owners) + '</td>' +
        '</tr>';
      }).join('') +
      '</tbody></table></div>';
    const openRow = (row) => {
      if (row && row.dataset.hidUrl) window.open(row.dataset.hidUrl, '_blank', 'noopener');
    };
    el.querySelectorAll('tr[data-hid-url]').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('button, a')) return;
        openRow(row);
      });
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openRow(row);
        }
      });
    });
    el.querySelectorAll('button[data-hidden-show]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        await postJSON('/api/organization', { action: 'unhide_work', uid: b.dataset.hiddenShow });
        await loadCatalogue();
        if (orgState) {
          orgState.hiddenWorks = (orgState.hiddenWorks || []).filter((u) => u !== b.dataset.hiddenShow);
          renderHiddenWorks();
        }
      } catch (err) {
        b.disabled = false;
        setStatus($('#refresh-status'), String((err && err.message) || err), 'err');
      }
    }));
  }

  async function loadCatalogue() {
    try {
      const [cat, health, hidden] = await Promise.all([
        api('/api/catalog'),
        api('/api/health'),
        api('/api/organization?hidden=1').catch((e) => ({ ok: false, error: String((e && e.message) || e), items: [], counts: {} })),
      ]);
      const meta = cat.meta || {};
      const t = meta.totals || {};
      const hc = (hidden && hidden.counts) || {};
      $('#cat-kpis').innerHTML =
        '<div class="adm-kpi"><span>Works</span><b>' + esc(t.works) + '</b></div>' +
        '<div class="adm-kpi"><span>For sale</span><b>' + esc(t.for_sale) + '</b></div>' +
        '<div class="adm-kpi"><span>Collections</span><b>' + esc(t.collections) + '</b></div>' +
        '<div class="adm-kpi"><span>Hidden</span><b>' + esc(hc.total == null ? '—' : hc.total) + '</b></div>' +
        '<div class="adm-kpi"><span>Missing images</span><b>' + esc(t.images_missing) + '</b></div>';
      const pl = meta.platforms || {};
      $('#cat-sources').innerHTML =
        '<table class="adm-table"><thead><tr><th>Platform</th><th>Works</th><th>For sale</th><th>Endpoint</th></tr></thead><tbody>' +
        '<tr><td>objkt.com (Tezos)</td><td>' + esc((pl.objkt || {}).count || 0) + '</td><td>' + esc((pl.objkt || {}).for_sale || 0) + '</td><td style="font-size:11px;opacity:.6">data.objkt.com/v3/graphql</td></tr>' +
        '<tr><td>transient.xyz (Ethereum)</td><td>' + esc((pl.transient || {}).count || 0) + '</td><td>' + esc((pl.transient || {}).for_sale || 0) + '</td><td style="font-size:11px;opacity:.6">api.transient.xyz/v1/catalog</td></tr>' +
        '</tbody></table>' +
        '<p class="adm-note">Catalogue built ' + esc(meta.generated_at || '—') + ' · print provider: ' + esc(health.print_provider || 'studio') + ' · Storyblok: ' + (health.storyblok ? 'connected' : 'not configured') + '.</p>';
      renderHiddenItems(hidden);
    } catch (err) {
      $('#cat-sources').innerHTML = '<p class="adm-status err">' + esc(String(err.message || err)) + '</p>';
    }
  }

  let refreshTimer = null;
  let refreshRequestedAt = 0;
  async function pollRefresh() {
    try {
      const st = await api('/api/refresh');
      const status = $('#refresh-status');
      const log = $('#refresh-log');
      if (st.running) {
        setStatus(status, (st.note || 'Re-scanning sources…') + (st.started_at ? ' · started ' + String(st.started_at || '').replace('T', ' ').slice(11, 19) + ' UTC' : ''));
        if (st.url) { log.hidden = false; log.innerHTML = '<a href="' + esc(st.url) + '" target="_blank" rel="noopener">Follow the rescan on GitHub Actions ↗</a>'; }
        $('#refresh-btn').disabled = true;
        refreshTimer = setTimeout(pollRefresh, 4000);
        return;
      }
      if (st.finished_at) {
        refreshRequestedAt = 0;
        $('#refresh-btn').disabled = false;
        if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; }
        if (st.error) setStatus(status, 'Failed: ' + st.error, 'err');
        else setStatus(status, 'Done ✓ finished ' + String(st.finished_at).replace('T', ' ').slice(11, 19) + ' UTC', 'ok');
        if (st.url) { log.hidden = false; log.innerHTML = '<a href="' + esc(st.url) + '" target="_blank" rel="noopener">View the GitHub Actions run ↗</a>'; }
        else if (st.log) { log.hidden = false; log.textContent = st.log; }
        loadCatalogue();
        return;
      }
      if (refreshRequestedAt && Date.now() - refreshRequestedAt < 240000) {
        setStatus(status, st.configured === false ? (st.message || '') : 'Waiting for the GitHub Actions rescan to start…');
        $('#refresh-btn').disabled = true;
        refreshTimer = setTimeout(pollRefresh, 4000);
        return;
      }
      $('#refresh-btn').disabled = false;
      if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; }
      if (st.configured === false && st.message) setStatus(status, st.message);
    } catch (err) {
      refreshRequestedAt = 0;
      $('#refresh-btn').disabled = false;
      setStatus($('#refresh-status'), String(err.message || err), 'err');
    }
  }

  $('#refresh-btn').addEventListener('click', async () => {
    const status = $('#refresh-status');
    setStatus(status, 'Starting…');
    try {
      const res = await postJSON('/api/refresh', {});
      refreshRequestedAt = Date.now();
      if (res.note) setStatus(status, res.note);
      pollRefresh();
    } catch (err) {
      setStatus(status, String(err.message || err), 'err');
    }
  });

  // -------------------------------------------------------------- highlights
  let hlState = { list: [], edit: null };

  function hlEmpty() {
    return { slug: '', title: '', date: '', short: '', description: '', photos: [], quotes: [], links: [] };
  }

  function toggleHighlightsLock() {
    const c = adminCfg || {};
    const editable = canEdit();
    const locked = $('#hl-locked');
    const editor = $('#hl-editor');
    if (editor) editor.hidden = !editable;
    if (locked) {
      locked.hidden = editable;
      if (!editable) {
        locked.innerHTML = c.backend === 'storyblok'
          ? (c.editing ? 'Sign in above to edit highlights.' : 'Highlights are managed in Storyblok.') +
            (c.storyblok_editor ? ' <a class="adm-link" href="' + esc(c.storyblok_editor) + '" target="_blank" rel="noopener">Open Storyblok editor ↗</a>' : '')
          : 'This deployment is read-only — set STORYBLOK_TOKEN to manage content in Storyblok.';
      }
    }
    return editable;
  }

  async function loadHighlights() {
    if (!toggleHighlightsLock()) return;
    try {
      const data = await api('/api/organization');
      const org = data.organization || {};
      hlState.list = JSON.parse(JSON.stringify(org.highlights || []));
      if (hlState.edit != null && hlState.edit >= hlState.list.length) hlState.edit = null;
      renderHlList();
      renderHlForm();
    } catch (err) {
      setStatus($('#hl-status'), String((err && err.message) || err), 'err');
    }
  }

  function renderHlList() {
    const el = $('#hl-list');
    if (!el) return;
    if (!hlState.list.length) {
      el.innerHTML = '<p class="adm-note" style="margin:0">No highlights yet. Add awards, selections or milestones to feature them on the site.</p>';
      return;
    }
    el.innerHTML = hlState.list.map((h, i) =>
      '<div class="hl-adm-row' + (hlState.edit === i ? ' on' : '') + '">' +
        '<div class="hl-adm-info"><b>' + esc(h.title || '(untitled)') + '</b>' +
          '<div class="adm-slug" style="padding:0">' + esc(h.slug || 'slug from title') + (h.date ? ' · ' + esc(h.date) : '') + '</div></div>' +
        '<div class="hl-adm-btns">' +
          '<button type="button" class="adm-order-btn" data-hl-up="' + i + '"' + (i === 0 ? ' disabled' : '') + ' aria-label="Move up">↑</button>' +
          '<button type="button" class="adm-order-btn" data-hl-down="' + i + '"' + (i === hlState.list.length - 1 ? ' disabled' : '') + ' aria-label="Move down">↓</button>' +
          '<button type="button" class="adm-btn alt" data-hl-edit="' + i + '">Edit</button>' +
          '<button type="button" class="adm-x" data-hl-del="' + i + '" aria-label="Remove highlight">×</button>' +
        '</div>' +
      '</div>').join('');
  }

  function hlTrRead(h, lang) {
    const t = h.translations && typeof h.translations === 'object' ? h.translations[lang] : null;
    return t && typeof t === 'object' ? t : {};
  }
  function hlTrLang(h, lang) {
    if (!h.translations || typeof h.translations !== 'object' || Array.isArray(h.translations)) h.translations = {};
    let x = h.translations[lang];
    if (!x || typeof x !== 'object' || Array.isArray(x)) x = h.translations[lang] = {};
    ['title', 'date', 'short', 'description'].forEach((f) => { if (typeof x[f] !== 'string') x[f] = ''; });
    ['photos', 'videos', 'quotes', 'links'].forEach((k) => { if (!Array.isArray(x[k])) x[k] = []; });
    return x;
  }
  function hlTrEntry(arr, idx, shape) {
    while (arr.length <= idx) arr.push(shape === 'quote' ? { text: '', attribution: '' } : shape === 'link' ? { label: '' } : { caption: '' });
    if (!arr[idx] || typeof arr[idx] !== 'object') arr[idx] = shape === 'quote' ? { text: '', attribution: '' } : shape === 'link' ? { label: '' } : { caption: '' };
    return arr[idx];
  }
  function hlTrSyncArray(h, kind, action, idx) {
    if (!h.translations || typeof h.translations !== 'object') return;
    ['ko', 'fa'].forEach((lang) => {
      const tr = h.translations[lang];
      if (!tr || !Array.isArray(tr[kind])) return;
      if (action === 'add') {
        while (tr[kind].length < idx) tr[kind].push({});
        tr[kind].splice(idx, 0, {});
      } else if (action === 'del' && idx < tr[kind].length) {
        tr[kind].splice(idx, 1);
      }
    });
  }
  function hlTrSection(h, lang, label) {
    const tr = hlTrRead(h, lang);
    const capAt = (kind, i) => {
      const arr = Array.isArray(tr[kind]) ? tr[kind] : [];
      const ent = arr[i];
      if (!ent) return '';
      return kind === 'quotes' ? (ent.text || '') : kind === 'links' ? (ent.label || '') : (ent.caption || '');
    };
    const attrAt = (i) => {
      const arr = Array.isArray(tr.quotes) ? tr.quotes : [];
      return (arr[i] && arr[i].attribution) || '';
    };
    const field = (f, labelText, wide, ta) => {
      const val = esc(tr[f] || '');
      const input = ta
        ? '<textarea data-tr-field="' + f + '" data-tr-lang="' + lang + '" style="min-height:' + (f === 'description' ? 110 : 56) + 'px">' + val + '</textarea>'
        : '<input type="text" data-tr-field="' + f + '" data-tr-lang="' + lang + '" value="' + val + '">';
      return '<div class="adm-field' + (wide ? ' wide' : '') + '"><label>' + labelText + '</label>' + input + '</div>';
    };
    let html = '<details class="hl-adm-tr"><summary>' + esc(label) + '</summary>' +
      '<p class="adm-note" style="margin:0 0 10px">Translations — leave blank to fall back to English.</p>' +
      '<div class="adm-grid">' +
        field('title', 'Title', true, false) +
        field('date', 'Date', false, false) +
        field('short', 'Short version (bright floating block on the wall)', true, true) +
        field('description', 'Description', true, true) +
      '</div>';
    if (h.photos.length) {
      html += '<div class="adm-field" style="margin-top:12px"><label>Photo captions</label>' +
        h.photos.map((p, pi) =>
          '<div class="hl-adm-tr-row"><span class="hl-adm-tr-ref">Photo ' + (pi + 1) + ' — ' + esc((p.caption || p.url || '').slice(0, 70)) + '</span>' +
          '<input type="text" data-tr="photos" data-tr-lang="' + lang + '" data-tr-idx="' + pi + '" data-tr-key="caption" value="' + esc(capAt('photos', pi)) + '" placeholder="Caption (optional)"></div>'
        ).join('') + '</div>';
    }
    if (h.videos.length) {
      html += '<div class="adm-field" style="margin-top:12px"><label>Video captions</label>' +
        h.videos.map((v, vi) =>
          '<div class="hl-adm-tr-row"><span class="hl-adm-tr-ref">Video ' + (vi + 1) + ' — ' + esc((v.caption || v.url || '').slice(0, 70)) + '</span>' +
          '<input type="text" data-tr="videos" data-tr-lang="' + lang + '" data-tr-idx="' + vi + '" data-tr-key="caption" value="' + esc(capAt('videos', vi)) + '" placeholder="Caption (optional)"></div>'
        ).join('') + '</div>';
    }
    if (h.quotes.length) {
      html += '<div class="adm-field" style="margin-top:12px"><label>Quotes</label>' +
        h.quotes.map((qt, qi) =>
          '<div class="hl-adm-tr-quote"><span class="hl-adm-tr-ref">Quote ' + (qi + 1) + ' — ' + esc((qt.text || '').slice(0, 80)) + '</span>' +
          '<textarea data-tr="quotes" data-tr-lang="' + lang + '" data-tr-idx="' + qi + '" data-tr-key="text" placeholder="Quote / testimonial / selected comment">' + esc(capAt('quotes', qi)) + '</textarea>' +
          '<input type="text" data-tr="quotes" data-tr-lang="' + lang + '" data-tr-idx="' + qi + '" data-tr-key="attribution" value="' + esc(attrAt(qi)) + '" placeholder="Attribution (optional)"></div>'
        ).join('') + '</div>';
    }
    if (h.links.length) {
      html += '<div class="adm-field" style="margin-top:12px"><label>Link labels</label>' +
        h.links.map((l, li) =>
          '<div class="hl-adm-tr-row"><span class="hl-adm-tr-ref">Link ' + (li + 1) + ' — ' + esc((l.label || l.url || '').slice(0, 70)) + '</span>' +
          '<input type="text" data-tr="links" data-tr-lang="' + lang + '" data-tr-idx="' + li + '" data-tr-key="label" value="' + esc(capAt('links', li)) + '" placeholder="Label (e.g. View artwork)"></div>'
        ).join('') + '</div>';
    }
    html += '</details>';
    return html;
  }

  function renderHlForm() {
    const wrap = $('#hl-form-wrap');
    if (!wrap) return;
    if (hlState.edit == null || !hlState.list[hlState.edit]) { wrap.innerHTML = ''; return; }
    const i = hlState.edit;
    const h = hlState.list[i];
    h.photos = h.photos || [];
    h.videos = h.videos || [];
    h.quotes = h.quotes || [];
    h.links = h.links || [];
    const photos = h.photos.map((p, pi) =>
      '<div class="hl-adm-photo" data-pi="' + pi + '">' +
        (p.url ? '<img class="hl-adm-photo-thumb" src="' + esc(p.url) + '" alt="">' : '<div class="hl-adm-photo-thumb">No photo</div>') +
        '<div class="hl-adm-photo-fields">' +
          '<div class="adm-row">' +
            '<input type="url" class="url" data-pf="url" data-pi="' + pi + '" value="' + esc(p.url || '') + '" placeholder="Paste an image URL or upload →" spellcheck="false">' +
            '<label class="adm-btn alt hl-adm-upload">Upload<input type="file" accept="image/jpeg,image/png,image/webp" data-hl-upload="' + pi + '" hidden></label>' +
            '<button type="button" class="adm-x" data-hl-pdel="' + pi + '" aria-label="Remove photo">×</button>' +
          '</div>' +
          '<input type="text" data-pf="caption" data-pi="' + pi + '" value="' + esc(p.caption || '') + '" placeholder="Caption (optional)">' +
        '</div>' +
      '</div>').join('');
    const videos = h.videos.map((v, vi) =>
      '<div class="hl-adm-photo" data-vi="' + vi + '">' +
        '<div class="hl-adm-photo-thumb">' + (v.url ? 'Video' : 'No video') + '</div>' +
        '<div class="hl-adm-photo-fields">' +
          '<div class="adm-row">' +
            '<input type="url" class="url" data-vf="url" data-vi="' + vi + '" value="' + esc(v.url || '') + '" placeholder="Paste an MP4 URL or upload (under 3 MB) →" spellcheck="false">' +
            '<label class="adm-btn alt hl-adm-upload">Upload<input type="file" accept="video/mp4" data-hl-vupload="' + vi + '" hidden></label>' +
            '<button type="button" class="adm-x" data-hl-vdel="' + vi + '" aria-label="Remove video">×</button>' +
          '</div>' +
          '<input type="text" data-vf="caption" data-vi="' + vi + '" value="' + esc(v.caption || '') + '" placeholder="Caption (optional)">' +
        '</div>' +
      '</div>').join('');
    const quotes = h.quotes.map((qt, qi) =>
      '<div class="hl-adm-quote" data-qi="' + qi + '">' +
        '<textarea data-qf="text" data-qi="' + qi + '" placeholder="Quote / testimonial / selected comment">' + esc(qt.text || '') + '</textarea>' +
        '<input type="text" data-qf="attribution" data-qi="' + qi + '" value="' + esc(qt.attribution || '') + '" placeholder="Attribution (optional)">' +
        '<button type="button" class="adm-x" data-hl-qdel="' + qi + '" aria-label="Remove quote">×</button>' +
      '</div>').join('');
    const links = h.links.map((l, li) =>
      '<div class="hl-adm-link" data-li="' + li + '">' +
        '<input type="text" data-lf="label" data-li="' + li + '" value="' + esc(l.label || '') + '" placeholder="Label (e.g. View artwork)">' +
        '<input type="url" data-lf="url" data-li="' + li + '" value="' + esc(l.url || '') + '" placeholder="https://…" spellcheck="false">' +
        '<button type="button" class="adm-x" data-hl-ldel="' + li + '" aria-label="Remove link">×</button>' +
      '</div>').join('');
    wrap.innerHTML =
      '<div class="adm-card hl-adm-form">' +
        '<h3>Editing: ' + esc(h.title || '(untitled highlight)') + '</h3>' +
        '<div class="adm-grid">' +
          '<div class="adm-field wide"><label for="hlf-title">Title</label><input id="hlf-title" type="text" value="' + esc(h.title || '') + '" placeholder="e.g. NFT NYC — Selected Artist"></div>' +
          '<div class="adm-field"><label for="hlf-date">Date</label><input id="hlf-date" type="text" value="' + esc(h.date || '') + '" placeholder="2024 / November 2026"></div>' +
          '<div class="adm-field"><label for="hlf-slug">Slug (optional — from title)</label><input id="hlf-slug" type="text" value="' + esc(h.slug || '') + '" placeholder="auto" spellcheck="false"></div>' +
          '<div class="adm-field wide"><label for="hlf-short">Short version (bright floating block on the wall)</label><textarea id="hlf-short" style="min-height:64px" placeholder="One or two lines — e.g. Selected artist for the 2024 edition.">' + esc(h.short || '') + '</textarea></div>' +
          '<div class="adm-field wide"><label for="hlf-desc">Description</label><textarea id="hlf-desc" style="min-height:130px" placeholder="Full story. Blank line between paragraphs.">' + esc(h.description || '') + '</textarea></div>' +
        '</div>' +
        '<div class="adm-field" style="margin-top:16px"><label>Photos</label><div id="hlf-photos">' + (photos || '<p class="adm-note" style="margin:0 0 8px">No photos yet.</p>') + '</div>' +
          '<div><button type="button" class="adm-btn alt" id="hlf-add-photo">Add photo</button></div></div>' +
        '<div class="adm-field" style="margin-top:16px"><label>Videos</label><div id="hlf-videos">' + (videos || '<p class="adm-note" style="margin:0 0 8px">No videos yet.</p>') + '</div>' +
          '<div><button type="button" class="adm-btn alt" id="hlf-add-video">Add video</button></div></div>' +
        '<div class="adm-field" style="margin-top:16px"><label>Testimonials / quotes / selected comments</label><div id="hlf-quotes">' + (quotes || '<p class="adm-note" style="margin:0 0 8px">No quotes yet.</p>') + '</div>' +
          '<div><button type="button" class="adm-btn alt" id="hlf-add-quote">Add quote</button></div></div>' +
        '<div class="adm-field" style="margin-top:16px"><label>Links</label><div id="hlf-links">' + (links || '<p class="adm-note" style="margin:0 0 8px">No links yet.</p>') + '</div>' +
          '<div><button type="button" class="adm-btn alt" id="hlf-add-link">Add link</button></div></div>' +
        '<div class="adm-field" style="margin-top:18px"><label>Translations (optional)</label>' +
          hlTrSection(h, 'ko', '한국어 · Korean') +
          hlTrSection(h, 'fa', 'فارسی · Farsi') +
        '</div>' +
        '<div class="adm-actions"><button type="button" class="adm-btn alt" id="hlf-done">Done editing</button></div>' +
      '</div>';
  }

  function hlCompress(file) {
    return new Promise((resolve, reject) => {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type || '')) { reject(new Error('Use a JPG, PNG or WebP image.')); return; }
      const fr = new FileReader();
      fr.onerror = () => reject(new Error('Could not read the file.'));
      fr.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Unsupported image file.'));
        img.onload = () => {
          const maxDim = 1800;
          const sc = Math.min(1, maxDim / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * sc));
          const h = Math.max(1, Math.round(img.height * sc));
          const cv = document.createElement('canvas');
          cv.width = w; cv.height = h;
          const ctx = cv.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          let q = 0.84;
          let out = cv.toDataURL('image/jpeg', q);
          while (out.length > 3.4 * 1024 * 1024 && q > 0.42) { q -= 0.09; out = cv.toDataURL('image/jpeg', q); }
          if (out.length > 3.4 * 1024 * 1024) reject(new Error('Image is too large even after compression.'));
          else resolve(out);
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  async function hlUpload(file, pi) {
    const h = hlState.list[hlState.edit];
    if (!h || !h.photos[pi]) return;
    const st = $('#hl-status');
    setStatus(st, 'Uploading photo…');
    try {
      const dataUrl = await hlCompress(file);
      const res = await postJSON('/api/organization', {
        action: 'upload_asset',
        filename: file.name || ('highlight-' + (h.slug || 'photo')),
        data_url: dataUrl,
      });
      if (!res.url) throw new Error('Upload returned no image URL.');
      h.photos[pi].url = res.url;
      renderHlForm();
      setStatus(st, 'Photo uploaded ✓ — press Save highlights to publish', 'ok');
    } catch (err) {
      setStatus(st, String((err && err.message) || err), 'err');
    }
  }

  async function hlUploadVideo(file, vi) {
    const h = hlState.list[hlState.edit];
    if (!h || !h.videos[vi]) return;
    const st = $('#hl-status');
    if (!/^video\/(mp4|webm|quicktime)$/.test(file.type || '')) { setStatus(st, 'Use an MP4 video.', 'err'); return; }
    if (file.size > 2.6 * 1024 * 1024) { setStatus(st, 'Video is larger than 2.6 MB — paste a hosted video URL instead.', 'err'); return; }
    setStatus(st, 'Uploading video…');
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onerror = () => reject(new Error('Could not read the video file.'));
        fr.onload = () => resolve(fr.result);
        fr.readAsDataURL(file);
      });
      const res = await postJSON('/api/organization', {
        action: 'upload_asset',
        filename: file.name || ('highlight-' + (h.slug || 'video') + '.mp4'),
        data_url: dataUrl,
      });
      if (!res.url) throw new Error('Upload returned no video URL.');
      h.videos[vi].url = res.url;
      renderHlForm();
      setStatus(st, 'Video uploaded ✓ — press Save highlights to publish', 'ok');
    } catch (err) {
      setStatus(st, String((err && err.message) || err), 'err');
    }
  }

  function hlMove(i, dir) {
    const j = i + dir;
    if (j < 0 || j >= hlState.list.length) return;
    const tmp = hlState.list[i];
    hlState.list[i] = hlState.list[j];
    hlState.list[j] = tmp;
    if (hlState.edit === i) hlState.edit = j;
    else if (hlState.edit === j) hlState.edit = i;
    renderHlList();
    renderHlForm();
  }

  async function saveHighlights() {
    const btn = $('#hl-save');
    const st = $('#hl-status');
    for (let i = 0; i < hlState.list.length; i++) {
      if (!String(hlState.list[i].title || '').trim()) {
        hlState.edit = i;
        renderHlList();
        renderHlForm();
        setStatus(st, 'Every highlight needs a title (row ' + (i + 1) + ').', 'err');
        return;
      }
    }
    if (btn) btn.disabled = true;
    setStatus(st, 'Saving…');
    try {
      const res = await postJSON('/api/organization', { highlights: hlState.list });
      hlState.list = JSON.parse(JSON.stringify(res.highlights || []));
      renderHlList();
      renderHlForm();
      const n = hlState.list.length;
      setStatus(st, 'Saved ✓ ' + (n === 1 ? '1 highlight' : n + ' highlights') + ' — live on the Highlights page and wall', 'ok');
    } catch (err) {
      setStatus(st, String((err && err.message) || err), 'err');
    }
    if (btn) btn.disabled = false;
  }

  function bindHighlightsAdmin() {
    const listEl = $('#hl-list');
    if (listEl) listEl.addEventListener('click', (e) => {
      const t = e.target.closest && e.target.closest('button');
      if (!t) return;
      if (t.dataset.hlEdit != null) { hlState.edit = Number(t.dataset.hlEdit); renderHlList(); renderHlForm(); }
      else if (t.dataset.hlDel != null) {
        const i = Number(t.dataset.hlDel);
        hlState.list.splice(i, 1);
        if (hlState.edit === i) hlState.edit = null;
        else if (hlState.edit != null && hlState.edit > i) hlState.edit -= 1;
        renderHlList(); renderHlForm();
        setStatus($('#hl-status'), 'Removed — press Save highlights to apply', '');
      }
      else if (t.dataset.hlUp != null) hlMove(Number(t.dataset.hlUp), -1);
      else if (t.dataset.hlDown != null) hlMove(Number(t.dataset.hlDown), 1);
    });
    const addBtn = $('#hl-add');
    if (addBtn) addBtn.addEventListener('click', () => {
      hlState.list.push(hlEmpty());
      hlState.edit = hlState.list.length - 1;
      renderHlList(); renderHlForm();
      const t = $('#hlf-title'); if (t) t.focus();
    });
    const saveBtn = $('#hl-save');
    if (saveBtn) saveBtn.addEventListener('click', saveHighlights);

    const wrap = $('#hl-form-wrap');
    if (!wrap) return;
    wrap.addEventListener('input', (e) => {
      const h = hlState.list[hlState.edit];
      if (!h || !e.target) return;
      const id = e.target.id;
      if (id === 'hlf-title') h.title = e.target.value;
      else if (id === 'hlf-date') h.date = e.target.value;
      else if (id === 'hlf-slug') h.slug = e.target.value;
      else if (id === 'hlf-short') h.short = e.target.value;
      else if (id === 'hlf-desc') h.description = e.target.value;
      else if (e.target.dataset.pf && e.target.dataset.pi != null) {
        const p = h.photos[Number(e.target.dataset.pi)];
        if (p) p[e.target.dataset.pf] = e.target.value;
      } else if (e.target.dataset.qf && e.target.dataset.qi != null) {
        const q = h.quotes[Number(e.target.dataset.qi)];
        if (q) q[e.target.dataset.qf] = e.target.value;
      } else if (e.target.dataset.lf && e.target.dataset.li != null) {
        const l = h.links[Number(e.target.dataset.li)];
        if (l) l[e.target.dataset.lf] = e.target.value;
      } else if (e.target.dataset.vf && e.target.dataset.vi != null) {
        const v = h.videos[Number(e.target.dataset.vi)];
        if (v) v[e.target.dataset.vf] = e.target.value;
      } else if (e.target.dataset.trField && e.target.dataset.trLang) {
        const tr = hlTrLang(h, e.target.dataset.trLang);
        tr[e.target.dataset.trField] = e.target.value;
      } else if (e.target.dataset.tr && e.target.dataset.trLang && e.target.dataset.trIdx != null && e.target.dataset.trKey) {
        const tr = hlTrLang(h, e.target.dataset.trLang);
        const kind = e.target.dataset.tr, idx = Number(e.target.dataset.trIdx);
        const shape = kind === 'quotes' ? 'quote' : kind === 'links' ? 'link' : 'caption';
        const ent = hlTrEntry(tr[kind], idx, shape);
        ent[e.target.dataset.trKey] = e.target.value;
      }
    });
    wrap.addEventListener('click', (e) => {
      const h = hlState.list[hlState.edit];
      if (!h) return;
      const t = e.target.closest && e.target.closest('button');
      if (t) {
        if (t.id === 'hlf-add-photo') { hlTrSyncArray(h, 'photos', 'add', h.photos.length); h.photos.push({ url: '', caption: '' }); renderHlForm(); }
        else if (t.id === 'hlf-add-video') { hlTrSyncArray(h, 'videos', 'add', h.videos.length); h.videos.push({ url: '', caption: '' }); renderHlForm(); }
        else if (t.dataset.hlVdel != null) { const idx = Number(t.dataset.hlVdel); hlTrSyncArray(h, 'videos', 'del', idx); h.videos.splice(idx, 1); renderHlForm(); }
        else if (t.id === 'hlf-add-quote') { hlTrSyncArray(h, 'quotes', 'add', h.quotes.length); h.quotes.push({ text: '', attribution: '' }); renderHlForm(); }
        else if (t.id === 'hlf-add-link') { hlTrSyncArray(h, 'links', 'add', h.links.length); h.links.push({ label: '', url: '' }); renderHlForm(); }
        else if (t.id === 'hlf-done') { hlState.edit = null; renderHlList(); renderHlForm(); }
        else if (t.dataset.hlPdel != null) { const idx = Number(t.dataset.hlPdel); hlTrSyncArray(h, 'photos', 'del', idx); h.photos.splice(idx, 1); renderHlForm(); }
        else if (t.dataset.hlQdel != null) { const idx = Number(t.dataset.hlQdel); hlTrSyncArray(h, 'quotes', 'del', idx); h.quotes.splice(idx, 1); renderHlForm(); }
        else if (t.dataset.hlLdel != null) { const idx = Number(t.dataset.hlLdel); hlTrSyncArray(h, 'links', 'del', idx); h.links.splice(idx, 1); renderHlForm(); }
      }
    });
    wrap.addEventListener('change', (e) => {
      const t = e.target;
      if (t && t.dataset && t.dataset.hlUpload != null && t.files && t.files[0]) {
        hlUpload(t.files[0], Number(t.dataset.hlUpload));
        t.value = '';
      } else if (t && t.dataset && t.dataset.hlVupload != null && t.files && t.files[0]) {
        hlUploadVideo(t.files[0], Number(t.dataset.hlVupload));
        t.value = '';
      }
    });
  }
  bindHighlightsAdmin();

  // --------------------------------------------------------------------- boot
  async function boot() {
    await loadAdminConfig();
    try {
      await loadAbout();
    } catch (err) {
      $('#about-source').textContent = 'Could not load About content: ' + (err.message || err);
    }
    showTab((location.hash || '#about').slice(1));
    try {
      if (adminCfg && adminCfg.backend === 'storyblok' && adminCfg.editing && !adminCfg.authed &&
          localStorage.getItem('beacon:active-account')) {
        ensureWallet();
      }
    } catch (e) { /* ignore */ }
  }
  boot();
})();
