(() => {
  'use strict';

  const CATEGORIES = ['All', 'IB CS', 'iGCSE CS', 'GCSE CS', 'CS Hub'];
  const CATEGORY_STYLES = {
    'IB CS': { bg: '#e0f2fe', text: '#0369a1', border: '#bae6fd' },
    'iGCSE CS': { bg: '#e0e7ff', text: '#4338ca', border: '#c7d2fe' },
    'GCSE CS': { bg: '#ccfbf1', text: '#0f766e', border: '#99f6e4' },
    'CS Hub': { bg: '#f1f5f9', text: '#334155', border: '#cbd5e1' },
  };

  let indexPromise = null;
  let indexData = [];
  let activeCategory = 'All';
  let activeIndex = 0;
  let currentResults = [];
  let lastFocusedEl = null;

  const currentScript = document.currentScript;

  function resolveIndexUrl() {
    if (window.location.protocol === 'file:' && currentScript && currentScript.src) {
      return currentScript.src.replace(/assets\/search\.js(?:\?.*)?$/, 'search-index.json');
    }
    return '/search-index.json';
  }

  function loadIndex() {
    if (!indexPromise) {
      indexPromise = fetch(resolveIndexUrl())
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        })
        .then((data) => {
          indexData = Array.isArray(data) ? data : [];
          return indexData;
        })
        .catch((err) => {
          console.error('[CS Search] Failed to load search index:', err);
          indexData = [];
          return indexData;
        });
    }
    return indexPromise;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function highlightTerms(text, tokens) {
    if (!text) return '';
    const safe = escapeHtml(text);
    if (!tokens.length) return safe;
    const pattern = tokens
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .filter(Boolean)
      .join('|');
    if (!pattern) return safe;
    return safe.replace(new RegExp(`(${pattern})`, 'gi'), '<mark class="cs-search-mark">$1</mark>');
  }

  function scoreItem(item, queryLower, tokens) {
    if (activeCategory !== 'All' && item.category !== activeCategory) {
      return 0;
    }
    if (!tokens.length) {
      return 1;
    }

    const title = (item.title || '').toLowerCase();
    const headings = Array.isArray(item.headings) ? item.headings.join(' ').toLowerCase() : '';
    const desc = (item.description || '').toLowerCase();
    const category = (item.category || '').toLowerCase();
    const keywords = (item.keywords || '').toLowerCase();
    const combined = `${title} ${headings} ${desc} ${category} ${keywords}`;

    for (const token of tokens) {
      if (!combined.includes(token)) {
        return 0;
      }
    }

    let score = 0;
    if (title.includes(queryLower)) score += 25;
    if (headings.includes(queryLower)) score += 12;
    if (desc.includes(queryLower)) score += 6;

    for (const token of tokens) {
      if (title.includes(token)) score += 10;
      if (headings.includes(token)) score += 6;
      if (category.includes(token)) score += 4;
      if (desc.includes(token)) score += 3;
      if (keywords.includes(token)) score += 1;
    }

    return score;
  }

  function injectStyles() {
    if (document.getElementById('cs-search-styles')) return;
    const style = document.createElement('style');
    style.id = 'cs-search-styles';
    style.textContent = `
      .cs-search-backdrop {
        position: fixed;
        inset: 0;
        z-index: 9999;
        background: rgba(15, 23, 42, 0.55);
        backdrop-filter: blur(4px);
        display: none;
        align-items: flex-start;
        justify-content: center;
        padding: 6vh 16px 16px;
        font-family: 'Poppins', system-ui, -apple-system, sans-serif;
      }
      .cs-search-backdrop.is-open {
        display: flex;
      }
      .cs-search-dialog {
        width: 100%;
        max-width: 680px;
        background: #ffffff;
        color: #0f172a;
        border-radius: 16px;
        border: 1px solid #e2e8f0;
        box-shadow: 0 25px 50px -12px rgba(15, 23, 42, 0.25);
        overflow: hidden;
        display: flex;
        flex-direction: column;
        max-height: 82vh;
      }
      .cs-search-input-row {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 14px 18px;
        border-bottom: 1px solid #e2e8f0;
      }
      .cs-search-icon {
        width: 20px;
        height: 20px;
        color: #64748b;
        flex-shrink: 0;
      }
      .cs-search-input {
        flex: 1;
        border: none;
        outline: none;
        font-size: 16px;
        color: #0f172a;
        background: transparent;
        font-family: inherit;
      }
      .cs-search-input::placeholder {
        color: #94a3b8;
      }
      .cs-search-esc {
        font-size: 11px;
        font-weight: 600;
        color: #64748b;
        background: #f1f5f9;
        border: 1px solid #e2e8f0;
        border-radius: 6px;
        padding: 3px 8px;
        cursor: pointer;
        font-family: inherit;
      }
      .cs-search-filters {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        padding: 10px 18px;
        background: #f8fafc;
        border-bottom: 1px solid #e2e8f0;
      }
      .cs-search-pill {
        border: 1px solid #cbd5e1;
        background: #ffffff;
        color: #475569;
        border-radius: 9999px;
        padding: 4px 12px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        transition: all 0.15s ease;
        font-family: inherit;
      }
      .cs-search-pill:hover {
        border-color: #6366f1;
        color: #4338ca;
      }
      .cs-search-pill.is-active {
        background: #0f172a;
        border-color: #0f172a;
        color: #ffffff;
      }
      .cs-search-results {
        overflow-y: auto;
        padding: 8px;
        flex: 1;
      }
      .cs-search-item {
        display: block;
        text-decoration: none;
        padding: 12px 14px;
        border-radius: 10px;
        border: 1px solid transparent;
        transition: background 0.12s ease, border-color 0.12s ease;
        color: inherit;
      }
      .cs-search-item:hover,
      .cs-search-item.is-selected {
        background: #f8fafc;
        border-color: #cbd5e1;
      }
      .cs-search-item-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        margin-bottom: 4px;
      }
      .cs-search-item-title {
        font-size: 15px;
        font-weight: 700;
        color: #0f172a;
      }
      .cs-search-badge {
        font-size: 11px;
        font-weight: 700;
        padding: 2px 8px;
        border-radius: 9999px;
        border: 1px solid;
        flex-shrink: 0;
      }
      .cs-search-item-desc {
        font-size: 13px;
        color: #475569;
        line-height: 1.45;
      }
      .cs-search-item-meta {
        margin-top: 5px;
        font-size: 11px;
        color: #64748b;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .cs-search-mark {
        background: #fef08a;
        color: #0f172a;
        border-radius: 2px;
        padding: 0 2px;
      }
      .cs-search-empty {
        text-align: center;
        padding: 36px 16px;
        color: #64748b;
        font-size: 14px;
      }
      .cs-search-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 8px 18px;
        font-size: 11px;
        color: #64748b;
        background: #f8fafc;
        border-top: 1px solid #e2e8f0;
      }
      .cs-search-floating-btn {
        position: fixed;
        bottom: 24px;
        left: 24px;
        z-index: 9990;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        background: #0f172a;
        color: #ffffff;
        border: 1px solid #334155;
        border-radius: 9999px;
        padding: 10px 16px;
        font-size: 13px;
        font-weight: 600;
        box-shadow: 0 10px 25px -5px rgba(15, 23, 42, 0.3);
        cursor: pointer;
        font-family: 'Poppins', system-ui, -apple-system, sans-serif;
        transition: transform 0.15s ease, background 0.15s ease;
      }
      .cs-search-floating-btn:hover {
        transform: translateY(-2px);
        background: #1e293b;
      }
    `;
    document.head.appendChild(style);
  }

  function createModal() {
    if (document.getElementById('cs-search-backdrop')) return;
    injectStyles();

    const backdrop = document.createElement('div');
    backdrop.id = 'cs-search-backdrop';
    backdrop.className = 'cs-search-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', 'Search Computer Science Hub');

    backdrop.innerHTML = `
      <div class="cs-search-dialog">
        <div class="cs-search-input-row">
          <svg class="cs-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <circle cx="11" cy="11" r="8"></circle>
            <path d="m21 21-4.3-4.3"></path>
          </svg>
          <input id="cs-search-input" class="cs-search-input" type="search" placeholder="Search IB CS, iGCSE, GCSE topics, algorithms, playgrounds..." autocomplete="off" />
          <button type="button" id="cs-search-close" class="cs-search-esc" aria-label="Close search">ESC</button>
        </div>
        <div id="cs-search-filters" class="cs-search-filters" role="tablist" aria-label="Filter by curriculum"></div>
        <div id="cs-search-results" class="cs-search-results" role="listbox"></div>
        <div class="cs-search-footer">
          <span>↑↓ Navigate &nbsp;•&nbsp; ↵ Open &nbsp;•&nbsp; ESC Close</span>
          <span id="cs-search-count"></span>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    const input = document.getElementById('cs-search-input');
    const closeBtn = document.getElementById('cs-search-close');
    const filtersEl = document.getElementById('cs-search-filters');

    CATEGORIES.forEach((cat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cs-search-pill${cat === activeCategory ? ' is-active' : ''}`;
      btn.textContent = cat;
      btn.addEventListener('click', () => {
        activeCategory = cat;
        activeIndex = 0;
        filtersEl.querySelectorAll('.cs-search-pill').forEach((p) => {
          p.classList.toggle('is-active', p.textContent === activeCategory);
        });
        renderResults();
        input.focus();
      });
      filtersEl.appendChild(btn);
    });

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal();
    });
    closeBtn.addEventListener('click', closeModal);
    input.addEventListener('input', () => {
      activeIndex = 0;
      renderResults();
    });
    input.addEventListener('keydown', handleModalKeydown);
  }

  function renderResults() {
    const input = document.getElementById('cs-search-input');
    const resultsEl = document.getElementById('cs-search-results');
    const countEl = document.getElementById('cs-search-count');
    if (!input || !resultsEl || !countEl) return;

    const queryRaw = input.value.trim();
    const queryLower = queryRaw.toLowerCase();
    const tokens = queryLower.split(/\s+/).filter(Boolean);

    const scored = indexData
      .map((item) => ({ item, score: scoreItem(item, queryLower, tokens) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title));

    currentResults = scored.slice(0, 20).map((entry) => entry.item);
    if (activeIndex >= currentResults.length) {
      activeIndex = Math.max(0, currentResults.length - 1);
    }

    countEl.textContent = `${scored.length} result${scored.length === 1 ? '' : 's'}`;

    if (!currentResults.length) {
      resultsEl.innerHTML = `<div class="cs-search-empty">No matching resources found${queryRaw ? ` for "<strong>${escapeHtml(queryRaw)}</strong>"` : ''}.</div>`;
      return;
    }

    resultsEl.innerHTML = currentResults
      .map((item, idx) => {
        const badge = CATEGORY_STYLES[item.category] || CATEGORY_STYLES['CS Hub'];
        const matchingHeading = Array.isArray(item.headings)
          ? item.headings.find((h) => tokens.some((t) => h.toLowerCase().includes(t)))
          : '';
        const metaText = matchingHeading ? `Section: ${matchingHeading}` : item.url.replace('https://mrzisidis.github.io', '');
        return `
          <a href="${escapeHtml(item.url)}" class="cs-search-item${idx === activeIndex ? ' is-selected' : ''}" role="option" aria-selected="${idx === activeIndex}">
            <div class="cs-search-item-top">
              <span class="cs-search-item-title">${highlightTerms(item.title, tokens)}</span>
              <span class="cs-search-badge" style="background:${badge.bg};color:${badge.text};border-color:${badge.border};">${escapeHtml(item.category)}</span>
            </div>
            <div class="cs-search-item-desc">${highlightTerms(item.description, tokens)}</div>
            <div class="cs-search-item-meta">${escapeHtml(metaText)}</div>
          </a>
        `;
      })
      .join('');
  }

  function updateSelection() {
    const resultsEl = document.getElementById('cs-search-results');
    if (!resultsEl) return;
    const items = resultsEl.querySelectorAll('.cs-search-item');
    items.forEach((el, idx) => {
      const selected = idx === activeIndex;
      el.classList.toggle('is-selected', selected);
      el.setAttribute('aria-selected', String(selected));
      if (selected) {
        el.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function handleModalKeydown(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeModal();
      return;
    }
    if (!currentResults.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIndex = (activeIndex + 1) % currentResults.length;
      updateSelection();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex = (activeIndex - 1 + currentResults.length) % currentResults.length;
      updateSelection();
    } else if (e.key === 'Enter') {
      const target = currentResults[activeIndex];
      if (target && target.url) {
        e.preventDefault();
        window.location.href = target.url;
      }
    }
  }

  function openModal(initialQuery) {
    createModal();
    lastFocusedEl = document.activeElement;
    const backdrop = document.getElementById('cs-search-backdrop');
    const input = document.getElementById('cs-search-input');
    backdrop.classList.add('is-open');
    if (typeof initialQuery === 'string') {
      input.value = initialQuery;
    }
    activeIndex = 0;
    loadIndex().then(() => {
      renderResults();
      input.focus();
    });
  }

  function closeModal() {
    const backdrop = document.getElementById('cs-search-backdrop');
    if (backdrop) {
      backdrop.classList.remove('is-open');
    }
    if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
      lastFocusedEl.focus();
    }
  }

  function initTriggers() {
    const triggers = document.querySelectorAll('[data-cs-search-trigger]');
    triggers.forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        openModal();
      });
    });

    if (triggers.length === 0) {
      injectStyles();
      const floatingBtn = document.createElement('button');
      floatingBtn.type = 'button';
      floatingBtn.className = 'cs-search-floating-btn';
      floatingBtn.setAttribute('aria-label', 'Search Computer Science Hub');
      floatingBtn.innerHTML = `
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
          <circle cx="11" cy="11" r="8"></circle>
          <path d="m21 21-4.3-4.3"></path>
        </svg>
        <span>Search Hub (Ctrl+K)</span>
      `;
      floatingBtn.addEventListener('click', () => openModal());
      document.body.appendChild(floatingBtn);
    }
  }

  document.addEventListener('keydown', (e) => {
    const isK = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k';
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
    const isTyping = tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable);
    const isSlash = e.key === '/' && !isTyping && !e.ctrlKey && !e.metaKey && !e.altKey;

    if (isK || isSlash) {
      e.preventDefault();
      openModal();
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initTriggers);
  } else {
    initTriggers();
  }
})();
