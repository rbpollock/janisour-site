/* Highlights index page — lists every highlight and opens the detail sheet. */
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const ESCMAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESCMAP[c]);

  const viewEl = $('#hl-view');
  const listEl = $('#hx-list');
  const baseTitle = document.title;
  const state = { list: [], open: null };

  async function fetchJSON(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  const find = (slug) => state.list.find((h) => h.slug === slug) || null;

  function cardHtml(h) {
    if (window.I18N && window.I18N.localizeHighlight) h = window.I18N.localizeHighlight(h);
    const bits = [];
    if ((h.photos || []).length) bits.push((h.photos.length === 1 ? '1 photo' : h.photos.length + ' photos'));
    if ((h.videos || []).length) bits.push((h.videos.length === 1 ? '1 video' : h.videos.length + ' videos'));
    if ((h.quotes || []).length) bits.push((h.quotes.length === 1 ? '1 quote' : h.quotes.length + ' quotes'));
    return '<a class="hx-card" href="?highlight=' + encodeURIComponent(h.slug) + '" data-slug="' + esc(h.slug) + '">' +
      '<div class="hx-date">' + esc(h.date || 'Highlight') + '</div>' +
      '<div class="hx-main">' +
        '<h2>' + esc(h.title || 'Highlight') + '</h2>' +
        (h.short ? '<p class="hx-short">' + esc(h.short) + '</p>' : '') +
        (bits.length ? '<div class="hx-meta">' + esc(bits.join(' · ')) + '</div>' : '') +
      '</div>' +
      '<span class="hx-arrow" aria-hidden="true">→</span>' +
    '</a>';
  }

  function renderList() {
    if (!listEl) return;
    if (!state.list.length) {
      listEl.innerHTML = '<div class="hx-empty">No highlights published yet. <a href="/">Back to the gallery →</a></div>';
      return;
    }
    listEl.innerHTML = state.list.map(cardHtml).join('');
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

  function syncUrl() {
    const p = new URLSearchParams(location.search);
    if (state.open) p.set('highlight', state.open); else p.delete('highlight');
    const qs = p.toString();
    try { history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '')); } catch (e) { /* ignore */ }
  }

  function openHighlight(slug, opts) {
    const h = find(slug);
    if (!h || !viewEl) return;
    state.open = slug;
    viewEl.innerHTML = highlightHtml(h);
    viewEl.classList.add('show');
    viewEl.setAttribute('aria-hidden', 'false');
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    const lh = (window.I18N && window.I18N.localizeHighlight) ? window.I18N.localizeHighlight(h) : h;
    document.title = (lh.title || 'Highlight') + ' — Highlights — Janisour';
    const c = $('#hl-close'); if (c) c.focus({ preventScroll: true });
    syncUrl();
  }

  function closeHighlight() {
    if (!state.open) return;
    state.open = null;
    viewEl.classList.remove('show');
    viewEl.setAttribute('aria-hidden', 'true');
    document.documentElement.style.overflow = '';
    document.body.style.overflow = '';
    document.title = baseTitle;
    syncUrl();
    setTimeout(() => { if (!state.open && viewEl) viewEl.innerHTML = ''; }, 520);
  }

  async function boot() {
    let cat;
    try {
      cat = await fetchJSON('/api/catalog');
    } catch (e) {
      try { cat = await fetchJSON('/data/catalog.json'); }
      catch (e2) {
        if (listEl) listEl.innerHTML = '<div class="hx-empty">Could not load highlights.</div>';
        return;
      }
    }
    state.list = (cat.meta && cat.meta.organization && Array.isArray(cat.meta.organization.highlights))
      ? cat.meta.organization.highlights : [];
    renderList();
    if (listEl) {
      listEl.addEventListener('click', (e) => {
        const card = e.target.closest && e.target.closest('.hx-card');
        if (!card) return;
        e.preventDefault();
        openHighlight(card.dataset.slug);
      });
    }
    if (viewEl) {
      viewEl.addEventListener('click', (e) => {
        if (e.target === viewEl || (e.target.closest && e.target.closest('#hl-close'))) closeHighlight();
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.open) closeHighlight();
    });
    const urlp = new URLSearchParams(location.search);
    const slug = urlp.get('highlight');
    if (slug && find(slug)) setTimeout(() => openHighlight(slug), 60);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
