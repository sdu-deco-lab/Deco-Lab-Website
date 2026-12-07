/* ============================================================
   DECO Lab · script.js
   ============================================================ */

'use strict';

/* ── 1. THEME TOGGLE ──────────────────────────────────────── */
(function () {
  const root   = document.documentElement;
  const toggle = document.querySelector('[data-theme-toggle]');
  const SUN_ICON  = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg>`;
  const MOON_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;

  const THEME_KEY = 'deco-theme';
  const stored = localStorage.getItem(THEME_KEY);
  let theme = (stored === 'dark' || stored === 'light')
      ? stored
      : (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

  function applyTheme (t, persist) {
    theme = t;
    root.setAttribute('data-theme', t);
    if (persist) localStorage.setItem(THEME_KEY, t);
    if (toggle) {
      toggle.innerHTML = t === 'dark' ? SUN_ICON : MOON_ICON;
      toggle.setAttribute('aria-label', `Switch to ${t === 'dark' ? 'light' : 'dark'} mode`);
    }
  }
  applyTheme(theme, false);

  // Only persist on an explicit click — a page that loads with no saved
  // preference should still just follow the OS setting next time.
  if (toggle) toggle.addEventListener('click', () => applyTheme(theme === 'dark' ? 'light' : 'dark', true));
})();


/* ── 2. LANGUAGE TOGGLE (EN / DA) ────────────────────────── */
(function () {
  let lang = 'en';
  const btn   = document.getElementById('lang-toggle');
  const label = document.getElementById('lang-label');

  function applyLang (l) {
    lang = l;
    label.textContent = l === 'en' ? 'DA' : 'EN';
    document.documentElement.lang = l;

    document.querySelectorAll('[data-en]').forEach(el => {
      const text = el.getAttribute(`data-${l}`);
      if (text) el.textContent = text;
    });
  }

  if (btn) btn.addEventListener('click', () => applyLang(lang === 'en' ? 'da' : 'en'));
})();


/* ── 3. MOBILE NAV ───────────────────────────────────────── */
function closeMobileNav () {
  const nav = document.getElementById('nav-mobile');
  const btn = document.getElementById('hamburger');
  if (nav) { nav.classList.remove('open'); nav.setAttribute('aria-hidden', 'true'); }
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

(function () {
  const hamburger = document.getElementById('hamburger');
  const navMobile = document.getElementById('nav-mobile');
  if (!hamburger || !navMobile) return;

  hamburger.addEventListener('click', () => {
    const isOpen = navMobile.classList.toggle('open');
    navMobile.setAttribute('aria-hidden', String(!isOpen));
    hamburger.setAttribute('aria-expanded', String(isOpen));
  });

  // Close on outside click
  document.addEventListener('click', e => {
    if (!e.target.closest('#nav-mobile') && !e.target.closest('#hamburger')) {
      closeMobileNav();
    }
  });
})();


/* ── 4. SCROLLED HEADER ──────────────────────────────────── */
(function () {
  const header = document.getElementById('site-header');
  if (!header) return;
  const onScroll = () => header.classList.toggle('scrolled', window.scrollY > 10);
  window.addEventListener('scroll', onScroll, { passive: true });
})();


/* ── 5. ACTIVE NAV LINK (page-based) ────────────────────── */
(function () {
  // Each page sets data-page on <body>; match it to the nav href filename.
  const page = document.body.dataset.page;
  if (!page) return;

  const pageMap = {
    home:         'index.html',
    team:         'team.html',
    publications: 'publications.html',
    'tools-events': 'tools-events.html',
    openings:     'openings.html',
    contact:      'contact.html'
  };

  const href = pageMap[page];
  if (!href) return;

  document.querySelectorAll('.nav-desktop a, .nav-mobile a').forEach(a => {
    if (a.getAttribute('href') === href) a.classList.add('active');
  });
})();


/* ── 6. CONTACT FORM ─────────────────────────────────────── */
(function () {
  const form = document.getElementById('contact-form');
  if (!form) return;

  form.addEventListener('submit', e => {
    e.preventDefault();
    const name    = form.querySelector('#cf-name');
    const email   = form.querySelector('#cf-email');
    const message = form.querySelector('#cf-message');
    let valid = true;

    [name, email, message].forEach(el => {
      el.classList.remove('error');
      if (!el.value.trim()) { el.classList.add('error'); valid = false; }
    });
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value)) {
      email.classList.add('error'); valid = false;
    }
    if (!valid) return;

    const subject  = encodeURIComponent(`Message from ${name.value}`);
    const body     = encodeURIComponent(`Name: ${name.value}\nEmail: ${email.value}\n\n${message.value}`);
    window.location.href = `mailto:mtmo@mmmi.sdu.dk?subject=${subject}&body=${body}`;
  });
})();


/* ── 7–9. PAPERS (Publications page) ──────────────────────
   Papers come from SDU's Pure API plus a Google Sheet of BibTeX
   entries (for papers not yet in Pure). scripts/build-content.mjs
   merges them daily (Pure wins on duplicates) and writes the
   papers/ folder. publications.html loads papers/index.js (sets
   window.DECO_PAPERS) before this file; this section renders that
   list and filters it by type:
   'conference' | 'journal' | 'preprint'.

   To add a paper: register it in Pure, or add its BibTeX to the
   sheet. It appears after the next build (daily, or a manual run
   of the workflow).
   ─────────────────────────────────────────────────────────── */
(function () {
  const list = document.getElementById('pub-list');
  if (!list) return;

  const TYPE_LABELS = {
    conference: { en: 'Conference', da: 'Konference' },
    journal:    { en: 'Journal',    da: 'Tidsskrift' },
    preprint:   { en: 'Preprint',   da: 'Preprint' }
  };

  const countEl = document.getElementById('count-papers');
  const currentLang = () => (document.documentElement.lang === 'da' ? 'da' : 'en');

  let papers = [];
  let currentFilter = 'all';

  function message (en, da) {
    return `
      <div class="pub-empty" role="status">
        <p data-en="${escapeHtml(en)}" data-da="${escapeHtml(da)}">${escapeHtml(currentLang() === 'da' ? da : en)}</p>
      </div>`;
  }

  function paperHtml (p) {
    const label = TYPE_LABELS[p.type] || TYPE_LABELS.conference;
    const titleHtml = p.url
        ? `<a href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(p.title)}</a>`
        : escapeHtml(p.title);
    const linksHtml = [
      p.doi ? `<a class="pub-link" href="https://doi.org/${escapeHtml(p.doi)}" target="_blank" rel="noopener noreferrer">DOI</a>` : '',
      p.url ? `<a class="pub-link" href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer">Link</a>` : ''
    ].filter(Boolean).join('');

    return `
      <div class="pub-item" role="listitem" data-type="${escapeHtml(p.type)}">
        <div class="pub-header">
          <span class="pub-type-badge ${escapeHtml(p.type)}" data-en="${label.en}" data-da="${label.da}">${label[currentLang()]}</span>
          <div class="pub-title">${titleHtml}</div>
        </div>
        ${p.authors ? `<div class="pub-authors">${escapeHtml(p.authors)}</div>` : ''}
        ${p.venue ? `<div class="pub-venue">${escapeHtml(p.venue)}</div>` : ''}
        <div class="pub-footer">
          ${p.year ? `<span class="pub-year">${escapeHtml(p.year)}</span>` : ''}
          ${linksHtml ? `<div class="pub-links">${linksHtml}</div>` : ''}
        </div>
      </div>`;
  }

  function applyFilter (filter) {
    currentFilter = filter;
    const shown = filter === 'all' ? papers : papers.filter(p => p.type === filter);
    list.innerHTML = shown.length
        ? shown.map(paperHtml).join('')
        : message('No publications in this category yet.', 'Ingen publikationer i denne kategori endnu.');
  }

  document.querySelectorAll('.pub-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.pub-filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      applyFilter(btn.dataset.filter);
    });
  });

  if (!Array.isArray(window.DECO_PAPERS)) {
    console.warn('DECO Lab: papers/index.js did not load (window.DECO_PAPERS is missing).');
    list.innerHTML = message('Could not load the publications.', 'Kunne ikke indlæse publikationerne.')
        + '<p class="pub-empty"><a href="papers/">See the full list of papers</a></p>';
    return;
  }
  papers = window.DECO_PAPERS;
  if (countEl) countEl.textContent = papers.length || '';
  applyFilter(currentFilter);
})();

/* ── 10. UTILITY ─────────────────────────────────────────── */

// Minimal RFC4180-style CSV parser — handles quoted fields that
// contain commas, newlines, and escaped ("") quotes, which is what
// Google's CSV export produces for multi-line cells. Shared by
// every Google-Sheet-backed section on the site.
function parseCsv (text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];

    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field); field = '';
    } else if (c === '\r') {
      // skip — paired \n below ends the row
    } else if (c === '\n') {
      row.push(field); field = '';
      rows.push(row); row = [];
    } else {
      field += c;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// Turns a CSV blob into an array of { header: value } objects, keyed
// by the trimmed, lower-cased header row — so sheet columns can be
// read by name regardless of their order.
function csvToObjects (text) {
  const rows = parseCsv(text);
  if (rows.length === 0) return [];
  const headers = rows[0].map(h => h.trim().toLowerCase());
  return rows.slice(1)
      .filter(r => r.some(cell => cell.trim() !== ''))
      .map(r => {
        const obj = {};
        headers.forEach((h, i) => { obj[h] = (r[i] || '').trim(); });
        return obj;
      });
}

function escapeHtml (str) {
  return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
}


/* ── 11. OPENINGS AUTO-LOAD FROM GOOGLE SHEET ─────────────
   Fetches a shared Google Sheet (published as CSV) — the sole
   source of open positions. One row per position.

   To add/remove/edit a position: edit the Google Sheet only.
   The sheet must stay shared as "Anyone with the link — Viewer"
   so this CSV export endpoint stays readable without a login/API key.

   Expected columns (header row, any order) — English-only, no
   bilingual columns needed:
     Status          "Open" or "Closed" — manual override; "Closed"
                      always wins, even if Deadline Date is in the future.
     Title            e.g. "PhD Fellowship — TinyML for Edge Inference"
     Deadline Date    optional, format YYYY-MM-DD. Drives two things:
                      (1) the displayed deadline text, auto-formatted as
                      "Deadline: 15 March 2027", and (2) auto-closing —
                      once this date has passed, the position auto-shows
                      as Closed even if Status still says "Open". Leave
                      blank for positions with no fixed deadline — shown
                      as "Rolling basis" and never auto-closes.
     Location         e.g. "Odense, Denmark (SDU)"
     Type             e.g. "Full-time · 3 years"
     Description
     Apply Email      optional — defaults to mtmo@mmmi.sdu.dk if blank
     Link             optional — URL to the official job ad (e.g. the
                      SDU careers listing). Shown as a secondary
                      "View posting" button if present.

   Sheet: https://docs.google.com/spreadsheets/d/17FfyO8rpIe9OoRW80KJ_q0-zDXU7T79hfy68vMS6EW4/edit
   ─────────────────────────────────────────────────────────── */
(function () {
  const list = document.getElementById('openings-list');
  if (!list) return;

  const OPENINGS_SHEET_ID  = '17FfyO8rpIe9OoRW80KJ_q0-zDXU7T79hfy68vMS6EW4';
  const OPENINGS_CSV_URL   = `https://docs.google.com/spreadsheets/d/${OPENINGS_SHEET_ID}/gviz/tq?tqx=out:csv`;
  const DEFAULT_APPLY_MAIL = 'mtmo@mmmi.sdu.dk';

  const currentLang = () => (document.documentElement.lang === 'da' ? 'da' : 'en');
  const refreshIcons = () => { if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons(); };

  // True once a "Deadline Date" (YYYY-MM-DD) has fully passed. ISO-format
  // date strings compare correctly as plain strings, so no Date parsing
  // (and its timezone pitfalls) is needed. Today still counts as open —
  // a position closes the day *after* its deadline.
  function isPastDeadline (dateStr) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
    const todayStr = new Date().toISOString().slice(0, 10);
    return dateStr < todayStr;
  }

  // Turns "2027-03-15" into "Deadline: 15 March 2027"; blank/invalid
  // dates read as a rolling, no-fixed-deadline position.
  function formatDeadline (dateStr) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return 'Rolling basis';
    const d = new Date(dateStr + 'T00:00:00Z');
    const formatted = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    return `Deadline: ${formatted}`;
  }

  function emptyStateHtml () {
    return `
      <div class="empty-state fade-in" role="status">
        <i data-lucide="inbox" aria-hidden="true"></i>
        <h3 data-en="No open positions right now" data-da="Ingen ledige stillinger i øjeblikket">No open positions right now</h3>
        <p data-en="We are always open to spontaneous applications — drop us an email!"
           data-da="Vi er altid åbne for spontane ansøgninger — send os en e-mail!">We are always open to spontaneous applications — drop us an email!</p>
        <a href="mailto:${DEFAULT_APPLY_MAIL}" class="btn btn-primary" data-en="Contact us" data-da="Kontakt os">Contact us</a>
      </div>`;
  }

  function renderOpenings (rows) {
    const openings = rows.filter(r => r.title);
    if (openings.length === 0) { list.innerHTML = emptyStateHtml(); refreshIcons(); return; }

    const lang = currentLang();

    list.innerHTML = openings.map(row => {
      const deadlineDate = (row['deadline date'] || '').trim();
      const statusClosed = (row.status || '').trim().toLowerCase() === 'closed';
      const isClosed   = statusClosed || isPastDeadline(deadlineDate);
      const badgeEn    = isClosed ? 'Closed' : 'Open';
      const badgeDa    = isClosed ? 'Lukket' : 'Åben';
      const badge      = lang === 'da' ? badgeDa : badgeEn;
      const title      = row.title             || '';
      const deadline   = formatDeadline(deadlineDate);
      const location   = row.location          || '';
      const type       = row.type              || '';
      const desc       = row.description       || '';
      const email      = row['apply email'] || DEFAULT_APPLY_MAIL;
      const link       = (row.link || '').trim();

      return `
        <article class="opening-card fade-in${isClosed ? ' closed' : ''}">
          <div class="opening-header">
            <div>
              <span class="opening-badge ${isClosed ? 'closed' : 'open'}" data-en="${escapeHtml(badgeEn)}" data-da="${escapeHtml(badgeDa)}">${escapeHtml(badge)}</span>
              <h3 class="opening-title">${escapeHtml(title)}</h3>
            </div>
            <span class="opening-deadline">${escapeHtml(deadline)}</span>
          </div>
          ${desc ? `<p class="opening-desc">${escapeHtml(desc)}</p>` : ''}
          <div class="opening-meta">
            ${location ? `<span><i data-lucide="map-pin" aria-hidden="true"></i><span>${escapeHtml(location)}</span></span>` : ''}
            ${type ? `<span><i data-lucide="clock" aria-hidden="true"></i><span>${escapeHtml(type)}</span></span>` : ''}
          </div>
          <div class="opening-actions">
            ${link ? `<a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm" data-en="View posting" data-da="Se opslag">${lang === 'da' ? 'Se opslag' : 'View posting'}</a>` : ''}
            <a href="mailto:${escapeHtml(email)}" class="btn btn-primary btn-sm" data-en="Apply / enquire" data-da="Ansøg / forespørg">${lang === 'da' ? 'Ansøg / forespørg' : 'Apply / enquire'}</a>
          </div>
        </article>`;
    }).join('');

    refreshIcons();
  }

  fetch(OPENINGS_CSV_URL)
      .then(res => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.text(); })
      .then(csvText => renderOpenings(csvToObjects(csvText)))
      .catch(err => {
        console.warn('DECO Lab: could not load openings from the Google Sheet —', err.message);
        // If the page already has pre-rendered openings baked in (see
        // scripts/build-content.mjs), keep showing those rather than
        // replacing good content with an error message.
        if (list.querySelector('.opening-card')) return;
        list.innerHTML = `
          <div class="empty-state fade-in" role="status">
            <p>Could not load openings from the shared Google Sheet — ${escapeHtml(err.message)}.<br>
            Make sure the sheet is shared as "Anyone with the link — Viewer" and still has the expected columns.</p>
          </div>`;
      });
})();


/* ── 12. TOOLS & EVENTS AUTO-LOAD FROM GOOGLE SHEET ───────
   Fetches a shared Google Sheet (published as CSV) — the sole
   source for the Tools & Events page. One row per tool, workshop,
   or summer school; the Category column routes it into the right
   subsection below.

   To add/remove/edit an entry: edit the Google Sheet only. The
   sheet must stay shared as "Anyone with the link — Viewer" so
   this CSV export endpoint stays readable without a login/API key.

   Expected columns (header row, any order). Everything but
   Category and Title is optional, and a row with an unrecognized
   Category or a blank Title is simply skipped — it will never
   break the page:
     Category      "Tool" | "Workshop" | "Summer School"
     Title
     Description    optional
     Link            optional — internal relative links (e.g.
                     "./tools/foo.html") open in the same tab;
                     external links (http/https) open in a new tab.
     Date            optional free text, e.g. "2024" or "June 2026"

   Sheet: https://docs.google.com/spreadsheets/d/1wiH0L-UVuAURJO5VeMKwvMy9gWdsjqPel5r9zdNMTVs/edit
   ─────────────────────────────────────────────────────────── */
(function () {
  const toolsGrid    = document.getElementById('te-tools-grid');
  const workshopGrid  = document.getElementById('te-workshops-grid');
  const summerGrid    = document.getElementById('te-summerschools-grid');
  if (!toolsGrid && !workshopGrid && !summerGrid) return;

  const TOOLS_EVENTS_SHEET_ID = '1wiH0L-UVuAURJO5VeMKwvMy9gWdsjqPel5r9zdNMTVs';
  const TOOLS_EVENTS_CSV_URL  = `https://docs.google.com/spreadsheets/d/${TOOLS_EVENTS_SHEET_ID}/gviz/tq?tqx=out:csv`;

  const ICONS = { tool: 'package', workshop: 'users', summerschool: 'graduation-cap' };
  const EMPTY_MSG = {
    tool:         { en: 'No tools listed yet. Check back soon.',     da: 'Ingen værktøjer endnu. Kig forbi igen snart.' },
    workshop:     { en: 'No workshops listed yet. Check back soon.', da: 'Ingen workshops endnu. Kig forbi igen snart.' },
    summerschool: { en: 'No summer schools yet. Check back soon.',   da: 'Ingen sommerskoler endnu. Kig forbi igen snart.' }
  };

  const refreshIcons = () => { if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons(); };

  // Filter bar — shows only the clicked category's block ("all" shows every block).
  document.querySelectorAll('.te-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.te-filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const filter = btn.dataset.filter;
      document.querySelectorAll('.te-block').forEach(block => {
        block.style.display = (filter === 'all' || block.dataset.category === filter) ? '' : 'none';
      });
    });
  });

  // Accepts a few spellings per category so a typo in the sheet
  // doesn't need a code change; anything else is skipped.
  function normalizeCategory (raw) {
    const c = (raw || '').trim().toLowerCase();
    if (c === 'tool' || c === 'tools') return 'tool';
    if (c === 'workshop' || c === 'workshops') return 'workshop';
    if (c === 'summer school' || c === 'summer schools' || c === 'summerschool') return 'summerschool';
    return null;
  }

  function cardHtml (item) {
    const isExternal = /^https?:\/\//i.test(item.link);
    const titleHtml  = item.link
        ? `<a href="${escapeHtml(item.link)}"${isExternal ? ' target="_blank" rel="noopener noreferrer"' : ''}>${escapeHtml(item.title)}</a>`
        : escapeHtml(item.title);

    return `
      <article class="te-card fade-in">
        <div class="te-card-icon"><i data-lucide="${ICONS[item.category]}" aria-hidden="true"></i></div>
        <h4 class="te-card-title">${titleHtml}</h4>
        ${item.date        ? `<span class="te-card-date">${escapeHtml(item.date)}</span>`       : ''}
        ${item.description ? `<p class="te-card-desc">${escapeHtml(item.description)}</p>`      : ''}
      </article>`;
  }

  function renderGrid (grid, items, category) {
    if (!grid) return;
    if (items.length === 0) {
      const msg = EMPTY_MSG[category];
      grid.innerHTML = `<p class="te-empty" data-en="${escapeHtml(msg.en)}" data-da="${escapeHtml(msg.da)}">${escapeHtml(msg.en)}</p>`;
      return;
    }
    grid.innerHTML = items.map(cardHtml).join('');
  }

  fetch(TOOLS_EVENTS_CSV_URL)
      .then(res => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.text(); })
      .then(csvText => {
        const buckets = { tool: [], workshop: [], summerschool: [] };

        csvToObjects(csvText).forEach(row => {
          const category = normalizeCategory(row.category);
          const title     = (row.title || '').trim();
          if (!category || !title) return; // can't meaningfully place this row — skip it

          buckets[category].push({
            category,
            title,
            description: (row.description || '').trim(),
            link:        (row.link || '').trim(),
            date:        (row.date || '').trim()
          });
        });

        renderGrid(toolsGrid,    buckets.tool,         'tool');
        renderGrid(workshopGrid, buckets.workshop,     'workshop');
        renderGrid(summerGrid,  buckets.summerschool,  'summerschool');
        refreshIcons();
      })
      .catch(err => {
        console.warn('DECO Lab: could not load Tools & Events from the Google Sheet —', err.message);
        // If a grid already has pre-rendered cards baked in (see
        // scripts/build-content.mjs), leave it alone rather than
        // replacing good content with an error message.
        const msg = `<p class="te-empty">Could not load this section — ${escapeHtml(err.message)}.</p>`;
        [toolsGrid, workshopGrid, summerGrid].forEach(grid => {
          if (grid && !grid.querySelector('.te-card')) grid.innerHTML = msg;
        });
      });
})();

/* ── 13. THESES AUTO-LOAD FROM GOOGLE SHEET ───────────────
   Fetches a shared Google Sheet (published as CSV), the sole
   source for the Theses section on the Publications page. One
   row per thesis.

   To add/remove/edit a thesis: edit the Google Sheet only. The
   sheet must stay shared as "Anyone with the link: Viewer" so
   this CSV export endpoint stays readable without a login/API key.

   Expected columns (header row, any order). Only Title and
   Student are required; a row missing either is skipped:
     Title
     Student       e.g. "Jane Doe" (several names: "Jane Doe, John Roe")
     Supervisor    optional, e.g. "Mahyar T. Moghaddam"
     Level         optional: "Bachelor" | "Master" | "PhD" (also
                   accepts BSc / MSc / Ph.D.). Drives the badge and
                   the filter buttons; anything else shows no badge
                   and only appears under "All".
     Year          optional, e.g. "2026". Newest first.
     Link          optional URL to the PDF or repository entry.

   While THESES_SHEET_ID is blank, the section just shows "No theses listed yet."
   ─────────────────────────────────────────────────────────── */
(function () {
  const list = document.getElementById('thesis-list');
  if (!list) return;

  const THESES_SHEET_ID = '1rQbxBVtWV5pTxGHQc1rCZN_W6nDkZeW90mES8DL1Ups';
  const THESES_CSV_URL  = `https://docs.google.com/spreadsheets/d/${THESES_SHEET_ID}/gviz/tq?tqx=out:csv`;

  const LEVEL_LABELS = {
    bachelor: { en: 'Bachelor', da: 'Bachelor' },
    master:   { en: 'Master',   da: 'Kandidat' },
    phd:      { en: 'PhD',      da: 'Ph.d.' }
  };

  let theses = [];
  let currentFilter = 'all';

  const countEl = document.getElementById('count-theses');
  const setCount = n => { if (countEl) countEl.textContent = n; };

  const currentLang = () => (document.documentElement.lang === 'da' ? 'da' : 'en');

  function normalizeLevel (raw) {
    const l = (raw || '').trim().toLowerCase().replace(/[.\s]/g, '');
    if (l === 'bachelor' || l === 'bsc' || l === 'ba' || l === 'bachelors') return 'bachelor';
    if (l === 'master' || l === 'msc' || l === 'ma' || l === 'masters' || l === 'kandidat') return 'master';
    if (l === 'phd') return 'phd';
    return null;
  }

  function emptyHtml () {
    return `
      <div class="pub-empty" role="status">
        <p data-en="No theses listed yet." data-da="Ingen afhandlinger endnu.">${currentLang() === 'da' ? 'Ingen afhandlinger endnu.' : 'No theses listed yet.'}</p>
      </div>`;
  }

  function thesisHtml (t) {
    const lang = currentLang();
    const titleHtml = t.link
        ? `<a href="${escapeHtml(t.link)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t.title)}</a>`
        : escapeHtml(t.title);
    const badge = t.level
        ? `<span class="pub-type-badge ${t.level}" data-en="${LEVEL_LABELS[t.level].en}" data-da="${LEVEL_LABELS[t.level].da}">${LEVEL_LABELS[t.level][lang]}</span>`
        : '';
    const supervisor = t.supervisor
        ? `<div class="pub-venue"><span data-en="Supervisor" data-da="Vejleder">${lang === 'da' ? 'Vejleder' : 'Supervisor'}</span>: ${escapeHtml(t.supervisor)}</div>`
        : '';
    const footer = (t.year || t.link)
        ? `<div class="pub-footer">
            ${t.year ? `<span class="pub-year">${escapeHtml(t.year)}</span>` : ''}
            ${t.link ? `<div class="pub-links"><a class="pub-link" href="${escapeHtml(t.link)}" target="_blank" rel="noopener noreferrer">Link</a></div>` : ''}
          </div>`
        : '';

    return `
      <div class="pub-item" role="listitem">
        <div class="pub-header">
          ${badge}
          <div class="pub-title">${titleHtml}</div>
        </div>
        <div class="pub-authors">${escapeHtml(t.student)}</div>
        ${supervisor}
        ${footer}
      </div>`;
  }

  function applyFilter (filter) {
    currentFilter = filter;
    const shown = filter === 'all' ? theses : theses.filter(t => t.level === filter);
    list.innerHTML = shown.length ? shown.map(thesisHtml).join('') : emptyHtml();
  }

  document.querySelectorAll('.thesis-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.thesis-filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      applyFilter(btn.dataset.filter);
    });
  });

  if (!THESES_SHEET_ID) { setCount(0); applyFilter(currentFilter); return; }

  fetch(THESES_CSV_URL)
      .then(res => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.text(); })
      .then(csvText => {
        theses = csvToObjects(csvText)
            .map(row => ({
              title:      (row.title || '').trim(),
              student:    (row.student || '').trim(),
              supervisor: (row.supervisor || '').trim(),
              level:      normalizeLevel(row.level),
              year:       (row.year || '').trim(),
              link:       (row.link || '').trim()
            }))
            .filter(t => t.title && t.student)
            .sort((a, b) => (parseInt(b.year, 10) || 0) - (parseInt(a.year, 10) || 0) || a.title.localeCompare(b.title));
        setCount(theses.length);
        applyFilter(currentFilter);
      })
      .catch(err => {
        console.warn('DECO Lab: could not load theses from the Google Sheet:', err.message);
        list.innerHTML = emptyHtml();
      });
})();


/* ── 14. PAPERS / THESES TABS (Publications page) ─────────
   Shows one panel at a time. "#theses" in the URL (or a link to
   publications.html#theses) opens the Theses tab directly, and
   switching tabs keeps the URL in sync so it can be shared.
   ─────────────────────────────────────────────────────────── */
(function () {
  const tabs = Array.from(document.querySelectorAll('.output-tab'));
  if (tabs.length === 0) return;

  const panelOf = tab => document.getElementById(tab.getAttribute('aria-controls'));

  function select (name, updateUrl) {
    tabs.forEach(tab => {
      const on = tab.dataset.tab === name;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      panelOf(tab).hidden = !on;
    });
    if (updateUrl) {
      const url = name === 'theses' ? '#theses' : location.pathname + location.search;
      history.replaceState(null, '', url);
    }
  }

  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => select(tab.dataset.tab, true));
    // Arrow keys move between tabs (standard tablist behaviour).
    tab.addEventListener('keydown', e => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
      next.focus();
      select(next.dataset.tab, true);
    });
  });

  const fromHash = () => select(location.hash === '#theses' ? 'theses' : 'papers', false);
  window.addEventListener('hashchange', fromHash);
  fromHash();
})();
