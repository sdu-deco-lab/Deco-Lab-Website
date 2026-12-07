#!/usr/bin/env node
/* ============================================================
   DECO Lab · scripts/build-content.mjs
   ============================================================
   Builds the site's data-driven content:

   - Papers → the papers/ folder (one HTML page per paper, plus
     index.js, index.json, index.html and sitemap.xml). Fetched from SDU's
     Pure API and from a Google Sheet of BibTeX entries, then
     de-duplicated (Pure wins). publications.html itself is never
     touched: assets/script.js renders the list from
     papers/index.js. Pure's API key is secret, so the browser
     cannot call Pure; that's why this runs at build time.
   - Openings, Tools & Events: fetched from public Google Sheets and
     baked into their pages between the
     <!-- SSR:START:<id> / SSR:END:<id> --> markers. assets/script.js
     also fetches these live on page load and overwrites this
     snapshot; the snapshot is for crawlers that don't run
     JavaScript (most SEO/GEO bots).
   - Theses are not built here; script.js loads them live.

   Pure needs three environment variables (GitHub Secrets in CI, a
   .env file in the repo root locally):
     PURE_API_HOST           API base URL, e.g. https://<host>/ws/api
     PURE_API_KEY            API key (sent as the "api-key" header)
     PURE_RESEARCHER_UUIDS   comma-separated person UUIDs

   Run manually with: node scripts/build-content.mjs   (Node 20.12+)
   Run automatically by: .github/workflows/build-content.yml (daily)

   IMPORTANT: the Google Sheet parsing/rendering logic below
   intentionally mirrors assets/script.js (CSV parsing, the per-page
   render functions). If a sheet's column schema, or the rendered
   markup, ever changes there, update it here too.
   ============================================================ */

import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Load .env from the repo root when present (local runs). In CI the
// variables come from the workflow's env instead. Existing variables
// are never overwritten by the file.
try { process.loadEnvFile(join(ROOT, '.env')); } catch { /* no .env: fine */ }

const OPENINGS_SHEET_ID     = '17FfyO8rpIe9OoRW80KJ_q0-zDXU7T79hfy68vMS6EW4';
const TOOLS_EVENTS_SHEET_ID = '1wiH0L-UVuAURJO5VeMKwvMy9gWdsjqPel5r9zdNMTVs';
const DEFAULT_APPLY_MAIL    = 'mtmo@mmmi.sdu.dk';

const csvUrl = id => `https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:csv`;

/* ── shared parsers (mirror assets/script.js, section 10) ──── */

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

/* ── Papers: shared shape ──────────────────────────────────────
   Both sources are mapped to the same object:
     { id, source: 'pure'|'sheet', title, titleKeys, authors, venue,
       year, type: 'journal'|'conference'|'preprint', doi, url }
   titleKeys holds extra title variants used only for matching
   duplicates (e.g. Pure's title + subtitle). */

const TYPE_LABELS = { journal: 'Journal', conference: 'Conference', preprint: 'Preprint' };

/* ── Papers source 1: Pure API ─────────────────────────────── */

// Pure research-output type URI → filter type on publications.html.
// Only these types are requested; everything else (abstracts,
// posters, editorials, books, chapters, theses, …) is left out.
const PURE_TYPE_PREFIX = '/dk/atira/pure/researchoutput/researchoutputtypes/';
const PURE_TYPES = {
  'contributiontojournal/article':           'journal',
  'contributiontojournal/conferencearticle': 'conference',
  'contributiontobookanthology/conference':  'conference', // Article in proceedings
  'contributiontoconference/paper':          'conference',
  'workingpaper/workingpaper':               'preprint'
};
const PURE_PAGE_SIZE = 1000;

// Side output, not used by the site: every contributor on the fetched
// outputs, with their Pure UUID, to help find UUIDs to add to
// PURE_RESEARCHER_UUIDS. Gitignored; CI uploads it as a run artifact.
const CONTRIBUTORS_FILE = 'pure-contributors.txt';

function requireEnv (name) {
  const value = (process.env[name] || '').trim();
  if (!value) throw new Error(`${name} is not set (GitHub Secret in CI, .env locally)`);
  return value;
}

function researcherUuids () {
  return requireEnv('PURE_RESEARCHER_UUIDS').split(',').map(s => s.trim()).filter(Boolean);
}

// One POST covers every researcher: contributorUuids takes them all
// at once. A second page is only fetched if the total exceeds
// PURE_PAGE_SIZE.
async function fetchPureOutputs () {
  const host = requireEnv('PURE_API_HOST').replace(/\/+$/, '');
  const apiKey = requireEnv('PURE_API_KEY');
  const uuids = researcherUuids();
  if (uuids.length === 0) throw new Error('PURE_RESEARCHER_UUIDS contains no UUIDs');

  const items = [];
  let offset = 0;
  let count = 0;
  do {
    const res = await fetch(`${host}/research-outputs/filter`, {
      method: 'POST',
      headers: { 'api-key': apiKey, 'Accept': 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        size: PURE_PAGE_SIZE,
        offset,
        contributorUuids: uuids,
        typeUris: Object.keys(PURE_TYPES).map(t => PURE_TYPE_PREFIX + t),
        visibilities: ['FREE']
      })
    });
    if (!res.ok) {
      // Never echo the request (it carries the key); the body is Pure's error message.
      const detail = (await res.text()).slice(0, 300);
      throw new Error(`Pure API HTTP ${res.status}: ${detail}`);
    }
    const page = await res.json();
    const pageItems = Array.isArray(page.items) ? page.items : [];
    items.push(...pageItems);
    count = Number(page.count) || 0;
    offset += PURE_PAGE_SIZE;
    if (pageItems.length === 0) break;
  } while (offset < count);

  console.log(`Pure: ${count} research outputs for ${uuids.length} researchers`);

  // A paper co-authored by several lab members should only appear
  // once; dedupe defensively in case the API repeats it.
  const seen = new Set();
  return items.filter(item => !seen.has(item.uuid) && seen.add(item.uuid));
}

// Decodes the handful of entities Pure's formatted strings use, so
// escapeHtml() below doesn't double-encode them.
function decodeEntities (str) {
  return str
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
      .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
      .replace(/&amp;/g, '&');
}

// Pure text fields come in several shapes depending on the field:
// a plain string, { value }, { title }, { title: { value } }, or a
// locale map { en_GB, da_DK }. Returns plain text (tags stripped).
function text (field) {
  if (field == null) return '';
  if (typeof field === 'string') return decodeEntities(field.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
  if (typeof field !== 'object') return String(field);
  for (const key of ['value', 'title', 'text', 'en_GB', 'en_US', 'da_DK']) {
    const t = text(field[key]);
    if (t) return t;
  }
  return '';
}

function contributorName (c) {
  const n = c.name || {};
  const full = [n.firstName, n.lastName].map(text).filter(Boolean).join(' ');
  return full || text(c.authorCollaboration?.name) || '';
}

// Internal contributors reference a person, external ones an
// external person; author collaborations have neither.
function contributorUuid (c) {
  return c.person?.uuid || c.externalPerson?.uuid || c.authorCollaboration?.uuid || '';
}

function contributorKind (c) {
  if (c.person) return 'internal';
  if (c.externalPerson) return 'external';
  if (c.authorCollaboration) return 'collaboration';
  return (c.typeDiscriminator || 'unknown').replace(/ContributorAssociation$/, '').toLowerCase() || 'unknown';
}

async function writeContributorsList (items, configuredUuids) {
  const configured = new Set(configuredUuids);
  const byKey = new Map();
  for (const item of items) {
    for (const c of item.contributors || []) {
      const uuid = contributorUuid(c);
      const name = contributorName(c) || '(no name)';
      const key = uuid || `name:${name}`;
      const entry = byKey.get(key) || { name, uuid, kind: contributorKind(c), outputs: 0 };
      entry.outputs++;
      byKey.set(key, entry);
    }
  }

  const rows = [...byKey.values()].sort((a, b) =>
      configured.has(b.uuid) - configured.has(a.uuid) || b.outputs - a.outputs || a.name.localeCompare(b.name));
  const lines = [
    `# Contributors on the ${items.length} Pure research outputs fetched for the site.`,
    `# Generated ${new Date().toISOString()}. Not used by the site.`,
    '# "*" = already in PURE_RESEARCHER_UUIDS. Columns (tab-separated): mark, name, kind, uuid, outputs',
    '',
    ...rows.map(r => [configured.has(r.uuid) ? '*' : ' ', r.name, r.kind, r.uuid || '(no uuid)', r.outputs].join('\t'))
  ];
  await writeFile(join(ROOT, CONTRIBUTORS_FILE), lines.join('\n') + '\n', 'utf8');
  console.log(`Wrote ${CONTRIBUTORS_FILE} (${rows.length} contributors)`);
}

function venueOf (item) {
  return text(item.journalAssociation?.title)
      || text(item.hostPublicationTitle)
      || text(item.hostPublication)
      || text(item.event?.name)
      || (Array.isArray(item.series) ? text(item.series[0]?.name) : '')
      || '';
}

function yearOf (item) {
  const statuses = item.publicationStatuses || [];
  const status = statuses.find(s => s.current) || statuses[0];
  return status?.publicationDate?.year || item.submissionYear || null;
}

function cleanDoi (raw) {
  return (raw || '').trim().replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, '');
}

function doiOf (item) {
  const fromEv = (item.electronicVersions || []).find(ev => ev.doi)?.doi;
  const fromIds = (item.identifiers || []).find(id => /doi/i.test(id.type?.uri || ''))?.id;
  return cleanDoi(fromEv || fromIds);
}

function isHttpUrl (u) {
  return typeof u === 'string' && /^https?:\/\//i.test(u.trim());
}

function urlOf (item) {
  const candidates = [
    ...(item.links || []).map(l => l.url),
    ...(item.electronicVersions || []).map(ev => ev.link),
    item.portalUrl
  ];
  return (candidates.find(isHttpUrl) || '').trim();
}

function mapPureItem (item) {
  const typeKey = (item.type?.uri || '').replace(PURE_TYPE_PREFIX, '');
  const type = PURE_TYPES[typeKey];
  if (!type) return null;

  const title = text(item.title);
  const subTitle = text(item.subTitle);
  return {
    id: `pure-${item.uuid}`,
    source: 'pure',
    title: title || '(No title)',
    titleKeys: subTitle ? [`${title} ${subTitle}`] : [],
    authors: (item.contributors || []).map(contributorName).filter(Boolean).join(', '),
    venue: venueOf(item),
    year: Number(yearOf(item)) || null,
    type,
    doi: doiOf(item),
    url: urlOf(item)
  };
}

async function fetchPurePapers () {
  const items = await fetchPureOutputs();
  try {
    await writeContributorsList(items, researcherUuids());
  } catch (err) {
    console.error('Could not write the contributors list:', err.message);
  }
  const papers = items.map(mapPureItem).filter(Boolean);
  // An empty result almost always means a config problem (wrong
  // UUIDs, filter mismatch), not that the lab has no papers.
  if (papers.length === 0) throw new Error('Pure returned no matching papers');
  return papers;
}

/* ── Papers source 2: Google Sheet (BibTeX) ──────────────────
   A shared Google Sheet with one column, "BIB Entry", holding one
   full BibTeX entry per row. For papers that are not (yet) in Pure,
   e.g. fresh arXiv preprints. A paper that is also in Pure is
   dropped from here (see dedupePapers), so the sheet never needs
   cleaning up once Pure catches up.

   Sheet: https://docs.google.com/spreadsheets/d/1cxf-A2i6YgPBAwZ9L_K7ES4rKDCvmp8ckpk28g_pDec/edit
   It must stay shared as "Anyone with the link: Viewer".
   ─────────────────────────────────────────────────────────── */
const PAPERS_SHEET_ID = '1cxf-A2i6YgPBAwZ9L_K7ES4rKDCvmp8ckpk28g_pDec';
const BIB_COLUMN_NAME = 'bib entry';

const BIB_TYPES = {
  article:       'journal',
  inproceedings: 'conference',
  conference:    'conference',
  proceedings:   'conference',
  workshop:      'conference',
  misc:          'preprint',
  techreport:    'preprint',
  unpublished:   'preprint'
};

// LaTeX accent commands that show up in author names, e.g. {\"a},
// \'{e}, {\o}, {\aa}. Covers the common cases; the rest is dropped
// to the bare letter by the brace/backslash cleanup below.
const LATEX_ACCENTS = { '"': '\u0308', "'": '\u0301', '`': '\u0300', '^': '\u0302', '~': '\u0303', 'c': '\u0327', 'v': '\u030C', '=': '\u0304', 'r': '\u030A', 'H': '\u030B' };
const LATEX_LETTERS = { o: 'ø', O: 'Ø', aa: 'å', AA: 'Å', ae: 'æ', AE: 'Æ', ss: 'ß', l: 'ł', L: 'Ł', i: 'ı' };

function latexToText (str) {
  return str
      .replace(/\\([a-zA-Z]{1,2})\b\s*(?:\{\})?/g, (m, name) => LATEX_LETTERS[name] ?? m)
      .replace(/\\(["'`^~=]|[cvrH](?=[\s{]))\s*\{?\s*([a-zA-Z])\}?/g,
          (_, acc, letter) => (letter + LATEX_ACCENTS[acc]).normalize('NFC'))
      .replace(/\\&/g, '&').replace(/\\%/g, '%').replace(/\\_/g, '_')
      .replace(/---/g, '—').replace(/--/g, '–')
      .replace(/\\[a-zA-Z]+\s*/g, '') // any other command: drop it, keep its argument
      .replace(/[{}]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
}

// Parses one BibTeX entry: "@type{key, name = {value}, name = "value",
// name = 2024, ...}". Values may nest braces. Returns null if the
// text is not an entry.
function parseBibEntry (src) {
  const head = /@\s*(\w+)\s*[{(]\s*([^,\s]*)\s*,/.exec(src);
  if (!head) return null;
  const fields = {};
  let i = head.index + head[0].length;

  while (i < src.length) {
    const m = /\s*([\w:.-]+)\s*=\s*/y;
    m.lastIndex = i;
    const nameMatch = m.exec(src);
    if (!nameMatch) break;
    const name = nameMatch[1].toLowerCase();
    i = m.lastIndex;

    let value = '';
    if (src[i] === '{') {
      let depth = 0, j = i;
      for (; j < src.length; j++) {
        if (src[j] === '\\') { j++; continue; }
        if (src[j] === '{') depth++;
        else if (src[j] === '}' && --depth === 0) break;
      }
      value = src.slice(i + 1, j);
      i = j + 1;
    } else if (src[i] === '"') {
      let depth = 0, j = i + 1;
      for (; j < src.length; j++) {
        if (src[j] === '\\') { j++; continue; }
        if (src[j] === '{') depth++;
        else if (src[j] === '}') depth--;
        else if (src[j] === '"' && depth === 0) break;
      }
      value = src.slice(i + 1, j);
      i = j + 1;
    } else {
      const bare = /[^,}\s]*/y;
      bare.lastIndex = i;
      value = bare.exec(src)[0];
      i = bare.lastIndex;
    }
    fields[name] = latexToText(value);

    const sep = /\s*,?/y;
    sep.lastIndex = i;
    sep.exec(src);
    i = sep.lastIndex;
  }

  return { type: head[1].toLowerCase(), key: head[2], fields };
}

// "Moghaddam, Mahyar Tourchi and Tiziano Santilli" →
// "Mahyar Tourchi Moghaddam, Tiziano Santilli"
function bibAuthors (raw) {
  return (raw || '')
      .split(/\s+and\s+/i)
      .map(name => {
        const parts = name.split(',').map(s => s.trim()).filter(Boolean);
        return parts.length >= 2 ? `${parts.slice(1).join(' ')} ${parts[0]}` : parts.join(' ');
      })
      .filter(Boolean)
      .join(', ');
}

function mapBibEntry (entry) {
  const f = entry.fields;
  const isArxiv = /arxiv/i.test(f.archiveprefix || f.eprinttype || '') || /arxiv/i.test(f.journal || '');
  const arxivUrl = isArxiv && f.eprint ? `https://arxiv.org/abs/${f.eprint}` : '';
  const type = isArxiv && entry.type !== 'inproceedings' ? 'preprint' : (BIB_TYPES[entry.type] || 'conference');

  return {
    id: `sheet-${entry.key || ''}`,
    source: 'sheet',
    title: f.title || '(No title)',
    titleKeys: [],
    authors: bibAuthors(f.author || f.authors),
    venue: f.booktitle || f.journal || f.howpublished
        || (isArxiv && f.eprint ? `arXiv:${f.eprint}${f.primaryclass ? ` [${f.primaryclass}]` : ''}` : ''),
    year: parseInt(f.year, 10) || null,
    type,
    doi: cleanDoi(f.doi),
    url: (isHttpUrl(f.url) ? f.url.trim() : '') || arxivUrl
  };
}

async function fetchSheetPapers () {
  const rows = parseCsv(await fetchText(csvUrl(PAPERS_SHEET_ID)));
  if (rows.length === 0) return [];
  const col = rows[0].map(h => h.trim().toLowerCase()).indexOf(BIB_COLUMN_NAME);
  if (col === -1) throw new Error(`Papers sheet has no "${BIB_COLUMN_NAME}" column`);

  const papers = [];
  rows.slice(1).forEach((r, n) => {
    const cell = (r[col] || '').trim();
    if (!cell) return;
    const entry = parseBibEntry(cell);
    if (!entry || !entry.fields.title) {
      console.warn(`Papers sheet row ${n + 2}: not a BibTeX entry with a title, skipped`);
      return;
    }
    const paper = mapBibEntry(entry);
    if (paper.id === 'sheet-') paper.id = `sheet-row${n + 2}`;
    papers.push(paper);
  });
  console.log(`Google Sheet: ${papers.length} papers`);
  return papers;
}

/* ── Papers: merge + dedupe ──────────────────────────────────
   Two papers are the same if they share a DOI, or if their titles
   match once lowercased, accents removed and everything but letters
   and digits dropped ("Foo: A Bar" == "foo - a bar"). Pure always
   wins: its papers go in first and are never dropped; a sheet entry
   matching anything already kept is dropped. */

function normTitle (s) {
  return (s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function dedupeKeys (p) {
  const keys = [];
  if (p.doi) keys.push(`doi:${p.doi.toLowerCase()}`);
  for (const t of [p.title, ...p.titleKeys]) {
    const n = normTitle(t);
    if (n.length >= 10) keys.push(`title:${n}`); // skip near-empty titles: too likely to collide
  }
  return keys;
}

function dedupePapers (purePapers, sheetPapers) {
  const seen = new Set();
  const kept = [];
  let dropped = 0;
  for (const p of [...purePapers, ...sheetPapers]) {
    const keys = dedupeKeys(p);
    if (p.source !== 'pure' && keys.some(k => seen.has(k))) {
      console.log(`  duplicate (already in Pure or the sheet), skipped: ${p.title}`);
      dropped++;
      continue;
    }
    keys.forEach(k => seen.add(k));
    kept.push(p);
  }
  console.log(`Papers: ${purePapers.length} from Pure + ${sheetPapers.length} from the sheet, ${dropped} duplicates dropped → ${kept.length}`);
  return kept;
}

/* ── Papers: output folder ───────────────────────────────────
   Everything goes into papers/ (committed by the workflow); no other
   file is touched:
     papers/index.js       the list publications.html loads (script.js §7–9)
     papers/index.json     the same list as JSON, for crawlers / agents
     papers/index.html     static list of every paper, for crawlers / no-JS
     papers/<slug>.html    one page per paper, with citation meta tags
     papers/sitemap.xml    referenced from robots.txt
   Output is deterministic (sorted, no timestamps), so a run with no
   new data changes nothing and the workflow makes no commit.
   ─────────────────────────────────────────────────────────── */
const PAPERS_DIR = 'papers';
const SITE_URL = 'https://decolab.dk';

function slugify (s) {
  return (s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '') || 'untitled';
}

function paperCardHtml (p, titleHref) {
  const titleHtml = titleHref
      ? `<a href="${escapeHtml(titleHref)}">${escapeHtml(p.title)}</a>`
      : escapeHtml(p.title);
  const linksHtml = [
    p.doi ? `<a class="pub-link" href="https://doi.org/${escapeHtml(p.doi)}" target="_blank" rel="noopener noreferrer">DOI</a>` : '',
    p.url ? `<a class="pub-link" href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer">Link</a>` : ''
  ].filter(Boolean).join('');

  return `
      <div class="pub-item" role="listitem" data-type="${p.type}">
        <div class="pub-header">
          <span class="pub-type-badge ${p.type}">${TYPE_LABELS[p.type]}</span>
          <div class="pub-title">${titleHtml}</div>
        </div>
        ${p.authors ? `<div class="pub-authors">${escapeHtml(p.authors)}</div>` : ''}
        ${p.venue ? `<div class="pub-venue">${escapeHtml(p.venue)}</div>` : ''}
        <div class="pub-footer">
          ${p.year ? `<span class="pub-year">${p.year}</span>` : ''}
          ${linksHtml ? `<div class="pub-links">${linksHtml}</div>` : ''}
        </div>
      </div>`;
}

// Shared page shell for papers/*.html. Pages live one folder down,
// hence the ../ asset paths. The inline script applies the saved
// theme the same way assets/script.js does.
function pageShell ({ title, description, canonical, head = '', body }) {
  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <link rel="canonical" href="${escapeHtml(canonical)}" />
  <link rel="icon" type="image/svg+xml" href="../assets/favicon.svg" />
  <meta name="robots" content="index, follow" />
  <meta property="og:site_name" content="DECO Lab · SDU" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:url" content="${escapeHtml(canonical)}" />
${head}  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Work+Sans:wght@300..700&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="../assets/style.css" />
  <script>(function(){var t=null;try{t=localStorage.getItem('deco-theme')}catch(e){}if(t!=='dark'&&t!=='light')t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.setAttribute('data-theme',t)})();</script>
</head>
<body data-page="publications">
<main id="main">
  <section class="section section-publications">
    <div class="container">
${body}
    </div>
  </section>
</main>
</body>
</html>
`;
}

function paperPageHtml (p) {
  const canonical = `${SITE_URL}/${PAPERS_DIR}/${p.file}`;
  const description = `${TYPE_LABELS[p.type]}${p.authors ? ` by ${p.authors}` : ''}. `
      + [p.venue, p.year].filter(Boolean).join(', ') + (p.venue || p.year ? '. ' : '') + 'DECO Lab, SDU.';

  // Google Scholar / Zotero citation tags.
  const meta = [
    ['citation_title', p.title],
    ...p.authors.split(', ').filter(Boolean).map(a => ['citation_author', a]),
    p.year && ['citation_publication_date', String(p.year)],
    p.venue && p.type === 'journal' && ['citation_journal_title', p.venue],
    p.venue && p.type === 'conference' && ['citation_conference_title', p.venue],
    p.doi && ['citation_doi', p.doi]
  ].filter(Boolean).map(([name, content]) => `  <meta name="${name}" content="${escapeHtml(content)}" />\n`).join('');

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'ScholarlyArticle',
    headline: p.title,
    name: p.title,
    author: p.authors.split(', ').filter(Boolean).map(name => ({ '@type': 'Person', name })),
    ...(p.year ? { datePublished: String(p.year) } : {}),
    ...(p.venue ? { isPartOf: { '@type': p.type === 'journal' ? 'Periodical' : 'CreativeWork', name: p.venue } } : {}),
    ...(p.doi ? { sameAs: `https://doi.org/${p.doi}` } : {}),
    ...(p.url ? { url: p.url } : {})
  };
  const head = meta + `  <meta property="og:type" content="article" />\n`
      + `  <script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>\n`;

  return pageShell({
    title: `${p.title} – DECO Lab · SDU`,
    description,
    canonical,
    head,
    body: `      <p><a href="../publications.html">← All publications</a></p>
      <div class="section-header">
        <span class="section-label">${TYPE_LABELS[p.type]}</span>
        <h1>${escapeHtml(p.title)}</h1>
      </div>
      <div class="pub-list" role="list">${paperCardHtml(p, p.url)}
      </div>`
  });
}

function papersIndexHtml (papers) {
  return pageShell({
    title: 'All papers – DECO Lab · SDU',
    description: 'Every paper by DECO Lab at SDU Software Engineering.',
    canonical: `${SITE_URL}/${PAPERS_DIR}/`,
    body: `      <p><a href="../publications.html">← Publications</a></p>
      <div class="section-header">
        <span class="section-label">Output</span>
        <h1>All papers</h1>
      </div>
      <div class="pub-list" role="list">${papers.map(p => paperCardHtml(p, p.file)).join('')}
      </div>`
  });
}

function papersSitemapXml (papers) {
  const urls = [`${SITE_URL}/${PAPERS_DIR}/`, ...papers.map(p => `${SITE_URL}/${PAPERS_DIR}/${p.file}`)];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => `  <url><loc>${escapeHtml(u)}</loc></url>`).join('\n')}
</urlset>
`;
}

async function writePapersFolder (papers) {
  const dir = join(ROOT, PAPERS_DIR);
  await mkdir(dir, { recursive: true });

  papers.sort((a, b) => (b.year || 0) - (a.year || 0) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));

  // File names: <year>-<title-slug>.html, numbered on a clash.
  const used = new Set(['index.html']);
  for (const p of papers) {
    const base = `${p.year || 'nd'}-${slugify(p.title)}`;
    let file = `${base}.html`;
    for (let n = 2; used.has(file); n++) file = `${base}-${n}.html`;
    used.add(file);
    p.file = file;
  }

  const outputs = new Map();
  for (const p of papers) outputs.set(p.file, paperPageHtml(p));
  outputs.set('index.html', papersIndexHtml(papers));
  outputs.set('sitemap.xml', papersSitemapXml(papers));
  const list = papers.map(p => ({
    id: p.id,
    source: p.source,
    title: p.title,
    authors: p.authors,
    venue: p.venue,
    year: p.year,
    type: p.type,
    doi: p.doi,
    url: p.url,
    page: `${PAPERS_DIR}/${p.file}`
  }));
  const listJson = JSON.stringify(list, null, 2);
  outputs.set('index.json', listJson + '\n');
  // Same list as a script, which publications.html loads with a
  // <script> tag: unlike fetch(), that also works when the page is
  // opened straight from disk (file://) for a local preview.
  outputs.set('index.js', `/* Generated by scripts/build-content.mjs. Do not edit. */\nwindow.DECO_PAPERS = ${listJson.replace(/</g, '\\u003c')};\n`);

  // Remove pages of papers that are no longer in either source.
  let removed = 0;
  for (const name of await readdir(dir)) {
    if (!outputs.has(name) && /\.html$/.test(name)) {
      await rm(join(dir, name));
      removed++;
    }
  }

  // Only rewrite files whose content changed.
  let written = 0;
  for (const [name, content] of outputs) {
    const path = join(dir, name);
    const current = await readFile(path, 'utf8').catch(() => null);
    if (current !== content) {
      await writeFile(path, content, 'utf8');
      written++;
    }
  }
  console.log(`Wrote ${PAPERS_DIR}/: ${papers.length} papers, ${written} files changed, ${removed} removed`);
}

/* ── Openings (mirrors section 11) ───────────────────────────── */

function isPastDeadline (dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const todayStr = new Date().toISOString().slice(0, 10);
  return dateStr < todayStr;
}

function formatDeadline (dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return 'Rolling basis';
  const d = new Date(dateStr + 'T00:00:00Z');
  const formatted = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return `Deadline: ${formatted}`;
}

function renderOpenings (rows) {
  const openings = rows.filter(r => r.title);
  if (openings.length === 0) {
    return `
        <div class="empty-state fade-in" role="status">
          <i data-lucide="inbox" aria-hidden="true"></i>
          <h3>No open positions right now</h3>
          <p>We are always open to spontaneous applications — drop us an email!</p>
          <a href="mailto:${DEFAULT_APPLY_MAIL}" class="btn btn-primary">Contact us</a>
        </div>`;
  }

  return openings.map(row => {
    const deadlineDate = (row['deadline date'] || '').trim();
    const statusClosed = (row.status || '').trim().toLowerCase() === 'closed';
    const isClosed = statusClosed || isPastDeadline(deadlineDate);
    const badge = isClosed ? 'Closed' : 'Open';
    const title = row.title || '';
    const deadline = formatDeadline(deadlineDate);
    const location = row.location || '';
    const type = row.type || '';
    const desc = row.description || '';
    const email = row['apply email'] || DEFAULT_APPLY_MAIL;
    const link = (row.link || '').trim();

    return `
        <article class="opening-card fade-in${isClosed ? ' closed' : ''}">
          <div class="opening-header">
            <div>
              <span class="opening-badge ${isClosed ? 'closed' : 'open'}">${escapeHtml(badge)}</span>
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
            ${link ? `<a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">View posting</a>` : ''}
            <a href="mailto:${escapeHtml(email)}" class="btn btn-primary btn-sm">Apply / enquire</a>
          </div>
        </article>`;
  }).join('');
}

/* ── Tools & Events (mirrors section 12) ─────────────────────── */

const ICONS = { tool: 'package', workshop: 'users', summerschool: 'graduation-cap' };
const EMPTY_MSG = {
  tool: 'No tools listed yet.',
  workshop: 'No workshops listed yet.',
  summerschool: 'No summer schools yet.'
};

function normalizeCategory (raw) {
  const c = (raw || '').trim().toLowerCase();
  if (c === 'tool' || c === 'tools') return 'tool';
  if (c === 'workshop' || c === 'workshops') return 'workshop';
  if (c === 'summer school' || c === 'summer schools' || c === 'summerschool') return 'summerschool';
  return null;
}

function teCardHtml (item) {
  const isExternal = /^https?:\/\//i.test(item.link);
  const titleHtml = item.link
      ? `<a href="${escapeHtml(item.link)}"${isExternal ? ' target="_blank" rel="noopener noreferrer"' : ''}>${escapeHtml(item.title)}</a>`
      : escapeHtml(item.title);

  return `
      <article class="te-card fade-in">
        <div class="te-card-icon"><i data-lucide="${ICONS[item.category]}" aria-hidden="true"></i></div>
        <h4 class="te-card-title">${titleHtml}</h4>
        ${item.date ? `<span class="te-card-date">${escapeHtml(item.date)}</span>` : ''}
        ${item.description ? `<p class="te-card-desc">${escapeHtml(item.description)}</p>` : ''}
      </article>`;
}

function renderTeGrid (items, category) {
  if (items.length === 0) return `<p class="te-empty">${escapeHtml(EMPTY_MSG[category])}</p>`;
  return items.map(teCardHtml).join('');
}

/* ── file I/O: replace content between SSR markers ───────────── */

async function replaceBetweenMarkers (relPath, markerId, innerHtml) {
  const filePath = join(ROOT, relPath);
  const html = await readFile(filePath, 'utf8');
  const startTag = `<!-- SSR:START:${markerId} -->`;
  const endTag = `<!-- SSR:END:${markerId} -->`;
  const start = html.indexOf(startTag);
  const end = html.indexOf(endTag);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`Markers for "${markerId}" not found (or out of order) in ${relPath}`);
  }
  const before = html.slice(0, start + startTag.length);
  const after = html.slice(end);
  const updated = `${before}\n${innerHtml}\n        ${after}`;
  await writeFile(filePath, updated, 'utf8');
  console.log(`Updated ${relPath} (#${markerId})`);
}

async function fetchText (url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res.text();
}

/* ── main ─────────────────────────────────────────────────────── */

async function main () {
  // Papers (Pure + Google Sheet → papers/). Both sources must load:
  // writing a list from only one would delete the other's pages, so
  // on any failure the last good papers/ folder is kept as-is.
  const [pure, sheet] = await Promise.allSettled([fetchPurePapers(), fetchSheetPapers()]);
  if (pure.status === 'rejected') console.error('Papers: Pure failed:', pure.reason?.message);
  if (sheet.status === 'rejected') console.error('Papers: Google Sheet failed:', sheet.reason?.message);
  if (pure.status === 'fulfilled' && sheet.status === 'fulfilled') {
    try {
      await writePapersFolder(dedupePapers(pure.value, sheet.value));
    } catch (err) {
      console.error('Papers: could not write the papers folder:', err.message);
      process.exitCode = 1;
    }
  } else {
    console.error('Papers build failed, leaving papers/ as-is.');
    process.exitCode = 1;
  }

  // Theses: no build step. script.js loads them live from their
  // Google Sheet, so publications.html is never rewritten.

  // Openings
  try {
    const csvText = await fetchText(csvUrl(OPENINGS_SHEET_ID));
    const rows = csvToObjects(csvText);
    await replaceBetweenMarkers('openings.html', 'openings-list', renderOpenings(rows));
  } catch (err) {
    console.error('Openings build failed, leaving existing content as-is:', err.message);
  }

  // Tools & Events
  try {
    const csvText = await fetchText(csvUrl(TOOLS_EVENTS_SHEET_ID));
    const buckets = { tool: [], workshop: [], summerschool: [] };
    csvToObjects(csvText).forEach(row => {
      const category = normalizeCategory(row.category);
      const title = (row.title || '').trim();
      if (!category || !title) return;
      buckets[category].push({
        category, title,
        description: (row.description || '').trim(),
        link: (row.link || '').trim(),
        date: (row.date || '').trim()
      });
    });
    await replaceBetweenMarkers('tools-events.html', 'te-tools-grid', renderTeGrid(buckets.tool, 'tool'));
    await replaceBetweenMarkers('tools-events.html', 'te-workshops-grid', renderTeGrid(buckets.workshop, 'workshop'));
    await replaceBetweenMarkers('tools-events.html', 'te-summerschools-grid', renderTeGrid(buckets.summerschool, 'summerschool'));
  } catch (err) {
    console.error('Tools & Events build failed, leaving existing content as-is:', err.message);
  }

  console.log('Done.');
}

main();
