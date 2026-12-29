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
  const TABS = ['about', 'organisation', 'print', 'catalogue'];
  let adminCfg = null;
  let currentTab = 'about';
  const shortAddr = (a) => (a && a.length > 12 ? a.slice(0, 6) + '…' + a.slice(-4) : a || '');
  const isLocked = () => !!(adminCfg && adminCfg.auth_required && !adminCfg.authed);

  function applyVisibility() {
    const locked = isLocked();
    TABS.forEach((t) => { $('#tab-' + t).hidden = locked || t !== currentTab; });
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
    if (isLocked()) return;
    if (name === 'print') loadPrint();
    if (name === 'catalogue') loadCatalogue();
    if (name === 'organisation') loadOrganisation();
  }

  async function loadAdminConfig() {
    try { adminCfg = await api('/api/admin/config'); }
    catch (e) {
      adminCfg = { backend: 'local', writable: true, auth_required: false, authed: true, tezos: [], ethereum: [] };
    }
    renderSession();
    return adminCfg;
  }

  function renderSession() {
    const c = adminCfg || {};
    const el = $('#adm-session');
    const backendLabel = c.backend === 'github'
      ? 'GitHub commits → ' + (c.repo || 'repo')
      : c.backend === 'readonly'
        ? 'Read-only (no storage configured on this deployment)'
        : 'Local files (data/*.json)';
    const parts = ['Storage: <b>' + esc(backendLabel) + '</b>'];
    if (c.storyblok) parts.push('About: <b>Storyblok</b>');
    if (c.backend === 'github' && (!c.passcode_configured || !c.secret_configured)) {
      parts.push('<b style="color:#a11">Set ADMIN_PASSCODE and ADMIN_SECRET to enable saving</b>');
    }
    const editors = [];
    if ((c.tezos || []).length) editors.push('Tezos ' + c.tezos.map(shortAddr).join(', '));
    if ((c.ethereum || []).length) editors.push('EVM ' + c.ethereum.map(shortAddr).join(', '));
    if (editors.length) parts.push('Editor wallets: <b>' + esc(editors.join(' · ')) + '</b>');
    if (el) el.innerHTML = parts.join(' &nbsp;·&nbsp; ');

    const locked = isLocked();
    $('#adm-lock').hidden = !locked;
    $('#adm-logout').hidden = !(c.auth_required && c.authed);
    const orgBtn = $('#org-save');
    if (orgBtn) {
      orgBtn.disabled = !c.writable;
      orgBtn.title = c.writable ? '' : 'Read-only deployment — configure GitHub storage or edit locally.';
    }
    applyVisibility();
  }

  $('#adm-lock-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const status = $('#adm-lock-status');
    const btn = $('#adm-unlock');
    btn.disabled = true;
    setStatus(status, 'Unlocking…');
    try {
      await postJSON('/api/admin/login', { passcode: $('#adm-passcode').value });
      $('#adm-passcode').value = '';
      await loadAdminConfig();
      try { await loadAbout(); } catch (e) { /* ignore */ }
      showTab(currentTab);
      setStatus(status, 'Unlocked ✓', 'ok');
    } catch (err) {
      setStatus(status, String(err.message || err), 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('#adm-logout').addEventListener('click', async () => {
    try { await postJSON('/api/admin/logout', {}); } catch (e) { /* ignore */ }
    await loadAdminConfig();
    showTab('about');
  });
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

  async function loadAbout() {
    const data = await api('/api/about');
    aboutData = data;
    const src = $('#about-source');
    const editable = data.editable !== false && data.source !== 'storyblok';
    src.innerHTML = 'Source: <b>' + (data.source === 'storyblok' ? 'Storyblok' : 'local JSON (data/about.json)') + '</b>' +
      (data.updated_at ? ' · updated ' + esc(data.updated_at.replace('T', ' ').slice(0, 16)) + ' UTC' : '');
    $('#about-form').hidden = !editable;
    const locked = $('#about-locked');
    locked.hidden = editable;
    if (!editable) {
      locked.innerHTML = data.source === 'storyblok'
        ? '<h3>Managed in Storyblok</h3><p style="margin:0">About content is published from Storyblok. Edit the story in Storyblok and it appears here and on the site immediately (the server fetches the Content API on request). This editor is read-only while <code>STORYBLOK_TOKEN</code> is set.</p>'
        : '<h3>Read-only deployment</h3><p style="margin:0">Content cannot be saved on this hosted deployment (serverless functions have a read-only filesystem). Edit locally with the local server and redeploy, or connect Storyblok via <code>STORYBLOK_TOKEN</code>.</p>';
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
      const viaGithub = saved.saved === 'github';
      setStatus(status, viaGithub
        ? 'Saved ✓ Committed to GitHub — the live site updates after the next deploy (~1 min).'
        : 'Saved ✓ Visible on the site now.', 'ok');
      const src = $('#about-source');
      src.innerHTML = 'Source: <b>' + (viaGithub ? 'GitHub (data/about.json on ' + esc(saved.commit_branch || adminCfg && adminCfg.repo || 'repo') + ')' : 'local JSON (data/about.json)') + '</b>' +
        (saved.updated_at ? ' · updated ' + esc(saved.updated_at.replace('T', ' ').slice(0, 16)) + ' UTC' : '');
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
    orgState = { org, collections, order: collections.map((c) => c.slug), hidden: new Set(org.hidden_collections || []), renames: Object.assign({}, org.collection_renames || {}) };
    renderCollRows();

    const df = org.default_filter || {};
    $('#df-platform').value = df.platform || 'all';
    $('#df-sort').value = df.sort || 'newest';
    $('#df-sale').value = df.sale ? '1' : '0';
    const sel = $('#df-collection');
    sel.innerHTML = '<option value="all">All collections</option>' + collections.map((c) => '<option value="' + esc(c.slug) + '">' + esc(c.name) + ' (' + c.count + ')</option>').join('');
    sel.value = df.collection || 'all';
    if (!sel.value) sel.value = 'all';
  }

  function renderCollRows() {
    if (!orgState) return;
    const bySlug = new Map(orgState.collections.map((c) => [c.slug, c]));
    const tbody = $('#coll-rows');
    tbody.innerHTML = '';
    orgState.order.forEach((slug, idx) => {
      const c = bySlug.get(slug);
      if (!c) return;
      const tr = document.createElement('tr');
      const hidden = orgState.hidden.has(slug);
      tr.innerHTML =
        '<td><button class="adm-order-btn up" ' + (idx === 0 ? 'disabled' : '') + ' aria-label="Move up">↑</button> ' +
        '<button class="adm-order-btn down" ' + (idx === orgState.order.length - 1 ? 'disabled' : '') + ' aria-label="Move down">↓</button></td>' +
        '<td><input type="text" class="rename" value="' + esc(orgState.renames[slug] || c.name) + '" placeholder="' + esc(c.name) + '"></td>' +
        '<td style="opacity:.55">' + esc(slug) + '</td>' +
        '<td>' + c.count + '</td>' +
        '<td><input type="checkbox" class="visible" ' + (hidden ? '' : 'checked') + '></td>';
      tr.querySelector('.rename').addEventListener('input', (e) => {
        const v = e.target.value.trim();
        if (!v || v === c.name) delete orgState.renames[slug]; else orgState.renames[slug] = v;
      });
      tr.querySelector('.visible').addEventListener('change', (e) => {
        if (e.target.checked) orgState.hidden.delete(slug); else orgState.hidden.add(slug);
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
    };
    btn.disabled = true;
    setStatus(status, 'Saving…');
    try {
      const res = await postJSON('/api/organization', payload);
      const viaGithub = res && res.saved === 'github';
      setStatus(status, viaGithub
        ? 'Saved ✓ Committed to GitHub — the live site updates after the next deploy (~1 min).'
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
        api('/api/print/orders').catch(() => ({ orders: [] })),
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

      if (!list.length) {
        $('#print-orders').innerHTML = '<p class="adm-note" style="margin:0">No print requests yet. They appear here when someone completes the print order dialog on the site.</p>';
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
  async function loadCatalogue() {
    try {
      const [cat, health] = await Promise.all([api('/api/catalog'), api('/api/health')]);
      const meta = cat.meta || {};
      const t = meta.totals || {};
      $('#cat-kpis').innerHTML =
        '<div class="adm-kpi"><span>Works</span><b>' + esc(t.works) + '</b></div>' +
        '<div class="adm-kpi"><span>For sale</span><b>' + esc(t.for_sale) + '</b></div>' +
        '<div class="adm-kpi"><span>Collections</span><b>' + esc(t.collections) + '</b></div>' +
        '<div class="adm-kpi"><span>Missing images</span><b>' + esc(t.images_missing) + '</b></div>';
      const pl = meta.platforms || {};
      $('#cat-sources').innerHTML =
        '<table class="adm-table"><thead><tr><th>Platform</th><th>Works</th><th>For sale</th><th>Endpoint</th></tr></thead><tbody>' +
        '<tr><td>objkt.com (Tezos)</td><td>' + esc((pl.objkt || {}).count || 0) + '</td><td>' + esc((pl.objkt || {}).for_sale || 0) + '</td><td style="font-size:11px;opacity:.6">data.objkt.com/v3/graphql</td></tr>' +
        '<tr><td>transient.xyz (Ethereum)</td><td>' + esc((pl.transient || {}).count || 0) + '</td><td>' + esc((pl.transient || {}).for_sale || 0) + '</td><td style="font-size:11px;opacity:.6">api.transient.xyz/v1/catalog</td></tr>' +
        '</tbody></table>' +
        '<p class="adm-note">Catalogue built ' + esc(meta.generated_at || '—') + ' · print provider: ' + esc(health.print_provider || 'studio') + ' · Storyblok: ' + (health.storyblok ? 'connected' : 'not configured') + '.</p>';
    } catch (err) {
      $('#cat-sources').innerHTML = '<p class="adm-status err">' + esc(String(err.message || err)) + '</p>';
    }
  }

  let refreshTimer = null;
  async function pollRefresh() {
    try {
      const st = await api('/api/refresh');
      const status = $('#refresh-status');
      const log = $('#refresh-log');
      if (st.running) {
        setStatus(status, 'Re-scanning sources… started ' + String(st.started_at || '').replace('T', ' ').slice(11, 19) + ' UTC');
        $('#refresh-btn').disabled = true;
        refreshTimer = setTimeout(pollRefresh, 1500);
        return;
      }
      $('#refresh-btn').disabled = false;
      if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; }
      if (st.finished_at) {
        if (st.error) setStatus(status, 'Failed: ' + st.error, 'err');
        else setStatus(status, 'Done ✓ finished ' + String(st.finished_at).replace('T', ' ').slice(11, 19) + ' UTC', 'ok');
        if (st.log) { log.hidden = false; log.textContent = st.log; }
        loadCatalogue();
      }
    } catch (err) {
      $('#refresh-btn').disabled = false;
      setStatus($('#refresh-status'), String(err.message || err), 'err');
    }
  }

  $('#refresh-btn').addEventListener('click', async () => {
    const status = $('#refresh-status');
    setStatus(status, 'Starting…');
    try {
      await postJSON('/api/refresh', {});
      pollRefresh();
    } catch (err) {
      setStatus(status, String(err.message || err), 'err');
    }
  });

  // --------------------------------------------------------------------- boot
  async function boot() {
    await loadAdminConfig();
    try {
      await loadAbout();
    } catch (err) {
      $('#about-source').textContent = 'Could not load About content: ' + (err.message || err);
    }
    showTab((location.hash || '#about').slice(1));
  }
  boot();
})();
