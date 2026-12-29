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

  function applyVisibility() {
    TABS.forEach((t) => { $('#tab-' + t).hidden = t !== currentTab; });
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
    const editable = c.backend === 'local' && c.writable !== false;
    const editor = $('#org-editor');
    const ro = $('#org-readonly');
    if (editor) editor.hidden = !editable;
    if (ro) {
      ro.hidden = editable;
      if (!editable && !ro.dataset.filled) {
        ro.innerHTML = '<h3>Organisation is managed in Storyblok</h3><p class="adm-note" style="margin:0">Edit the <strong>organisation</strong> story in Storyblok space <strong>' +
          esc(c.storyblok_space || '') + '</strong> to control collection order, renames, hidden collections and the default filter.' +
          (c.storyblok_editor ? ' <a class="adm-link" href="' + esc(c.storyblok_editor) + '" target="_blank" rel="noopener">Open Storyblok editor ↗</a>' : '') + '</p>';
      }
    }
  }

  function renderSession() {
    const c = adminCfg || {};
    const el = $('#adm-session');
    const sourceLabel = c.backend === 'storyblok'
      ? 'Storyblok · space ' + (c.storyblok_space || '')
      : c.backend === 'local'
        ? 'Local files (data/*.json)'
        : 'Read-only bundled JSON — set STORYBLOK_TOKEN to manage content in Storyblok';
    const parts = ['Content: <b>' + esc(sourceLabel) + '</b>'];
    if (c.backend === 'storyblok' && c.storyblok_editor) {
      parts.push('<a class="adm-link" href="' + esc(c.storyblok_editor) + '" target="_blank" rel="noopener">Open Storyblok editor ↗</a>');
    }
    const editors = [];
    if ((c.tezos || []).length) editors.push('Tezos ' + c.tezos.map(shortAddr).join(', '));
    if ((c.ethereum || []).length) editors.push('EVM ' + c.ethereum.map(shortAddr).join(', '));
    if (editors.length) parts.push('Editor wallets: <b>' + esc(editors.join(' · ')) + '</b>');
    if (el) el.innerHTML = parts.join(' &nbsp;·&nbsp; ');

    const callout = $('#adm-callout');
    if (callout) {
      if (c.backend === 'storyblok') {
        callout.hidden = false;
        callout.innerHTML = '<h3>Content is managed in Storyblok</h3>' +
          '<p class="adm-note" style="margin:0 0 12px">Edit the <b>about</b> and <b>organisation</b> stories in Storyblok space <b>' + esc(c.storyblok_space || '') +
          '</b> and publish. The gallery reads published content through the Storyblok Content API (60 s cache), so changes are live without a redeploy. Admin wallets live in the same story (<code>admin_tezos</code> / <code>admin_ethereum</code>).</p>' +
          (c.storyblok_editor ? '<div class="adm-actions" style="margin-top:0"><a class="adm-btn" href="' + esc(c.storyblok_editor) + '" target="_blank" rel="noopener">Open Storyblok editor ↗</a></div>' : '');
      } else if (c.backend === 'readonly') {
        callout.hidden = false;
        callout.innerHTML = '<h3>Read-only deployment</h3><p class="adm-note" style="margin:0">This deployment serves the bundled JSON files. Add <code>STORYBLOK_TOKEN</code> (and <code>STORYBLOK_SPACE_ID</code>) to the project environment to manage content in Storyblok, or run the local dev server to edit the JSON files directly.</p>';
      } else {
        callout.hidden = true;
      }
    }
    const orgBtn = $('#org-save');
    if (orgBtn) {
      orgBtn.disabled = !(c.backend === 'local' && c.writable !== false);
      orgBtn.title = orgBtn.disabled ? 'Managed in Storyblok (or read-only)' : '';
    }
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
        ? '<h3>Managed in Storyblok</h3><p style="margin:0 0 12px">About content is published from the <code>about</code> story in Storyblok space <code>' + esc((adminCfg && adminCfg.storyblok_space) || '') + '</code>. Edit it in Storyblok and publish — the gallery reads the Content API within 60 seconds.</p>' +
          (adminCfg && adminCfg.storyblok_editor ? '<a class="adm-btn" href="' + esc(adminCfg.storyblok_editor) + '" target="_blank" rel="noopener">Open Storyblok editor ↗</a>' : '')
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
      setStatus(status, 'Saved ✓ Visible on the site now.', 'ok');
      const src = $('#about-source');
      src.innerHTML = 'Source: <b>local JSON (data/about.json)</b>' +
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
    renderOrgReadonly(org, collections);
  }

  function renderOrgReadonly(org, collections) {
    const ro = $('#org-readonly');
    if (!ro) return;
    const c = adminCfg || {};
    const bySlug = new Map(collections.map((x) => [x.slug, x]));
    const hidden = new Set(org.hidden_collections || []);
    const renames = org.collection_renames || {};
    const order = (org.collection_order && org.collection_order.length) ? org.collection_order : collections.map((x) => x.slug);
    const ordered = [...new Set(order)].map((slug) => bySlug.get(slug)).filter(Boolean);
    const df = org.default_filter || {};
    const bits = [];
    bits.push('<h3>Organisation — ' + (org.source === 'storyblok' ? 'managed in Storyblok' : 'read-only') + '</h3>');
    bits.push('<p class="adm-note" style="margin:0 0 12px">' +
      (org.source === 'storyblok'
        ? 'These values come from the <strong>organisation</strong> story in Storyblok space <strong>' + esc(c.storyblok_space || '') + '</strong>. Edit them there and publish.'
        : 'This deployment cannot write files. Set <code>STORYBLOK_TOKEN</code> to manage content in Storyblok, or edit locally.') +
      (c.storyblok_editor ? ' <a class="adm-link" href="' + esc(c.storyblok_editor) + '" target="_blank" rel="noopener">Open Storyblok editor ↗</a>' : '') +
      '</p>');
    bits.push('<p class="adm-note" style="margin:0 0 10px">Default filter: <strong>' + esc(df.platform || 'all') + '</strong> · collection <strong>' + esc(df.collection || 'all') + '</strong> · sort <strong>' + esc(df.sort || 'newest') + '</strong>' + (df.sale ? ' · for sale only' : '') + '</p>');
    if (ordered.length) {
      bits.push('<p class="adm-note" style="margin:0 0 6px">Collection order:</p><div style="font-size:12px;line-height:1.95">' +
        ordered.map((x, i) => '<span style="white-space:nowrap">' + (i + 1) + '. ' + esc(renames[x.slug] || x.name) + (hidden.has(x.slug) ? ' <span style="opacity:.45">(hidden)</span>' : '') + '</span>').join(' &nbsp;·&nbsp; ') +
        '</div>');
    }
    const wallets = [...(c.tezos || []), ...(c.ethereum || [])];
    bits.push('<p class="adm-note" style="margin:12px 0 0">Admin wallets: <span style="font-family:monospace;font-size:11px">' + (wallets.length ? wallets.map(esc).join(', ') : '—') + '</span><br>' +
      (c.storyblok ? 'Add or remove admins by editing <code>admin_tezos</code> / <code>admin_ethereum</code> (one address per line) in the organisation story.' : 'Add or remove admins in data/admins.json or the ADMIN_TEZ / ADMIN_EVM env vars.') + '</p>');
    ro.innerHTML = bits.join('');
    ro.dataset.filled = '1';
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
      await postJSON('/api/organization', payload);
      setStatus(status, 'Saved ✓ The site uses this on next load.', 'ok');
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
