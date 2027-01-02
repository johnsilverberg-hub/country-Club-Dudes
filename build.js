// Builds the static site into dist/. No dependencies: run `node build.js`.
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, 'src');
const OUT = path.join(__dirname, 'dist');
const readList = (file) => JSON.parse(fs.readFileSync(path.join(SRC, file), 'utf8'))
  .sort((a, b) => a.name.localeCompare(b.name));
const clubs = readList('clubs.json');
// New construction communities. Same fields as a club, plus an optional "status" like "Now selling".
const developments = readList('developments.json');
// Site-wide settings: live URL, Google Analytics / Search Console, home page bios and client quote.
const SITE_CFG = JSON.parse(fs.readFileSync(path.join(SRC, 'site.json'), 'utf8'));
const SITE = SITE_CFG.url.replace(/\/$/, '');

// The Journal: one Markdown file per article in src/journal/ (see src/journal/README.md).
// Front matter between --- lines: title, description, date (YYYY-MM-DD), author, topic, image, clubs, draft.
const JOURNAL_DIR = path.join(SRC, 'journal');
function readPost(file) {
  const raw = fs.readFileSync(path.join(JOURNAL_DIR, file), 'utf8').replace(/\r\n/g, '\n');
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  const meta = {};
  if (m) m[1].split('\n').forEach((line) => { const i = line.indexOf(':'); if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, ''); });
  const body = m ? m[2] : raw;
  const words = body.split(/\s+/).filter(Boolean).length;
  return {
    slug: file.replace(/\.md$/, ''), title: meta.title || file, description: meta.description || '',
    date: meta.date || '', updated: meta.updated || '', author: meta.author || 'The Country Club Dudes', topic: meta.topic || 'Buying guide',
    image: meta.image || ['jpg', 'png', 'webp'].map((x) => `journal/${file.replace(/\.md$/, '')}.${x}`).find((f) => fs.existsSync(path.join(__dirname, 'src', 'images', f))) || '', clubs: (meta.clubs || '').split(',').map((x) => x.trim()).filter(Boolean),
    draft: /^(true|yes)$/i.test(meta.draft || ''), minutes: Math.max(1, Math.round(words / 230)), body,
  };
}
const POSTS = (fs.existsSync(JOURNAL_DIR) ? fs.readdirSync(JOURNAL_DIR).filter((f) => f.endsWith('.md') && f !== 'README.md') : [])
  .map(readPost).filter((p) => !p.draft && p.date).sort((a, b) => b.date.localeCompare(a.date));
// The Search menu and its pages (see src/search.json).
const SEARCH = JSON.parse(fs.readFileSync(path.join(SRC, 'search.json'), 'utf8'));
const FEATURES = [...SEARCH.lifestyle, ...SEARCH.membership];
// Optional src/idx.json (results URL and saved-link URLs) from an IDX sync step; not used by default.
const IDX = fs.existsSync(path.join(SRC, 'idx.json')) ? JSON.parse(fs.readFileSync(path.join(SRC, 'idx.json'), 'utf8')) : { links: {} };
// MLS subdivision names per club / community, used to link each page to its live IDX search.
const SUBS = fs.existsSync(path.join(SRC, 'idx-subdivisions.json')) ? JSON.parse(fs.readFileSync(path.join(SRC, 'idx-subdivisions.json'), 'utf8')) : {};
// A link to the IDX Broker results page with these search fields (plus heroSearch.fixed).
function idxUrl(pairs) {
  const hs = SEARCH.heroSearch || {};
  const base = hs.action || IDX.resultsUrl;
  if (!base) return '';
  const u = new URL(base);
  Object.entries(hs.fixed || {}).forEach(([k, v]) => u.searchParams.append(k, v));
  pairs.forEach(([k, v]) => u.searchParams.append(k, v));
  return u.toString();
}
// An entry is a list of names, or { "city": ..., "names": [...], "dev": [...] }. Every search is limited to the
// town the club or community is in (its "town" field), so a common name like "STONEBRIDGE" doesn't pull
// homes from other towns. "city" overrides that: a town, a list of towns (any of them), or [] for no
// town filter. City IDs come from heroSearch.cityIds.
const cityIds = () => (SEARCH.heroSearch || {}).cityIds || {};
const communityUrl = (slug, town) => {
  const e = SUBS[slug];
  const names = Array.isArray(e) ? e : (e && e.names) || [];
  // "dev" (MLS Development Name) wins over subdivision names: agents tag a club's listings with it far
  // more reliably than the plat names (Boca West: 27 active by development name vs 1 by subdivision).
  const dev = (e && !Array.isArray(e) && e.dev) || [];
  if (!names.length && !dev.length && !(e && (e.cityOnly || e.contains))) return '';
  const towns = e && !Array.isArray(e) && e.city !== undefined ? [].concat(e.city) : [town].filter(Boolean);
  const ids = towns.map((t) => {
    const id = cityIds()[t];
    if (!id) console.warn(`IDX: no city ID for "${t}" (${slug}); add it to heroSearch.cityIds in src/search.json.`);
    return id;
  }).filter(Boolean);
  // cityOnly: search the whole town (e.g. the City of Atlantis), no development or subdivision filter.
  // contains: subdivision names that CONTAIN these words (IDX aw_ field), for communities with too many
  // plat names to list exactly (Palm-Aire has 100+ numbered condo plats; a URL over ~4,000 characters fails).
  const contains = (e && !Array.isArray(e) && e.contains) || [];
  const fields = e && e.cityOnly ? [] : contains.length ? contains.map((v) => ['aw_subdivision[]', v]) : dev.length ? dev.map((v) => ['a_customPropertyDevelopmentName[]', v]) : names.map((v) => ['a_subdivision[]', v]);
  return idxUrl([...ids.map((id) => ['city[]', id]), ...fields]);
};
const allHomesUrl = () => idxUrl(Object.values(cityIds()).map((id) => ['city[]', id]));
// Communities without a club: same fields as a club (name, slug, town, blurb, tags, idx, photo).
const communities = readList('communities.json');
// Full guides: src/guides/<slug>.json adds guide fields (intro, stats, scorecard, courses, memberNotes,
// homes, location, faq, sources, seoDescription) to the club or community with that slug.
// Kept out of clubs.json so long guide text doesn't crowd the one-line club list.
const GUIDES_DIR = path.join(SRC, 'guides');
if (fs.existsSync(GUIDES_DIR)) {
  const bySlug = Object.fromEntries([...clubs, ...communities].map((x) => [x.slug, x]));
  for (const f of fs.readdirSync(GUIDES_DIR).filter((n) => n.endsWith('.json'))) {
    const target = bySlug[f.replace(/\.json$/, '')];
    if (!target) throw new Error(`src/guides/${f} doesn't match a club or community slug`);
    Object.assign(target, JSON.parse(fs.readFileSync(path.join(GUIDES_DIR, f), 'utf8')));
  }
}
const COMMS = { base: '/communities/', label: 'Communities' };
const CLUBS = { base: '/clubs/', label: 'Clubs' };
const DEVS = { base: '/new-developments/', label: 'New developments' };
// Beach condo buildings, Deerfield Beach to Jupiter Island (src/beach.json). Towns keep their file order (south to north).
const BEACH = fs.existsSync(path.join(SRC, 'beach.json')) ? JSON.parse(fs.readFileSync(path.join(SRC, 'beach.json'), 'utf8')) : { towns: [], buildings: [] };
const BEACH_BASE = '/beach/';
const beachTown = (t) => BEACH.towns.find((x) => x.town === t) || {};
// Live IDX search for one building: exact MLS subdivision names when given, otherwise an address search inside the town ZIP.
const buildingUrl = (b) => {
  if ((b.mls || []).length) return idxUrl([['zipcode[]', beachTown(b.town).zip], ...b.mls.map((v) => ['a_subdivision[]', v])].filter(([, v]) => v));
  if (!(b.search || []).length) return '';
  return idxUrl([['zipcode[]', beachTown(b.town).zip], ...b.search.map((v) => ['aw_address[]', v])].filter(([, v]) => v));
};
const townBuildings = (t) => BEACH.buildings.filter((b) => b.town === t);
// Every listed building in a town at once (address search only).
const townBeachUrl = (t) => {
  const list = townBuildings(t);
  const addrs = list.flatMap((b) => b.search || []);
  return addrs.length ? idxUrl([['zipcode[]', beachTown(t).zip], ...addrs.map((v) => ['aw_address[]', v])]) : '';
};

// Town pages (/towns/<slug>/): every club and community in one town, for searches like
// "Boca Raton country club homes for sale". Towns with fewer than two places get no page.
const townSlug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const TOWNS = (() => {
  const t = {};
  for (const c of clubs) (t[c.town] = t[c.town] || { clubs: [], communities: [] }).clubs.push(c);
  for (const c of communities) (t[c.town] = t[c.town] || { clubs: [], communities: [] }).communities.push(c);
  return Object.entries(t).filter(([, v]) => v.clubs.length + v.communities.length >= 2)
    .map(([name, v]) => ({ name, slug: townSlug(name), ...v }))
    .sort((a, b) => b.clubs.length - a.clubs.length || a.name.localeCompare(b.name));
})();
const townHref = (town) => (TOWNS.some((t) => t.name === town) ? `/towns/${townSlug(town)}/` : '');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function write(rel, html) {
  // Canonical and share-preview URL for this page, from its path in dist/.
  const urlPath = '/' + rel.replace(/index\.html$/, '').replace(/^\/+/, '');
  if (typeof html === 'string') html = html.split('__PAGE_URL__').join(SITE + (rel === '404.html' ? '/' : urlPath));
  const file = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
}

// ---------------------------------------------------------------------------
// Design layer (design-refresh). Layout and styling only: the data files,
// the Club Match form fields and the Netlify form setup are unchanged.
// ---------------------------------------------------------------------------

// Logo: drop the files into src/images and they're used automatically.
// Until then a text wordmark stands in.
const hasImage = (f) => fs.existsSync(path.join(SRC, 'images', f));
// Brand rule: always the full stacked logo. The key icon on its own is only for spots
// where the full logo can't fit, or as a design accent (e.g. behind empty photo slots).
const LOGO = ['ccd-logo-stacked-light.svg', 'ccd-logo-stacked-light.png'].find(hasImage);
const brandMark = () => LOGO
  ? `<img src="/images/${LOGO}" alt="Country Club Dudes" class="logo">`
  : `<span class="wordmark">Country Club Dudes<small>Premier Listings</small></span>`;

// Photo slots: shows the image when the file exists, otherwise a labeled placeholder.
// Photo slot: shows the image when the file exists. With no photo, nothing is shown (the hero goes
// single-column via heroClass), so no placeholder ever appears on the live site.
function photo(file, alt, label, cls = 'ph') {
  if (file && hasImage(file)) return `<div class="${cls === 'ph' ? 'hero-photo' : cls}"><img src="/images/${esc(file)}" alt="${esc(alt)}"${cls === 'ph' ? ' fetchpriority="high"' : ' loading="lazy"'}></div>`;
  return '';
}
const heroClass = (file) => (file && hasImage(file) ? '' : ' no-photo');

// Photos of John and Shawn. Real, unedited photos only. Drop files in src/images/dudes/ and they
// show up on their own: john-face.jpg / shawn-face.jpg (upright, chest up; else john.jpg / shawn.jpg
// are used), together.jpg (both of them, sideways: home page), thanks.jpg (handshake or wave:
// thank-you pages), match.jpg (both, upright: Club Match section), journal.jpg (both, square:
// article Club Match box), clubs/<club slug>.jpg (both of them at that club: its page).
const FACES = {
  shawn: ['dudes/shawn-face.jpg', 'shawn.jpg'].find(hasImage),
  john: ['dudes/john-face.jpg', 'john.jpg'].find(hasImage),
};
const NAMES = { shawn: 'Shawn Miller', john: 'John Silverberg' };
// Optional caption per club photo (src/images/dudes/captions.json, {"club-slug": "John at {club} ..."}).
// Use it when the photo isn't of both of them.
const DUDE_CAPTIONS = fs.existsSync(path.join(SRC, 'images', 'dudes', 'captions.json')) ? JSON.parse(fs.readFileSync(path.join(SRC, 'images', 'dudes', 'captions.json'), 'utf8')) : {};
function faces(size = 'md', first = null) {
  const keys = (first === 'john' ? ['john', 'shawn'] : ['shawn', 'john']).filter((k) => FACES[k]);
  return keys.length ? `<span class="faces faces-${size}">${keys.map((k) => `<img src="/images/${FACES[k]}" alt="${NAMES[k]}" loading="lazy" width="96" height="96">`).join('')}</span>` : '';
}
// "Rather talk?" line under the forms, with both faces so people see who they're talking to.
function dudesLine(club = null) {
  return `<div class="dudes-line">${faces('md', ownerOf(club))}<p class="contact-line">${callLine(club, 'Rather talk?')}</p></div>`;
}
function dudesFigure(file, alt, caption, cls = 'dudes-figure') {
  return file && hasImage(file) ? `<figure class="${cls}"><img src="/images/${esc(file)}" alt="${esc(alt)}" loading="lazy">${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>` : '';
}

// Instagram feed for "Inside the gates". Sign up at behold.so, connect @countryclubdudes,
// create a JSON feed, and paste its feed ID here. Leave empty to show the linked reel tiles only.
const BEHOLD_FEED_ID = '';

// Hero background video. Put the files in src/images/hero/:
//   hero.mp4 (H.264, 1920x1080, 15-20s loop, muted, ~3-5 MB), optional hero.webm,
//   hero-poster.jpg (a still frame, shown while loading, on phones, and for reduced motion).
function heroMedia() {
  const poster = ['hero/hero-poster.jpg', 'hero/hero-poster.webp'].find(hasImage);
  const mp4 = hasImage('hero/hero.mp4'), webm = hasImage('hero/hero.webm');
  const bg = poster ? `<img class="hero-poster" src="/images/${poster}" alt="" fetchpriority="high">` : '';
  if (!mp4 && !webm) {
    return `<div class="hero-media" aria-hidden="true">${bg}${poster ? '' : '<span class="hero-media-note">[Background video] 15–20 second slow-pan loop of club footage</span>'}</div>`;
  }
  return `<div class="hero-media" aria-hidden="true">${bg}
      <video class="hero-video" muted loop playsinline preload="none"${poster ? ` poster="/images/${poster}"` : ''}>
        ${webm ? '<source data-src="/images/hero/hero.webm" type="video/webm">' : ''}
        ${mp4 ? '<source data-src="/images/hero/hero.mp4" type="video/mp4">' : ''}
      </video>
    </div>
    <button class="hero-pause" type="button" aria-label="Pause background video" hidden>Pause</button>`;
}

const PHONES = { shawn: ['(201) 446-0393', '+12014460393'], john: ['(973) 479-9839', '+19734799839'] };

// Clubs where one of the Dudes is the lead contact (the other helps). On these pages that person is named
// first in the "call or text" lines and messages. Their forms still post to "club-match", so the usual
// email alerts never stop, and the browser also sends a copy to "<key>-leads" (e.g. "shawn-leads") so
// that person can get an email alert of their own. Follow Up Boss gets one lead, tagged "Lead for Shawn"
// (see netlify/functions/submission-created.mjs). Every other club is unchanged.
const LEAD_OWNER = { 'hunters-run': 'shawn' };
const FIRST = { shawn: 'Shawn', john: 'John' };
const ownerOf = (club) => (club && LEAD_OWNER[club.slug]) || null;
const otherOf = (o) => (o === 'shawn' ? 'john' : 'shawn');
const whoReaches = (club) => (ownerOf(club) ? `${FIRST[ownerOf(club)]} or ${FIRST[otherOf(ownerOf(club))]}` : 'John or Shawn');
// Hidden extras for a lead-owner club's forms: who the lead is for, and the form that gets the copy.
const ownerFields = (club) => (ownerOf(club) ? `
      <input type="hidden" name="lead_for" value="${FIRST[ownerOf(club)]}">` : '');
const copyAttr = (club) => (ownerOf(club) ? ` data-copy="${ownerOf(club)}-leads"` : '');
// Netlify only accepts posts to forms it saw at deploy time, so each copy form is declared once, hidden.
function copyForm(club) {
  const o = ownerOf(club);
  if (!o) return '';
  return `<form name="${o}-leads" data-netlify="true" netlify-honeypot="company" hidden><input name="company"><input name="club"><input name="request"><input name="lead_for"><input name="focus"><input name="area"><input name="budget"><input name="membership"><input name="name"><input name="phone"><input name="email"><input name="consent"></form>`;
}
function callLine(club, lead) {
  const o = ownerOf(club) || 'shawn', x = otherOf(o);
  return `${lead} Call or text ${FIRST[o]} at <a class="text-link" href="tel:${PHONES[o][1]}">${PHONES[o][0]}</a> or ${FIRST[x]} at <a class="text-link" href="tel:${PHONES[x][1]}">${PHONES[x][0]}</a>.`;
}

// Towns listed south to north along the county. A town not listed here sorts after these, A to Z.
const TOWN_ORDER = [
  'Pembroke Pines', 'Weston', 'Davie', 'Fort Lauderdale', 'Pompano Beach', 'Coral Springs', 'Deerfield Beach', 'Parkland', 'Boca Raton', 'Highland Beach', 'Delray Beach', 'Gulf Stream', 'Boynton Beach', 'Ocean Ridge',
  'Lantana', 'Manalapan', 'Lake Worth', 'Lake Worth Beach', 'Atlantis', 'Greenacres', 'Wellington',
  'Royal Palm Beach', 'Loxahatchee', 'Westlake', 'West Palm Beach', 'Palm Beach', 'Riviera Beach',
  'Lake Park', 'North Palm Beach', 'Palm Beach Gardens', 'Juno Beach', 'Jupiter', 'Jupiter Island', 'Tequesta',
];
const townRank = (t) => { const i = TOWN_ORDER.indexOf(t); return i === -1 ? TOWN_ORDER.length : i; };
const townSort = (a, b) => townRank(a) - townRank(b) || a.localeCompare(b);

// Clubs grouped by town, south to north. bySize: biggest towns first (used to pick home page reels).
function byTown(list, { bySize = false } = {}) {
  const groups = {};
  for (const c of list) (groups[c.town] = groups[c.town] || []).push(c);
  return Object.entries(groups).sort((a, b) => (bySize ? b[1].length - a[1].length : 0) || townSort(a[0], b[0]));
}

// Google shows about 60 characters of a title. Use the first version that fits, else the last (shortest).
const TITLE_MAX = 60;
const fitTitle = (...options) => options.find((t) => t.length <= TITLE_MAX) || options[options.length - 1];

function layout({ title, description, body, image, type = 'website', noindex = false, jsonld = '' }) {
  const shareImg = SITE + '/images/' + (image && hasImage(image) ? image : 'share/ccd-share.jpg');
  const ga = SITE_CFG.googleAnalyticsId;
  const gtm = SITE_CFG.googleTagManagerId;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
${gtm ? `<!-- Google Tag Manager -->
<script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${esc(gtm)}');</script>
<!-- End Google Tag Manager -->` : ''}
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${noindex ? '<meta name="robots" content="noindex">' : '<link rel="canonical" href="__PAGE_URL__">'}
<meta property="og:site_name" content="Country Club Dudes">
<meta property="og:type" content="${type}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="__PAGE_URL__">
<meta property="og:image" content="${shareImg}">
<meta name="twitter:card" content="summary_large_image">
${SITE_CFG.googleSiteVerification ? `<meta name="google-site-verification" content="${esc(SITE_CFG.googleSiteVerification)}">` : ''}
${ga ? `<script async src="https://www.googletagmanager.com/gtag/js?id=${esc(ga)}"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${esc(ga)}');</script>` : ''}
${jsonld ? `<script type="application/ld+json">${jsonld.replace(/</g, '\\u003c')}</script>` : ''}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Lora:ital,wght@0,400;0,500;0,600;1,400&family=Poppins:wght@300;400;500&family=Archivo:wght@500;600&display=swap">
<link rel="stylesheet" href="/styles.css">
<link rel="icon" type="image/png" href="/images/favicon.png">
<link rel="apple-touch-icon" href="/images/apple-touch-icon.png">
</head>
<body>
${gtm ? `<!-- Google Tag Manager (noscript) -->
<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=${esc(gtm)}" height="0" width="0" style="display:none;visibility:hidden"></iframe></noscript>
<!-- End Google Tag Manager (noscript) -->` : ''}
<header class="top">
  <div class="wrap">
    <a class="brand" href="/" aria-label="Country Club Dudes home">${brandMark()}</a>
    <button class="menu-toggle" type="button" aria-expanded="false" aria-controls="main-nav">Menu</button>
    <nav class="main" id="main-nav" aria-label="Main"><ul>
      <li><a href="/clubs/">Clubs</a></li>
      <li class="has-sub">
        <button class="sub-toggle" type="button" aria-expanded="false" aria-controls="sub-search">Search <span aria-hidden="true">▾</span></button>
        ${searchMenu()}
      </li>
      ${POSTS.length ? '<li><a href="/journal/">Journal</a></li>' : '<li><a href="/#front-nine">Buying guide</a></li>'}
      <li><a href="/#dudes">Meet the Dudes</a></li>
      <li><a class="btn gold sm" href="/#match">Get my Club Match</a></li>
    </ul></nav>
  </div>
</header>
<main>
${body}
</main>
<footer>
  <div class="wrap">
    <div>
      <a class="brand" href="/" aria-label="Country Club Dudes home">${brandMark()}</a>
      <p>Country Club Dudes at Premier Listings<br>Delray Beach, Florida</p>
    </div>
    <div>
      <h4>Talk to a Dude</h4>
      ${faces('sm')}
      <a href="tel:${PHONES.shawn[1]}">Shawn Miller, ${PHONES.shawn[0]}</a>
      <a href="tel:${PHONES.john[1]}">John Silverberg, ${PHONES.john[0]}</a>
      <a href="https://www.instagram.com/countryclubdudes/" target="_blank" rel="noopener">Instagram @countryclubdudes</a>
    </div>
    <div>
      <h4>Explore</h4>
      <a href="/clubs/">Club guides</a>
      <a href="/search/">Search all homes</a>
      <a href="/search/no-club/">Communities without a club</a>
${BEACH.buildings.length ? `      <a href="${BEACH_BASE}">Beach condos</a>\n` : ''}${developments.length ? '      <a href="/new-developments/">New developments</a>\n' : ''}${POSTS.length ? '      <a href="/journal/">Journal</a>\n' : ''}      <a href="/#match">Club Match</a>
      <a href="/privacy/">Privacy policy</a>
      <p class="legal">John Silverberg and Shawn Miller, Premier Listings. Licensed real estate professionals. Equal Housing Opportunity. Club fees and membership terms change; verify current details with each club.</p>
    </div>
  </div>
</footer>
<script>
  (function () {
    // Mobile menu
    var h = document.querySelector('header.top'), b = h && h.querySelector('.menu-toggle');
    if (b) b.addEventListener('click', function () {
      var open = h.classList.toggle('open');
      b.setAttribute('aria-expanded', open ? 'true' : 'false');
    });

    // Search dropdown: click/tap to open; closes on outside click or Escape.
    document.querySelectorAll('.has-sub').forEach(function (li) {
      var t = li.querySelector('.sub-toggle');
      t.addEventListener('click', function (e) {
        e.stopPropagation();
        var open = li.classList.toggle('open');
        t.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
    });
    document.addEventListener('click', function () {
      document.querySelectorAll('.has-sub.open').forEach(function (li) { li.classList.remove('open'); li.querySelector('.sub-toggle').setAttribute('aria-expanded', 'false'); });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') document.querySelectorAll('.has-sub.open').forEach(function (li) { li.classList.remove('open'); var t = li.querySelector('.sub-toggle'); t.setAttribute('aria-expanded', 'false'); t.focus(); });
    });

    // Hero search bar: typeahead for our clubs and communities, then hands off to IDX Broker.
    var hs = document.querySelector('.hero-search');
    if (hs) {
      var cfg = JSON.parse(document.getElementById('hs-config').textContent);
      var q = hs.querySelector('#hs-q'), list = hs.querySelector('#hs-list'), active = -1, items = [];
      var norm = function (t) { return (t || '').toLowerCase().replace(/[^a-z0-9 ]/g, ''); };
      var escH = function (t) { var d = document.createElement('div'); d.textContent = t; return d.innerHTML; };
      function close() { list.hidden = true; q.setAttribute('aria-expanded', 'false'); active = -1; q.removeAttribute('aria-activedescendant'); }
      function render() {
        var v = norm(q.value); if (v.length < 2) { close(); return; }
        var type = hs.querySelector('input[name="hs-type"]:checked').value;
        var places = cfg.places.filter(function (p) { return norm(p.n).indexOf(v) > -1 && (type === 'all' || (type === 'club') === (p.k === 'Club')); }).slice(0, 5);
        var towns = cfg.towns.filter(function (t) { return norm(t).indexOf(v) > -1; }).slice(0, 3);
        items = places.map(function (p) { return { label: p.n, sub: p.t + ' · ' + (p.k === 'Club' ? 'Club guide' : p.k === 'Beach condo' ? 'Beach condo' : 'Community'), url: p.u }; })
          .concat(towns.map(function (t) { return { label: 'Homes in ' + t, sub: 'Search listings', town: t }; }));
        if (!items.length) { close(); return; }
        list.innerHTML = items.map(function (it, i) { return '<li role="option" id="hs-o' + i + '" data-i="' + i + '"><b>' + escH(it.label) + '</b><span>' + escH(it.sub) + '</span></li>'; }).join('');
        list.hidden = false; q.setAttribute('aria-expanded', 'true');
      }
      function pick(it) { if (it.url) { location.href = it.url; return; } q.value = it.town; close(); submit(); }
      function setActive(i) {
        var opts = list.querySelectorAll('li'); if (!opts.length) return;
        active = (i + opts.length) % opts.length;
        opts.forEach(function (o, j) { o.setAttribute('aria-selected', j === active ? 'true' : 'false'); });
        q.setAttribute('aria-activedescendant', 'hs-o' + active);
      }
      function submit() {
        var type = hs.querySelector('input[name="hs-type"]:checked').value;
        var price = hs.querySelector('#hs-price').value, beds = hs.querySelector('#hs-beds').value, where = q.value.trim();
        var base = type === 'all' ? cfg.action : cfg.tabs[type];
        if (!base) { location.href = type === 'club' ? '/clubs/' : type === 'noClub' ? '/search/no-club/' : '/search/'; return; }
        var u = new URL(base, location.href);
        Object.keys(cfg.fixed).forEach(function (k) { u.searchParams.append(k, cfg.fixed[k]); });
        // A 5-digit ZIP filters by ZIP; a known town filters by that town; anything else (or blank)
        // searches all of our towns, matching the "Search homes for sale" buttons.
        if (/^\\d{5}$/.test(where)) u.searchParams.append('zipcode[]', where);
        else {
          var cid = where && cfg.cityIds[Object.keys(cfg.cityIds).filter(function (t) { return norm(t) === norm(where); })[0]];
          (cid ? [cid] : Object.keys(cfg.cityIds).map(function (t) { return cfg.cityIds[t]; })).forEach(function (id) { u.searchParams.append('city[]', id); });
        }
        if (price && cfg.params.maxPrice) u.searchParams.append(cfg.params.maxPrice, price);
        if (beds && cfg.params.minBeds) u.searchParams.append(cfg.params.minBeds, beds);
        location.href = u.toString();
      }
      q.addEventListener('input', render);
      q.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') { e.preventDefault(); if (list.hidden) render(); setActive(active + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
        else if (e.key === 'Enter' && !list.hidden && active > -1) { e.preventDefault(); pick(items[active]); }
        else if (e.key === 'Escape') close();
      });
      list.addEventListener('mousedown', function (e) { var li = e.target.closest('li'); if (li) { e.preventDefault(); pick(items[+li.getAttribute('data-i')]); } });
      q.addEventListener('blur', function () { setTimeout(close, 120); });
      hs.addEventListener('change', function (e) { if (e.target.name === 'hs-type') render(); });
      hs.addEventListener('submit', function (e) { e.preventDefault(); submit(); });
    }

    // Journal topic filter.
    document.querySelectorAll('.journal-filter').forEach(function (seg) {
      seg.addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (!b) return;
        var t = b.getAttribute('data-topic');
        seg.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
        document.querySelectorAll('.post-card').forEach(function (c) { c.hidden = !(t === 'all' || c.getAttribute('data-topic') === t); });
      });
    });

    // All / With a club / Without a club toggle on lifestyle pages.
    document.querySelectorAll('.seg').forEach(function (seg) {
      var wrap = seg.closest('.wrap'), cards = wrap.querySelectorAll('.club-card[data-type]'), empty = wrap.querySelector('.filter-empty');
      seg.addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (!b) return;
        var show = b.getAttribute('data-show'), n = 0;
        seg.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
        cards.forEach(function (c) { var on = show === 'all' || c.getAttribute('data-type') === show; c.hidden = !on; if (on) n++; });
        if (empty) empty.hidden = n > 0;
      });
    });

    // Hero video: desktop only, and not for people who turn off motion. Phones keep the still.
    var v = document.querySelector('.hero-video'), pause = document.querySelector('.hero-pause');
    var still = window.matchMedia('(prefers-reduced-motion: reduce)').matches || window.matchMedia('(max-width: 700px)').matches;
    if (v && !still) {
      v.querySelectorAll('source[data-src]').forEach(function (s) { s.src = s.getAttribute('data-src'); });
      v.load();
      var p = v.play(); if (p && p.catch) p.catch(function () {});
      v.addEventListener('playing', function () { v.classList.add('on'); });
      if (pause) {
        pause.hidden = false;
        pause.addEventListener('click', function () {
          if (v.paused) { v.play(); pause.textContent = 'Pause'; pause.setAttribute('aria-label', 'Pause background video'); }
          else { v.pause(); pause.textContent = 'Play'; pause.setAttribute('aria-label', 'Play background video'); }
        });
      }
    }

    // Lead forms send in the background and show "Got it" in place of the form, so the visitor
    // stays on the page they're reading. If sending fails, the form posts the normal way and
    // lands on its thank-you page instead.
    document.querySelectorAll('form[data-netlify][data-done]').forEach(function (form) {
      form.addEventListener('submit', function (e) {
        if (!window.fetch || !window.FormData || !window.URLSearchParams) return;
        e.preventDefault();
        var btn = form.querySelector('button[type=submit]');
        if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
        fetch('/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(new FormData(form)).toString() })
          .then(function (r) {
            if (!r.ok) throw new Error('send failed');
            // Clubs with a lead contact: also send a copy to their own form, for their email alert.
            var copy = form.getAttribute('data-copy');
            if (copy) {
              var fd = new FormData(form); fd.set('form-name', copy);
              fetch('/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fd).toString() }).catch(function () {});
            }
            var box = document.createElement('div');
            box.className = 'form-done';
            box.setAttribute('role', 'status');
            box.setAttribute('tabindex', '-1');
            box.innerHTML = '<p class="eyebrow">Request received</p><h3>Got it. We’ll be in touch soon.</h3><p></p>';
            box.querySelector('p:last-child').textContent = form.getAttribute('data-done');
            form.innerHTML = '';
            form.appendChild(box);
            box.focus();
          })
          .catch(function () { form.submit(); });
      });
    });

    // Inside the gates: live Instagram reels from Behold. Falls back to the linked tiles.
    var grid = document.querySelector('.reels[data-feed]');
    if (grid && window.fetch) {
      fetch(grid.getAttribute('data-feed')).then(function (r) { return r.json(); }).then(function (data) {
        var posts = Array.isArray(data) ? data : (data.posts || []);
        var reels = posts.filter(function (p) { return p.mediaType === 'VIDEO' || p.isReel; });
        var list = (reels.length >= 4 ? reels : posts).slice(0, 4);
        if (list.length < 4) return;
        var esc = function (t) { var d = document.createElement('div'); d.textContent = t || ''; return d.innerHTML; };
        grid.innerHTML = list.map(function (p) {
          var img = (p.sizes && p.sizes.medium && p.sizes.medium.mediaUrl) || p.thumbnailUrl || p.mediaUrl;
          var cap = (p.prunedCaption || p.caption || '').split('\\n')[0];
          if (cap.length > 70) cap = cap.slice(0, 67).replace(/\\s+\\S*$/, '') + '…';
          var when = p.timestamp ? new Date(p.timestamp).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : 'Reel';
          return '<a class="reel has-cover" href="' + esc(p.permalink) + '" target="_blank" rel="noopener" aria-label="Watch on Instagram: ' + esc(cap) + '">' +
            (img ? '<img src="' + esc(img) + '" alt="" loading="lazy">' : '') +
            '<span class="eyebrow">' + esc(when) + '</span><div><h3 class="reel-cap">' + esc(cap || 'Watch the reel') + '</h3><span class="views">Watch on Instagram</span></div></a>';
        }).join('');
      }).catch(function () {});
    }
  })();
</script>
</body>
</html>
`;
}

// Netlify Forms picks this up at deploy time (data-netlify). Submissions email John;
// Follow Up Boss gets them through a Netlify form notification or Zapier later.
// Field names are unchanged from the original build.
function matchForm(club) {
  const id = club ? club.slug : 'home';
  const done = club
    ? `${whoReaches(club)} will reach out about ${esc(club.name)} with current listings and membership costs, usually the same day.`
    : 'John or Shawn will reach out with your short list, usually the same day.';
  const action = ownerOf(club) ? `${CLUBS.base}${club.slug}/thanks/` : '/thanks/';
  return `<form name="club-match" method="POST" action="${action}" data-netlify="true" netlify-honeypot="company" data-done="${done}"${copyAttr(club)}>
      <input type="hidden" name="form-name" value="club-match">${ownerFields(club)}
      <input type="hidden" name="club" value="${club ? esc(club.name) : ''}">
      <input type="hidden" name="request" value="Club Match">
      <p class="hidden-field"><label>Leave this empty <input name="company" tabindex="-1" autocomplete="off"></label></p>
      <fieldset>
        <legend>What matters most?</legend>
        <div class="chips">
          <label><input type="checkbox" id="${id}-golf" name="focus" value="Golf" checked> Golf</label>
          <label><input type="checkbox" id="${id}-tennis" name="focus" value="Tennis and pickleball"> Tennis &amp; pickleball</label>
          <label><input type="checkbox" id="${id}-social" name="focus" value="Social and dining" checked> Social &amp; dining</label>
          <label><input type="checkbox" id="${id}-water" name="focus" value="Boating"> Boating</label>
        </div>
      </fieldset>
      <div class="two">
        <div class="field"><label for="${id}-town">Area</label>
          <select id="${id}-town" name="area"><option>Boca Raton</option><option>Delray Beach</option><option>Palm Beach Gardens / Jupiter</option><option>Open to anywhere</option></select></div>
        <div class="field"><label for="${id}-budget">Home budget</label>
          <select id="${id}-budget" name="budget"><option>Under $1M</option><option selected>$1M – $2.5M</option><option>$2.5M – $5M</option><option>$5M+</option></select></div>
      </div>
      <div class="field"><label for="${id}-membership">Membership</label>
        <select id="${id}-membership" name="membership"><option>Bundled is fine</option><option>Prefer equity</option><option>Prefer no mandatory membership</option><option>Not sure, explain it to me</option></select></div>
      <div class="two">
        <div class="field"><label for="${id}-name">Name</label><input id="${id}-name" name="name" autocomplete="name" required></div>
        <div class="field"><label for="${id}-phone">Mobile</label><input id="${id}-phone" name="phone" type="tel" autocomplete="tel" required></div>
      </div>
      <div class="field"><label for="${id}-email">Email</label><input id="${id}-email" name="email" type="email" autocomplete="email" required></div>
      <label class="consent" for="${id}-consent"><input type="checkbox" id="${id}-consent" name="consent" value="Agreed to calls, texts and email" required>
        <span>By checking this box, I agree that Country Club Dudes and Premier Listings may contact me by phone call, text message and email at the number and email above about real estate, including calls and texts sent using automated technology. Consent isn't a condition of buying or selling. Message and data rates may apply; message frequency varies. Reply STOP to opt out of texts or HELP for help. See our <a href="/privacy/">Privacy Policy</a>.</span></label>
      <button class="btn gold" type="submit">Send my Club Match</button>
${club ? '' : '      <p class="form-msg">John gets this right away. No spam, ever.</p>\n'}    </form>`;
}

function clubCards(list, base = CLUBS.base, { blurb = true } = {}) {
  return `<div class="card-grid">
${list.map((c) => `      <a class="club-card" href="${base}${c.slug}/"><span class="eyebrow">${esc(c.town)}${c.status ? ` · ${esc(c.status)}` : ''}</span><h3>${esc(c.name)}</h3>${blurb ? `<p>${esc(c.blurb)}</p>` : ''}<span class="go">Read the guide →</span></a>`).join('\n')}
    </div>`;
}

// The Front Nine: questions to ask before buying in any club (from the CCD sample site).
const FRONT_NINE = [
  ['Is membership mandatory with the home?', 'Some clubs require it at closing. Others make it optional, which changes both cost and resale.'],
  ['Equity or non-equity?', 'Equity means you own a share of the club. It affects refunds, transfers and who votes on assessments.'],
  ['What is the initiation or capital contribution, and is any of it refundable?', 'Often a six-figure line item separate from the purchase price.'],
  ['What do the annual dues cover?', 'Golf, sports and social tiers vary a lot, and so does what is included.'],
  ['Is there a food and beverage minimum?', 'A yearly spend you owe whether or not you eat at the club.'],
  ['Any current or pending assessments?', 'Clubhouse and course projects get funded by members, sometimes right after you join.'],
  ['How do tee times work in peak season?', 'Easy access in July can look very different in February.'],
  ['Can you rent before you buy, and do renters get club access?', 'The best way to test a club, if its rules allow it.'],
  ['How long does membership approval take?', 'Applications and board reviews can add weeks to a normal closing timeline.'],
];

function matchSection(club) {
  const head = club
    ? `<p class="eyebrow">${club.matchEyebrow ? esc(club.matchEyebrow) : `Interested in ${esc(club.name)}?`}</p>
      <h2>${esc(club.matchHead || "Get the real numbers and what's for sale.")}</h2>
      <p class="intro">${esc(club.matchIntro || "Tell us a little about what you want and we'll send current listings, membership costs, and similar clubs worth a look.")}</p>`
    : `<p class="eyebrow">Club Match</p>
      <h2>Tell us how you play. We'll send your short list.</h2>
      <ol class="steps">
        <li><b>1</b><p>Answer a few quick questions about towns, budget and how you'll use the club.</p></li>
        <li><b>2</b><p>We send two or three clubs that fit, with real dues and what's for sale today.</p></li>
        <li><b>3</b><p>Tour them with us, including the clubhouse and the course.</p></li>
      </ol>`;
  return `<section class="band dark match" id="match">
  <div class="wrap">
    <div>
      ${head}
      ${dudesFigure('dudes/match.jpg', 'John Silverberg and Shawn Miller on the golf course', '', 'dudes-figure dudes-match')}
      ${dudesLine(club)}
    </div>
    ${matchForm(club)}
  </div>
</section>`;
}

// Hero search bar. Wiring to IDX Broker lives in src/search.json ("heroSearch").
function heroSearch() {
  const hs = SEARCH.heroSearch || {};
  const places = [
    ...clubs.map((c) => ({ n: c.name, t: c.town, u: `${CLUBS.base}${c.slug}/`, k: 'Club' })),
    ...communities.map((c) => ({ n: c.name, t: c.town, u: `${COMMS.base}${c.slug}/`, k: 'Community' })),
    ...BEACH.buildings.map((b) => ({ n: b.name, t: b.town, u: `${BEACH_BASE}${b.slug}/`, k: 'Beach condo' })),
  ];
  const towns = [...new Set([...clubs, ...communities].map((c) => c.town))].sort(townSort);
  const tabs = { club: (hs.tabs || {}).club || IDX.links['search-club'] || '', noClub: (hs.tabs || {}).noClub || IDX.links['search-noClub'] || '' };
  const cfg = { action: hs.action || IDX.resultsUrl || '', params: hs.params || {}, tabs, fixed: hs.fixed || {}, cityIds: hs.cityIds || {}, places, towns };
  return `<form class="hero-search" role="search" action="/search/" method="get" novalidate>
        <div class="hs-tabs" role="radiogroup" aria-label="Type of community">
          <label><input type="radio" name="hs-type" value="all" checked><span>All homes</span></label>
          <label><input type="radio" name="hs-type" value="club"><span>With a club</span></label>
          <label><input type="radio" name="hs-type" value="noClub"><span>Without a club</span></label>
        </div>
        <div class="hs-bar">
          <div class="hs-field hs-where">
            <label for="hs-q">Where</label>
            <input id="hs-q" type="text" autocomplete="off" placeholder="Club, community, city or ZIP" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="hs-list">
            <ul class="hs-list" id="hs-list" role="listbox" hidden></ul>
          </div>
          <div class="hs-field">
            <label for="hs-price">Max price</label>
            <select id="hs-price"><option value="">Any price</option><option value="750000">$750K</option><option value="1000000">$1M</option><option value="1500000">$1.5M</option><option value="2500000">$2.5M</option><option value="5000000">$5M</option><option value="10000000">$10M</option></select>
          </div>
          <div class="hs-field">
            <label for="hs-beds">Beds</label>
            <select id="hs-beds"><option value="">Any</option><option value="2">2+</option><option value="3">3+</option><option value="4">4+</option><option value="5">5+</option></select>
          </div>
          <button class="btn gold hs-go" type="submit"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><span>Search</span></button>
        </div>
        <script type="application/json" id="hs-config">${JSON.stringify(cfg).replace(/</g, '\\u003c')}</script>
      </form>`;
}

function homePage() {
  // Inside the gates: real reels from clubs.json. Clubs marked "featuredReel": true come first,
  // then one reel per town. A cover image at src/images/reels/<slug>.jpg is used when present.
  const withReel = clubs.filter((c) => c.reel);
  const picked = withReel.filter((c) => c.featuredReel);
  for (const [, list] of byTown(clubs, { bySize: true })) {
    const c = list.find((x) => x.reel && !picked.includes(x));
    if (c && picked.length < 4) picked.push(c);
  }
  const reels = picked.slice(0, 4);
  const doors = [
    ['Buying in a club', 'Match your golf, social life and budget to the right club before you fall for a house in the wrong one.', 'Get my Club Match', '#match', 'solid'],
    ['Buying outside a club, or not sure yet', "Not everyone wants dues. We'll lay out the tradeoff honestly and show you homes with or without a membership attached.", 'Communities without a club', '/search/no-club/', 'outline'],
    ['Comparing clubs', `Our guides to ${clubs.length} clubs and golf communities from Pembroke Pines to Jupiter Island: what each is known for and what's for sale.`, 'Browse the club guides', '/clubs/', 'solid'],
    ['Selling a club home', 'Your buyer picks the club first and the house second. We market the membership and lifestyle alongside the home.', 'Talk through a sale', '#match', 'outline'],
  ];
  return layout({
    title: fitTitle('Palm Beach County Country Club Homes for Sale | Country Club Dudes', 'Palm Beach Country Club Homes for Sale | Country Club Dudes'),
    description: `Country club homes for sale in Boca Raton, Delray Beach, Boynton Beach, Jupiter and Palm Beach Gardens. Guides to ${clubs.length} clubs, real dues, and live listings from John Silverberg and Shawn Miller.`,
    jsonld: JSON.stringify({ '@context': 'https://schema.org', '@graph': [
      { '@type': 'RealEstateAgent', '@id': `${SITE}/#business`, name: 'Country Club Dudes', url: `${SITE}/`,
        description: 'Palm Beach County country club real estate: club guides, membership costs and homes for sale.',
        logo: `${SITE}/images/ccd-logo-stacked-dark.png`, image: `${SITE}/images/share/ccd-share.jpg`,
        telephone: PHONES.john[1], priceRange: '$$$',
        address: { '@type': 'PostalAddress', addressLocality: 'Delray Beach', addressRegion: 'FL', addressCountry: 'US' },
        areaServed: [{ '@type': 'AdministrativeArea', name: 'Palm Beach County, Florida' }, ...[...new Set(clubs.map((c) => c.town))].map((t) => ({ '@type': 'City', name: `${t}, Florida` }))],
        parentOrganization: { '@type': 'Organization', name: 'Premier Listings' },
        employee: [
          { '@type': 'Person', name: 'John Silverberg', jobTitle: 'Realtor', telephone: PHONES.john[1] },
          { '@type': 'Person', name: 'Shawn Miller', jobTitle: 'Realtor', telephone: PHONES.shawn[1] },
        ],
        sameAs: ['https://www.instagram.com/countryclubdudes/'] },
      { '@type': 'WebSite', '@id': `${SITE}/#website`, name: 'Country Club Dudes', url: `${SITE}/`, publisher: { '@id': `${SITE}/#business` } },
    ] }),
    body: `
<section class="hero hero-full dark" id="top">
  ${heroMedia()}
  <div class="wrap">
    <div class="hero-copy">
      <p class="hero-kicker">Palm Beach County country club real estate</p>
      <h1>Find the right country club. Not just the right home.</h1>
      <p class="lede">We film inside these clubs every week. We'll tell you what the membership really costs, who plays where, and which clubs match how you actually want to spend your days.</p>
      ${heroSearch()}
      <p class="hero-alt">Not sure where to start? <a class="text-link" href="#match">Get my Club Match →</a> <span aria-hidden="true">·</span> <a class="text-link" href="/clubs/">Browse the clubs</a></p>
    </div>
  </div>
</section>

<section class="band light">
  <div class="wrap">
    <div class="sec-head">
      <h2>What brings you here?</h2>
      <p>Pick the closest fit. Each path gets you to the right page and the right conversation.</p>
    </div>
    <div class="doors">
${doors.map(([h, p, cta, href, style]) => `      <div class="door"><h3>${h}</h3><p>${esc(p)}</p><a class="btn ${style} sm" href="${href}">${cta}</a></div>`).join('\n')}
    </div>
  </div>
</section>

<section class="band dark" id="front-nine">
  <div class="wrap split">
    <div class="split-intro">
      <h2>The Front Nine</h2>
      <hr class="rule">
      <p>Nine questions to answer before you buy in any club. Listing sites cover none of them. We can answer all nine for the clubs we cover.</p>
      <div class="cta-row"><a class="btn cream sm" href="#match">Ask us about a specific club</a>${POSTS.find((p) => p.slug === 'the-front-nine') ? '<a class="text-link" href="/journal/the-front-nine/">Read the full guide →</a>' : ''}</div>
    </div>
    <table class="card-table">
      <caption class="hidden-field">Nine questions to ask before buying in a country club</caption>
      <thead><tr><th scope="col">Hole</th><th scope="col">Ask</th><th scope="col">Why it matters</th></tr></thead>
      <tbody>
${FRONT_NINE.map(([q, why], i) => `        <tr><td class="n">${i + 1}</td><td class="q">${esc(q)}</td><td class="why">${esc(why)}</td></tr>`).join('\n')}
      </tbody>
    </table>
  </div>
</section>

<section class="band light" id="clubs">
  <div class="wrap">
    <div class="sec-head">
      <h2>Explore clubs by town</h2>
      <p>Each guide covers what the club is known for, membership, and current homes for sale. <a class="text-link" href="/clubs/">See all ${clubs.length} clubs →</a></p>
    </div>
    <div class="towns">
${byTown(clubs).map(([town, list]) => `      <div class="town-col"><h3>${esc(town)}</h3>
${list.map((c) => `        <a href="/clubs/${c.slug}/">${esc(c.name)}</a>`).join('\n')}
      </div>`).join('\n')}
    </div>
  </div>
</section>

${POSTS.length >= 3 ? `<section class="band sand" id="journal">
  <div class="wrap">
    <div class="sec-head"><div><p class="eyebrow">The Journal</p><h2 style="margin-top:12px">Club guides and buying advice</h2></div><p><a class="text-link" href="/journal/">See all articles →</a></p></div>
    ${postCards(POSTS.slice(0, 3))}
  </div>
</section>

` : ''}${matchSection(null)}

<section class="band light" id="reels">
  <div class="wrap">
    <div class="sec-head">
      <div><p class="eyebrow">@countryclubdudes</p><h2 style="margin-top:12px">Inside the gates</h2></div>
      <p>We film inside these clubs every week. <a class="text-link" href="https://www.instagram.com/countryclubdudes/" target="_blank" rel="noopener">See every reel on Instagram →</a></p>
    </div>
    <div class="reels"${BEHOLD_FEED_ID ? ` data-feed="https://feeds.behold.so/${BEHOLD_FEED_ID}"` : ''}>
${reels.map((c) => { const cover = ['jpg', 'png', 'webp'].map((x) => `reels/${c.slug}.${x}`).find(hasImage); return `      <a class="reel${cover ? ' has-cover' : ''}" href="${esc(c.reel)}" target="_blank" rel="noopener" aria-label="Watch our ${esc(c.name)} reel on Instagram">${cover ? `<img src="/images/${cover}" alt="" loading="lazy">` : ''}<span class="eyebrow">${esc(c.town)}</span><div><h3>${esc(c.name)}</h3><span class="views">Watch the reel</span></div></a>`; }).join('\n')}
    </div>
  </div>
</section>

<section class="band dark-2" id="dudes">
  <div class="wrap">
    <div class="sec-head">
      <h2>Meet the Dudes</h2>
      <p>Two guys who play the courses, eat in the grill rooms and ask the membership director the awkward questions so you don't have to.</p>
    </div>
    ${dudesFigure('dudes/together.jpg', 'John Silverberg and Shawn Miller, the Country Club Dudes', '', 'dudes-figure dudes-together')}
    <div class="about-intro" id="about">
      <p>We're the Country Club Dudes. We sell homes in Palm Beach County's country club communities, and we film what it's actually like to live in them.</p>
      <p>Buying into a club is two decisions: the house and the membership. We help you get both right, starting with the club.</p>
    </div>
    <div class="dudes">
${[['Shawn Miller', 'shawn', 'shawn.jpg', 'Shawn, candid on course'], ['John Silverberg', 'john', 'john.jpg', 'John, candid at the clubhouse']].map(([name, key, file, label]) => `      <article class="dude">
        ${photo(file, name, label, 'dude-photo')}
        <div class="dude-copy">
          <h3>${name}</h3>
          <p class="role">REALTOR®, Premier Listings</p>
          ${(SITE_CFG.bios || {})[key] ? `<p>${esc(SITE_CFG.bios[key])}</p>` : ''}
          <a class="text-link" href="tel:${PHONES[key][1]}">${PHONES[key][0]}</a>
        </div>
      </article>`).join('\n')}
    </div>
${(SITE_CFG.clientQuote || {}).text ? `    <figure class="quote">
      <blockquote>“${esc(SITE_CFG.clientQuote.text)}”</blockquote>
      <figcaption>${esc([SITE_CFG.clientQuote.name, SITE_CFG.clientQuote.club && `bought in ${SITE_CFG.clientQuote.club}`, SITE_CFG.clientQuote.town].filter(Boolean).join(', '))}</figcaption>
    </figure>` : ''}
  </div>
</section>`,
  });
}

function pageHero(eyebrow, h1, lede) {
  return `<section class="page-hero dark">
  <div class="wrap">
    <p class="eyebrow">${eyebrow}</p>
    <h1>${h1}</h1>
    ${lede ? `<p class="lede">${lede}</p>` : ''}
  </div>
</section>`;
}

function developmentsIndex() {
  const list = developments.length
    ? clubCards(developments, DEVS.base)
    : `<div class="listings">
        <p class="pending">We're adding new construction communities here soon.</p>
        <p>Looking at a new build? Send a Club Match and tell us which developments you're watching. We'll send floor plans, pricing, and what the club will offer.</p>
        <a class="btn solid" href="/#match">Send a Club Match</a>
      </div>`;
  return layout({
    title: 'New Country Club Developments | Country Club Dudes',
    description: 'New construction country club communities in Palm Beach County: what is being built, pricing, and how membership will work.',
    body: `
${pageHero('New developments', 'New club communities', "New construction with a club attached. We track what's being built, what it costs, and how membership will work.")}
<section class="band light">
  <div class="wrap">
    ${list}
  </div>
</section>`,
  });
}

function clubsIndex() {
  return layout({
    title: 'Palm Beach & Broward Country Clubs | Country Club Dudes',
    description: `Guides to ${clubs.length} country clubs and golf communities in Palm Beach and Broward counties, from Pembroke Pines to Jupiter Island: golf, racquets, membership and homes for sale.`,
    jsonld: JSON.stringify({ '@context': 'https://schema.org', '@type': 'ItemList', name: 'Palm Beach and Broward country clubs',
      itemListElement: clubs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, url: `${SITE}/clubs/${c.slug}/` })) }),
    body: `
${pageHero('Club guides', 'Palm Beach and Broward country clubs', `${clubs.length} clubs and golf communities from Pembroke Pines to Jupiter Island, grouped by town. Each guide covers the golf, racquets, dining, how membership works and what's for sale.`)}
<section class="band light">
  <div class="wrap">
${byTown(clubs).map(([town, list]) => `    <div class="town-group"><h2>${townHref(town) ? `<a href="${townHref(town)}">${esc(town)}</a>` : esc(town)}</h2>
    ${clubCards(list)}
    </div>`).join('\n')}
  </div>
</section>`,
  });
}

// Club scorecard rows. Fill in per club with an optional "scorecard" object in clubs.json,
// e.g. "scorecard": {"Golf": "Two 18-hole courses", "Dining": "..."}
const AMENITIES = ['Golf', 'Racquets', 'Fitness & spa', 'Pools', 'Dining', 'Boating & marina', "Kids' programs", 'Social & events', 'Security & gates', 'Location'];

// Listings for one club or community. Three sources, in order:
//  1. src/listings/<slug>.json, written at build time from the IDX Broker API (see DESIGN-HANDOFF.md).
//     Shape: { "total": 14, "url": "<IDX saved link for all homes here>", "updated": "2026-11-12",
//              "disclaimer": "...", "items": [ { "price": 1250000, "status": "New", "address": "...",
//              "city": "Boca Raton", "beds": 3, "baths": 3.5, "sqft": 2850, "photo": "https://...",
//              "url": "<IDX listing detail URL>", "courtesy": "Listing brokerage name" } ] }
//  2. "idx" on the club: an IDX Broker widget embed, shown as-is.
//  3. Neither: a "coming soon" panel with the Club Match form.
function listingsBlock(c) {
  const head = (count) => `<div class="sec-head"><div><p class="eyebrow">${c.listingsEyebrow ? esc(c.listingsEyebrow) : `For sale now${count ? ` · ${count} home${count === 1 ? '' : 's'}` : ''}`}</p><h2 style="margin-top:12px">${esc(c.listingsHead || 'Homes for sale inside the gates')}</h2></div>
      <p>${esc(c.listingsNote || 'See one you like? Ask us about it before you book a showing.')}</p></div>`;
  const file = path.join(SRC, 'listings', `${c.slug}.json`);
  if (fs.existsSync(file)) {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const items = (Array.isArray(data) ? data : data.items || []).slice(0, 6);
    const total = data.total || items.length;
    if (items.length) {
      const money = (n) => '$' + Number(n).toLocaleString('en-US');
      const memb = c.membership ? `Membership: ${esc(c.membership)}` : 'Ask us what membership costs here';
      return `${head(total)}
    ${data.sample ? '<p class="sample-note">Sample listings for design preview. Not real MLS data.</p>' : ''}
    <div class="listing-grid" id="listings">
${items.map((l) => `      <a class="listing" href="${esc(l.url || data.url || '#match')}"${l.url ? ' target="_blank" rel="noopener"' : ''}>
        <div class="listing-photo">${l.photo ? `<img src="${esc(l.photo)}" alt="${esc(l.address)}" loading="lazy">` : ''}${l.status ? `<span class="listing-status">${esc(l.status)}</span>` : ''}</div>
        <div class="listing-body">
          <p class="listing-price">${money(l.price)}</p>
          <p class="listing-facts">${[l.beds && `${l.beds} bd`, l.baths && `${l.baths} ba`, l.sqft && `${Number(l.sqft).toLocaleString('en-US')} sq ft`].filter(Boolean).join(' · ')}</p>
          <p class="listing-addr">${esc(l.address)}${l.city ? `, ${esc(l.city)}` : ''}</p>
          <p class="listing-club">${memb}</p>
          ${l.courtesy ? `<p class="listing-courtesy">Courtesy of ${esc(l.courtesy)}</p>` : ''}
        </div>
      </a>`).join('\n')}
    </div>
    <div class="listing-foot">
      ${data.url ? `<a class="btn solid" href="${esc(data.url)}"${data.sample ? '' : ' target="_blank" rel="noopener"'}>See all ${total} homes in ${esc(c.name)}</a>` : ''}
      <a class="btn outline" href="#match">Get alerts for new listings</a>
    </div>
    ${data.disclaimer ? `<p class="idx-disclaimer">${esc(data.disclaimer)}${data.updated ? ` Updated ${esc(data.updated)}.` : ''}</p>` : ''}`;
    }
  }
  if (c.idx) return `${head(0)}\n    <div id="listings" class="idx">${c.idx}</div>`;
  const live = communityUrl(c.slug, c.town);
  if (live) return `${head(0)}
    <div class="listings" id="listings">
        <p class="pending">${c.listingsLive ? esc(c.listingsLive) : `See every home for sale in ${esc(c.name)} right now, live from the MLS.`}</p>
${listingsAfterHtml(c)}        <div class="cta-row"><a class="btn solid" href="${esc(live)}" target="_blank" rel="noopener">See homes for sale in ${esc(c.name)}</a><a class="btn outline" href="#match">Get alerts for new listings</a></div>
${listingsBelowHtml(c)}      </div>`;
  return `${head(0)}
    <div class="listings" id="listings">
        <p class="pending">${esc((c.listingsPending || [])[0] || `Live listings for ${c.name} are coming soon.`).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, a, u) => `<a class="text-link" href="${u}"${/^https?:/.test(u) ? ' target="_blank" rel="noopener"' : ''}>${a}</a>`)}</p>
${listingsAfterHtml(c)}        <p>${esc((c.listingsPending || [])[1] || "Want to see what's for sale here today? Send a Club Match below and John will send you every active listing.").replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, a, u) => `<a class="text-link" href="${u}"${/^https?:/.test(u) ? ' target="_blank" rel="noopener"' : ''}>${a}</a>`)}</p>
        <a class="btn solid" href="#match">Send me the listings</a>
${listingsBelowHtml(c)}      </div>`;
}

// listingsBelow: {eyebrow, head, body} box just below the live-listing buttons ([text](url) links allowed).
function listingsBelowHtml(c) {
  const n = c.listingsBelow;
  if (!n) return '';
  return `        <div class="listings-below">${n.eyebrow ? `<p class="eyebrow">${esc(n.eyebrow)}</p>` : ''}${n.head ? `<h3>${esc(n.head)}</h3>` : ''}${n.body.map((p) => p.h3 ? `<h3>${esc(p.h3)}</h3>` : `<p>${esc(p).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, a, u) => `<a class="text-link" href="${u}"${/^https?:/.test(u) ? ' target="_blank" rel="noopener"' : ''}>${a}</a>`)}</p>`).join('')}</div>\n`;
}

// listingsAfter: optional paragraphs under the live-listings line ([text](url) links allowed, e.g. (#fees)).
function listingsAfterHtml(c) {
  return (c.listingsAfterHead ? `        <h3 class="listings-after-head">${esc(c.listingsAfterHead)}</h3>\n` : '') + (c.listingsAfter || []).map((p) => `        <p>${esc(p).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, a, u) => `<a class="text-link" href="${u}"${/^https?:/.test(u) ? ' target="_blank" rel="noopener"' : ''}>${a}</a>`)}</p>\n`).join('');
}

// Hero "See homes for sale" button: opens the live IDX search for this club or community when there is
// one, otherwise scrolls to the listings section on the page.
function heroListingsBtn(c, cls = 'gold') {
  const live = !c.idx && communityUrl(c.slug, c.town);
  return live
    ? `<a class="btn ${cls}" href="${esc(live)}" target="_blank" rel="noopener">See homes for sale</a>`
    : `<a class="btn ${cls}" href="#listings">See homes for sale</a>`;
}

// Membership at a glance: only the facts that are filled in. Hidden entirely when there are none
// (the reel strip still shows on its own).
function glanceSection(club) {
  // glanceCards [[name, bold line, sentence]] replace the membership card; glanceAfter is a note under the cards (links allowed).
  // A two-item card [name, sentence] shows the name as the bold line with no small label above it.
  const cards = (club.glanceCards || []).map((c) => (c.length === 2 ? ['', c[0], c[1]] : [esc(c[0]), c[1], c[2]]));
  const facts = [...(cards.length ? cards : [[esc(club.membershipLabel || 'Club membership'), club.membership]]), ['Equity structure', club.equity], ['Details last verified', club.verified]].filter(([, v]) => v);
  const reel = club.reel ? `    <div class="reel-strip"${facts.length ? '' : ' style="margin-top:0"'}><div><p class="eyebrow" style="color:var(--gold)">Watch</p><h3 style="margin-top:8px">See ${esc(club.name)} through our camera</h3></div><a class="btn gold" href="${esc(club.reel)}" target="_blank" rel="noopener">Watch the reel</a></div>` : '';
  if (!facts.length && !reel) return '';
  return `<section class="band light">
  <div class="wrap">
${facts.length ? `    <div class="sec-head">
      <div><p class="eyebrow">The first two holes</p><h2 style="margin-top:12px">Membership at a glance</h2></div>
      <p>${esc(club.glanceNote || 'Membership terms change, so confirm current details with us or the club before you buy.').replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/)[^)\s]+)\)/g, (_, a, u) => `<a class="text-link" href="${u}"${/^https?:/.test(u) ? ' target="_blank" rel="noopener"' : ''}>${a}</a>`)}</p>
    </div>
    <div class="glance${cards.length ? ' cards' : ''}" style="grid-template-columns:repeat(${facts.length},minmax(0,1fr))">
${facts.map(([k, v, t]) => `      <div>${k ? `<span class="eyebrow">${k}</span>` : ''}<strong>${esc(v)}</strong>${t ? `<p>${esc(t)}</p>` : ''}</div>`).join('\n')}
    </div>
${club.glanceAfter ? `    <div class="glance-note">${faqHtml(club.glanceAfter).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')}</div>\n` : ''}` : ''}${reel}
  </div>
</section>
`;
}

// The Scorecard: only amenities that are filled in, plus the bottom line. Hidden when none are filled.
function scorecardSection(club) {
  const sc = club.scorecard || {};
  const rows = AMENITIES.filter((a) => sc[a]);
  if (!rows.length) return '';
  return `<section class="band light"${club.membership || club.equity || club.verified || club.reel ? ' style="padding-top:0"' : ''}>
  <div class="wrap split">
    <div class="split-intro">
      <h2>The Scorecard</h2>
      <hr class="rule">
      <p>${esc(club.scorecardIntro || 'Amenities at a glance, hole by hole. Offerings change, so confirm before you buy.')}</p>
      <div class="cta-row"><a class="btn gold sm" href="#fees">Get the fees and dues</a></div>
    </div>
    <table class="card-table">
      <caption class="hidden-field">${esc(club.name)} amenities</caption>
      <thead><tr><th scope="col">Hole</th><th scope="col">Amenity</th><th scope="col">What's here</th></tr></thead>
      <tbody>
${rows.map((a, i) => `        <tr><td class="n">${i + 1}</td><td class="q">${a}</td><td class="why">${esc(sc[a])}</td></tr>`).join('\n')}
        <tr><td class="n">${rows.length + 1}</td><td class="q">The bottom line</td><td class="why">${esc(club.bottomLine || club.blurb)}</td></tr>
      </tbody>
    </table>
  </div>
</section>
`;
}

// ---- Club page content sections ------------------------------------------------------------
// Every section below is optional and only shows when its field is filled in clubs.json.
// Facts in these fields must pass the 3-round CCD fact check before they go live (sources in "sources").
// Exact membership fees and dues are never published: every club page asks for name, phone and email instead.
// A club may show rounded estimates in the Rangefinder bar (see rangefinder() below).

const CONSENT = 'By checking this box, I agree that Country Club Dudes and Premier Listings may contact me by phone call, text message and email at the number and email above about real estate, including calls and texts sent using automated technology. Consent isn\'t a condition of buying or selling. Message and data rates may apply; message frequency varies. Reply STOP to opt out of texts or HELP for help. See our <a href="/privacy/">Privacy Policy</a>.';

// Fee and dues request. Same Netlify form as Club Match ("club-match"), so it reaches John, Shawn
// and Follow Up Boss through the same notifications. "request" says which form the lead used.
// After sending, the lead lands on that club's own thank-you page (feeThanksPage), whose
// "Keep browsing" button returns them to the club page they came from.
function feeForm(club, section = CLUBS) {
  const id = `fees-${club.slug}`;
  const done = `${whoReaches(club)} will send you the current ${esc(club.name)} membership fees and dues schedule, usually the same day.`;
  return `${copyForm(club)}<form name="club-match" method="POST" action="${section.base}${club.slug}/thanks/" data-netlify="true" netlify-honeypot="company" class="fee-form" data-done="${done}"${copyAttr(club)}>
      <input type="hidden" name="form-name" value="club-match">${ownerFields(club)}
      <input type="hidden" name="club" value="${esc(club.name)}">
      <input type="hidden" name="request" value="Membership fees and dues schedule">
      <p class="hidden-field"><label>Leave this empty <input name="company" tabindex="-1" autocomplete="off"></label></p>
      <div class="field"><label for="${id}-name">Name</label><input id="${id}-name" name="name" autocomplete="name" required></div>
      <div class="two">
        <div class="field"><label for="${id}-phone">Mobile</label><input id="${id}-phone" name="phone" type="tel" autocomplete="tel" required></div>
        <div class="field"><label for="${id}-email">Email</label><input id="${id}-email" name="email" type="email" autocomplete="email" required></div>
      </div>
      <label class="consent" for="${id}-consent"><input type="checkbox" id="${id}-consent" name="consent" value="Agreed to calls, texts and email" required>
        <span>${CONSENT}</span></label>
      <button class="btn gold" type="submit">Send me the fees and dues</button>
    </form>`;
}

// Rangefinder: rounded buy-in and annual dues estimates under the hero, so people can see if a club is in
// their range without filling in a form. Only shows for clubs with a "rangefinder" field in their guide:
//   "rangefinder": {"short": "Ibis" (or "the Polo Club": it follows "join" and "for", so include "the" if the name needs it), "buyIn": "$130K–$200K", "dues": "$17K–$28K", "checked": "2026-11-01"}
// "checked" is the date the Dudes last confirmed the numbers with the club. After RANGEFINDER_DAYS the bar
// grays out and asks people to request the fee sheet instead, both when the site is built and in the browser,
// so it goes stale on time even without a new build. Update the numbers and "checked" to bring it back.
const RANGEFINDER_DAYS = 365;
// Whether a club's Rangefinder numbers are current, and the month they were checked ("Nov 2026").
function rfState(club) {
  const r = club.rangefinder;
  if (!r) return null;
  const checked = new Date(r.checked + 'T12:00:00Z');
  const asOf = checked.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  // "dues" may be left out when the club's sheet gives only the buy-in: the bar then says "Ask us" for dues.
  return { asOf, stale: !r.buyIn || Date.now() - checked > RANGEFINDER_DAYS * 864e5 };
}
// The club's FAQ, with the fees-and-dues answer rewritten from the Rangefinder while its numbers are current,
// so the FAQ (and its schema) never says "we don't post them" under a bar that shows estimates.
// Guides keep the standard "Fees and dues change..." answer, which is used again once the numbers go stale.
function clubFaq(club) {
  const faq = club.faq || [];
  const rs = rfState(club);
  if (!rs || rs.stale) return faq;
  const r = club.rangefinder;
  return faq.map(([q, a]) => (/fees and dues/i.test(q)
    ? [q, r.dues
      ? `Our Rangefinder puts it at about ${r.buyIn} to join and ${r.dues} a year in dues, depending on the membership category. Those are rounded estimates as of ${rs.asOf}. Fees change, so fill out the form on this page and we'll send you the full, current fee sheet.`
      : `Our Rangefinder puts it at about ${r.buyIn} to join, depending on the membership category, as of ${rs.asOf}. Annual dues depend on the category too. Fees change, so fill out the form on this page and we'll send you the full, current fee sheet.`]
    : [q, a]));
}
function rangefinder(club) {
  const r = club.rangefinder;
  const b = club.clubBox;
  if (!r && b) return `<div class="rf-band">
  <div class="wrap">
    <div class="rf club-box">
      <div class="rf-scope">
        <svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52" fill="none" stroke="#BC9C22" stroke-width="4"/><circle cx="60" cy="60" r="32" fill="none" stroke="rgba(253,251,245,.35)" stroke-width="2"/><path d="M60 2v36M60 82v36M2 60h36M82 60h36" stroke="#BC9C22" stroke-width="4"/><circle cx="60" cy="60" r="12" fill="#FDFBF5"/></svg>
        <div><p class="rf-name">${esc(b.name || 'Club membership')}</p>${b.tag ? `<p class="rf-tag">${esc(b.tag)}</p>` : ''}</div>
      </div>
${(b.tiers || []).map(([k, v]) => `      <div class="rf-num"><p class="rf-lbl">${esc(k)}</p><p class="rf-val">${esc(v)}</p></div>`).join('\n')}
      <div class="rf-note">
${b.note ? `        <p class="rf-fine">${esc(b.note)}</p>
` : ''}        <a class="rf-jump" href="#fees">${esc(b.link || 'Request current fees and dues ↓')}</a>
      </div>
    </div>
  </div>
</div>
`;
  if (!r) return '';
  const { asOf, stale } = rfState(club);
  const name = esc(r.short || club.name);
  return `<div class="rf-band">
  <div class="wrap">
    <div class="rf${stale ? ' stale' : ''}" data-checked="${esc(r.checked)}" data-days="${RANGEFINDER_DAYS}">
      <div class="rf-scope">
        <svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52" fill="none" stroke="#BC9C22" stroke-width="4"/><circle cx="60" cy="60" r="32" fill="none" stroke="rgba(253,251,245,.35)" stroke-width="2"/><path d="M60 2v36M60 82v36M2 60h36M82 60h36" stroke="#BC9C22" stroke-width="4"/><circle cx="60" cy="60" r="12" fill="#FDFBF5"/></svg>
        <div><p class="rf-name">Rangefinder</p><p class="rf-tag">What it costs to join ${name}</p></div>
      </div>
      <div class="rf-num"><p class="rf-lbl">Est. buy-in</p><p class="rf-val"><span class="rf-live">${esc(r.buyIn || '')}</span><span class="rf-nolock">$ — —</span></p></div>
      <div class="rf-num"><p class="rf-lbl">Est. annual dues</p><p class="rf-val"><span class="rf-live">${r.dues ? `${esc(r.dues)}<small>/yr</small>` : 'Ask us'}</span><span class="rf-nolock">$ — —</span></p></div>
      <div class="rf-note">
        <p class="rf-fine rf-live">Rounded estimates as of ${asOf}, not a quote. Clubs change their fees and dues often, and these numbers leave out extras that may apply, like food minimums, assessments or taxes. For the full, current fee sheet, ask us below. We check with the club to make sure nothing has changed before we send it.</p>
        <p class="rf-fine rf-nolock">Our numbers for ${name} are due for a fresh check. Request the fee sheet below and we'll send the full, current breakdown.</p>
        <a class="rf-jump" href="#fees">Get the exact fee sheet ↓</a>
      </div>
    </div>
  </div>
  <script>(function(){var r=document.currentScript.previousElementSibling.querySelector('.rf');if(Date.now()-new Date(r.dataset.checked+'T12:00:00Z')>r.dataset.days*864e5)r.classList.add('stale');})();</script>
</div>
`;
}

function feeGate(club, section = CLUBS) {
  // feeSwap: {head, body[], card:{eyebrow, head, text, button}} replaces the fee copy and form (e.g. a closed course).
  const fs = club.feeSwap;
  if (fs) return `<section class="band dark-2 fee-gate" id="fees">
  <div class="wrap">
    <div class="fee-copy">
      <h2>${esc(fs.head)}</h2>
${fs.body.map((b) => `      <p class="intro">${esc(b).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, a, u) => `<a class="text-link" href="${u}"${/^https?:/.test(u) ? ' target="_blank" rel="noopener"' : ''}>${a}</a>`)}</p>`).join('\n')}
    </div>
    <a class="fee-form swap-card" href="#match">
      <p class="eyebrow">${esc(fs.card.eyebrow)}</p>
      <h3>${esc(fs.card.head)}</h3>
      <p>${esc(fs.card.text)}</p>
      <span class="btn gold">${esc(fs.card.button)}</span>
    </a>
  </div>
</section>
`;
  return `<section class="band dark-2 fee-gate" id="fees">
  <div class="wrap">
    <div class="fee-copy">
      <p class="eyebrow">Membership fees &amp; dues</p>
${club.feeGate ? `      <h2>${esc(club.feeGate.head)}</h2>
      <p class="intro">${esc(club.feeGate.intro)}</p>
      <ul class="fee-list">
${club.feeGate.list.map((x) => `        <li>${esc(x)}</li>`).join('\n')}
      </ul>` : club.rangefinder ? `      <h2>Get the exact fees and dues for ${esc(club.rangefinder.short || club.name)}.</h2>
      <p class="intro">Our Rangefinder gives you an idea of what it takes to join ${esc(club.rangefinder.short || club.name)}. The full fee sheet gives you the rest: every membership category and any additional fees, confirmed with the club before we send it.</p>
      <ul class="fee-list">
        <li>Every membership category, side by side</li>
        <li>Extra fees the Rangefinder leaves out</li>
        <li>Confirmed with the club, not copied from last year</li>
      </ul>` : `      <h2>Get the current ${esc(club.name)} fees and dues schedule.</h2>
      <p class="intro">${club.feeIntro ? esc(club.feeIntro) : `Club fees and dues change, so we don't post them here. Tell us where to send them and we'll get you the current membership fees and dues schedule for ${esc(club.name)}.`}</p>
      <ul class="fee-list">
        <li>Membership fees</li>
        <li>Dues schedule</li>
        <li>How ${esc(club.name)} compares with other clubs in ${esc(club.town)}</li>
      </ul>`}
      ${dudesLine(club)}
    </div>
    ${feeForm(club, section)}
  </div>
</section>
`;
}

// Slim CTA strip that jumps back to the fee form.
function feeBand(club, line) {
  return `<section class="band dark fee-band">
  <div class="wrap">
    <div><p class="eyebrow">Membership fees &amp; dues</p><h3>${line || (club.feeBandHead ? esc(club.feeBandHead) : '') || `Want the current ${esc(club.name.replace(/^The /, ''))} fees and dues?`}</h3></div>
    <a class="btn gold" href="#fees">Get the fees and dues</a>
  </div>
</section>
`;
}

function statsStrip(club) {
  if (!(club.stats || []).length) return '';
  return `    <div class="stats" style="grid-template-columns:repeat(${club.stats.length},minmax(0,1fr))">
${club.stats.map(([v, k]) => `      <div><strong>${esc(v)}</strong><span>${esc(k)}</span></div>`).join('\n')}
    </div>
`;
}

function introSection(club, eyebrow = 'The club') {
  const i = club.intro; const ins = club.insider;
  if (!i && !ins && !(club.stats || []).length) return '';
  return `<section class="band light">
  <div class="wrap">
${statsStrip(club)}${i || ins ? `    <div class="split club-intro">
      <div class="split-intro">
        <p class="eyebrow">${eyebrow}</p>
        ${i ? `<h2>${esc(i.head)}</h2>` : ''}
        <hr class="rule">
      </div>
      <div class="intro-body">
${i ? linkNames(i.body, club.slug).map((p) => `        <p>${p.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, a, u) => `<a class="text-link" href="${u}" target="_blank" rel="noopener">${a}</a>`)}</p>`).join('\n') : ''}
${ins ? `        <aside class="insider">
          <p class="eyebrow">The insider take</p>
          <h3>${esc(ins.head)}</h3>
          <p>${esc(ins.body)}</p>
          <a class="btn solid sm" href="#fees">Get the fees and dues</a>
        </aside>` : ''}
      </div>
    </div>
` : ''}  </div>
</section>
`;
}

function coursesSection(club) {
  if (!(club.courses || []).length) return '';
  return `<section class="band light" style="padding-top:0">
  <div class="wrap">
    <div class="sec-head"><div><p class="eyebrow">The golf</p><h2 style="margin-top:12px">${club.courses.length === 1 ? 'The course' : `${club.courses.length} courses`}</h2></div>${club.coursesNote ? `<p>${esc(club.coursesNote)}</p>` : ''}</div>
    <div class="card-grid">
${club.courses.map((c) => `      <article class="course-card">${c.where ? `<span class="eyebrow">${esc(c.where)}</span>` : ''}<h3>${esc(c.name)}</h3>${c.by ? `<p class="by">${esc(c.by)}</p>` : ''}${c.body ? `<p>${esc(c.body)}</p>` : ''}</article>`).join('\n')}
    </div>
  </div>
</section>
`;
}

function membershipReads() {
  const reads = ['mandatory-vs-optional-club-membership', 'equity-vs-non-equity-country-clubs'].map((sl) => POSTS.find((p) => p.slug === sl)).filter(Boolean);
  return reads.length ? `      <p class="small">Good to know: ${reads.map((p) => `<a href="/journal/${p.slug}/">${esc(p.title)}</a>`).join(' · ')}</p>\n` : '';
}

function membershipSection(club) {
  if (!(club.memberNotes || []).length) return '';
  return `<section class="band light">
  <div class="wrap split">
    <div class="split-intro">
      <p class="eyebrow">Membership</p>
      <h2>${esc(club.memberHead || 'What to know before you join')}</h2>
      <hr class="rule">
      <p>${Array.isArray(club.memberIntro) ? club.memberIntro.map((x) => esc(x).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, a, u) => `<a class="text-link" href="${u}"${/^https?:/.test(u) ? ' target="_blank" rel="noopener"' : ''}>${a}</a>`)).join('</p>\n      <p>') : club.memberIntro ? esc(club.memberIntro) : rfState(club) && !rfState(club).stale ? "The Rangefinder at the top of this page gives you rounded estimates. Fees and dues change, so ask us and we'll send the current schedule." : "We don't publish fees or dues because they change. Ask us and we'll send the current schedule."}</p>
      <div class="cta-row"><a class="btn gold" href="#fees">Get the fees and dues</a></div>
${membershipReads()}    </div>
    <ul class="notes">
${club.memberNotes.map(([b, t]) => `      <li><strong>${esc(b)}</strong> ${esc(t).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, a, u) => `<a class="text-link" href="${u}"${/^https?:/.test(u) ? ' target="_blank" rel="noopener"' : ''}>${a}</a>`)}</li>`).join('\n')}
    </ul>
  </div>
</section>
`;
}

function beforeYouBuy(club) {
  const n = club.beforeYouBuy;
  if (!n) return '';
  const link = (t) => esc(t).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, a, u) => `<a href="${u}"${/^https?:/.test(u) ? ' target="_blank" rel="noopener"' : ''}>${a}</a>`);
  return `<section class="band light" style="padding-top:0">
  <div class="wrap">
    <div class="buying-note buying-note-single" id="before-you-buy">
      <div><p class="eyebrow">${esc(n.eyebrow)}</p><h3>${esc(n.head)}</h3>${n.body.map((p) => `<p>${link(p)}</p>`).join('')}${(n.list || []).length ? `<ul>${n.list.map(([s, t]) => `<li><strong>${esc(s)}</strong> ${link(t)}</li>`).join('')}</ul>` : ''}</div>
    </div>
  </div>
</section>
`;
}

// afterListings: {head, qa: [[question, answer]], foot} section right after the listings (answers allow [text](url) links).
function afterListings(club, n = club.afterListings, id = 'club-access') {
  if (!n) return '';
  const link = (t) => esc(t).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, a, u) => `<a class="text-link" href="${u}"${/^https?:/.test(u) ? ' target="_blank" rel="noopener"' : ''}>${a}</a>`);
  return `<section class="band light" id="${id}">
  <div class="wrap">
    <div class="sec-head"><div>${n.eyebrow ? `<p class="eyebrow">${esc(n.eyebrow)}</p>` : ''}<h2 style="margin-top:12px">${esc(n.head)}</h2></div></div>
${(n.body || []).map((b) => b.h3 ? `    <h3>${esc(b.h3)}</h3>\n` : b.list ? `    <ul class="after-list">${b.list.map(([k, v]) => `<li><b>${esc(k)}</b> ${link(v)}</li>`).join('')}</ul>\n` : `    <p>${link(b)}</p>\n`).join('')}${(n.qa || []).map(([q, a]) => `    <h3>${esc(q)}</h3>\n    <p>${link(a)}</p>`).join('\n')}
${n.foot ? `    <p>${link(n.foot)}</p>\n` : ''}  </div>
</section>
`;
}

function buyingNote(club) {
  const n = club.buyingNote;
  if (!n) return '';
  return `    <div class="buying-note" id="buying-membership">
      <div><p class="eyebrow">${esc(n.eyebrow || 'Membership on a resale')}</p><h3>${esc(n.head)}</h3>${n.body.map((p) => `<p>${esc(p)}</p>`).join('')}</div>
      <div><p class="buying-note-label">Get these from the club in writing before you make an offer</p><ul>${n.checks.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>${n.link ? `<p class="small"><a href="${esc(n.link[1])}">${esc(n.link[0])}</a></p>` : ''}</div>
    </div>
`;
}

function homesIntro(club) {
  const h = club.homes;
  if (!h) return '';
  return `    <div class="sec-head homes-head"><div><p class="eyebrow">Real estate</p><h2 style="margin-top:12px">${esc(h.head)}</h2></div><div class="homes-body">${h.body.map((p) => `<p>${esc(p).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, a, u) => `<a class="text-link" href="${u}"${/^https?:/.test(u) ? ' target="_blank" rel="noopener"' : ''}>${a}</a>`)}</p>`).join('')}</div></div>
`;
}

function locationSection(club) {
  if (!(club.location || []).length) return '';
  return `<section class="band light">
  <div class="wrap">
    <div class="sec-head"><div><p class="eyebrow">Location</p><h2 style="margin-top:12px">Where it is</h2></div></div>
    <div class="glance loc" style="grid-template-columns:repeat(${club.location.length},minmax(0,1fr))">
${club.location.map(([k, v]) => `      <div><span class="eyebrow">${esc(k)}</span><p>${esc(v)}</p></div>`).join('\n')}
    </div>
  </div>
</section>
`;
}

// FAQ answers may hold [text](url) links and blank-line paragraph breaks. Plain answers stay plain text.
const faqRich = (a) => /\]\(|\n\n/.test(a);
const faqHtml = (a) => a.split(/\n\n+/).map((p) => `<p>${esc(p).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => `<a class="text-link" href="${u}"${/^https?:/.test(u) ? ' target="_blank" rel="noopener"' : ''}>${t}</a>`)}</p>`).join('');
function faqSection(club, cta = ['#fees', 'Get the fees and dues']) {
  const faq = clubFaq(club);
  if (!faq.length) return '';
  return `<section class="band light" style="padding-top:0">
  <div class="wrap split">
    <div class="split-intro">
      <p class="eyebrow">FAQ</p>
      <h2>${esc(club.faqHead || `${club.name} questions, answered`)}</h2>
      <hr class="rule">
${club.faqNote ? `      ${faqHtml(club.faqNote)}\n` : ''}      <div class="cta-row"><a class="btn solid sm" href="${cta[0]}">${cta[1]}</a></div>
    </div>
    <div class="faq">
${faq.map(([q, a]) => `      <details><summary>${esc(q)}</summary>${faqRich(a) ? faqHtml(a) : `<p>${esc(a)}</p>`}</details>`).join('\n')}
    </div>
  </div>
</section>
`;
}

function faqJsonld(club) {
  const faq = clubFaq(club);
  return faq.length ? { '@type': 'FAQPage', mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: faqRich(a) ? faqHtml(a) : a } })) } : null;
}

// Internal links: turns the first mention of each club or community name in a guide paragraph into a
// link to its page (never to the page it's on). Takes plain text, returns escaped HTML.
// Short names too ("Seagate" for "Seagate Country Club"), unless the short name is a town ("Jupiter").
const shortName = (n) => n.replace(/( Golf & Country Club| Golf and Country Club| Yacht & Country Club| Beach & Country Club| Country Club| Golf Club| & Club| Club)$/, '').replace(/^The /, '');
const LINKABLE = () => {
  const towns = new Set([...clubs, ...communities].map((c) => c.town));
  const rows = [...clubs.map((c) => [c, `${CLUBS.base}${c.slug}/`]), ...communities.map((c) => [c, `${COMMS.base}${c.slug}/`])]
    .flatMap(([c, href]) => [...new Set([c.name, shortName(c.name)])].map((n) => [n, href, c.slug]));
  return rows.filter(([n]) => n.length > 4 && !towns.has(n)).sort((a, b) => b[0].length - a[0].length);
};
function linkNames(paras, selfSlug, seen = new Set()) {
  return paras.map((text) => {
    let h = esc(text);
    const slots = [];
    // Keep town names whole, so "Royal Palm" (the club) isn't linked inside "Royal Palm Beach" (the town).
    const linkable = LINKABLE();
    for (const t of new Set([...clubs, ...communities].map((c) => c.town).filter(Boolean))) {
      if (linkable.some(([n]) => n !== t && t.includes(n))) h = h.split(esc(t)).join(`\u0000${slots.push(esc(t)) - 1}\u0000`);
    }
    for (const [name, href, s] of linkable) {
      if (s === selfSlug || seen.has(s)) {
        // Hide later mentions of this name as plain text, so a shorter name inside it ("Lotus" in
        // "Lotus Edge") doesn't get linked to the wrong page.
        h = h.split(esc(name)).join(`\u0000${slots.push(esc(name)) - 1}\u0000`);
        continue;
      }
      const i = h.indexOf(esc(name));
      if (i === -1) continue;
      seen.add(s);
      slots.push(`<a href="${href}">${esc(name)}</a>`);
      h = h.slice(0, i) + `\u0000${slots.length - 1}\u0000` + h.slice(i + esc(name).length);
    }
    return h.replace(/\u0000(\d+)\u0000/g, (_, k) => slots[+k]);
  });
}
// Journal posts that name any of these club slugs in their "clubs" front matter.
const postsFor = (slugs) => POSTS.filter((p) => p.clubs.some((s) => slugs.includes(s)));
function journalBand(list, head) {
  if (!list.length) return '';
  return `
<section class="band sand">
  <div class="wrap">
    <div class="sec-head"><h2>${esc(head)}</h2><p><a class="text-link" href="/journal/">See the Journal →</a></p></div>
    ${postCards(list.slice(0, 3))}
  </div>
</section>`;
}

function clubPage(club, section = CLUBS) {
  const listings = listingsBlock(club);
  const nearby = (section === DEVS ? developments : clubs).filter((c) => c.town === club.town && c.slug !== club.slug);
  return layout({
    title: fitTitle(`${club.name} Homes for Sale, ${club.town} | Country Club Dudes`, `${club.name} Homes for Sale, ${club.town}`, `${club.name} Homes for Sale | Country Club Dudes`, `${club.name} Homes for Sale`),
    description: club.seoDescription || `${club.name} homes for sale in ${club.town}, FL. ${club.blurb} See live listings and get the current membership fees and dues.`,
    image: club.photo,
    jsonld: (() => {
      const crumbs = breadcrumbs([[section.label, section.base], ...(townHref(club.town) && section === CLUBS ? [[club.town, townHref(club.town)]] : []), [club.name, `${section.base}${club.slug}/`]]);
      const faq = faqJsonld(club);
      return faq ? JSON.stringify({ '@context': 'https://schema.org', '@graph': [JSON.parse(crumbs), faq] }) : crumbs;
    })(),
    body: `
<section class="hero club-hero dark${heroClass(club.photo)}">
  <div class="wrap">
    <div class="hero-copy">
      <p class="crumbs"><a href="${section.base}">${section.label}</a> / ${townHref(club.town) && section === CLUBS ? `<a href="${townHref(club.town)}">${esc(club.town)}</a>` : esc(club.town)}</p>
      <p class="eyebrow">${esc(club.town)}${club.status ? ` · ${esc(club.status)}` : ''}</p>
      <h1>${esc(club.name)}</h1>
      <p class="lede">${esc(club.lede || club.blurb).replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, a, u) => `<a class="text-link" href="${u}" target="_blank" rel="noopener">${a}</a>`)}</p>
${tagRow(club)}
      <div class="cta-row">
        <a class="btn gold" href="#fees">${club.heroFeeLabel ? esc(club.heroFeeLabel) : 'Get membership fees &amp; dues'}</a>
        ${heroListingsBtn(club, 'outline')}
      </div>
    </div>
    ${photo(club.photo, club.name, `${club.name}: clubhouse, course or aerial`)}
  </div>
</section>

${rangefinder(club)}${club.beforeFees ? afterListings(club, club.beforeFees, 'membership-access') : ''}${feeGate(club, section)}${club.afterFees ? afterListings(club, club.afterFees, 'before-you-buy') : ''}${introSection(club)}${hasImage(`dudes/clubs/${club.slug}.jpg`) ? `<section class="band light toured"><div class="wrap">${dudesFigure(`dudes/clubs/${club.slug}.jpg`, (DUDE_CAPTIONS[club.slug] || `John Silverberg and Shawn Miller at ${club.name}`).replace('{club}', club.name), esc((DUDE_CAPTIONS[club.slug] || 'John and Shawn at {club}.').replace('{club}', club.name)))}</div></section>` : ''}${glanceSection(club)}${scorecardSection(club)}${coursesSection(club)}${club.courses || club.memberNotes ? feeBand(club) : ''}${membershipSection(club)}${beforeYouBuy(club)}
<section class="band sand">
  <div class="wrap">
${homesIntro(club)}${buyingNote(club)}    ${listings}
  </div>
</section>
${afterListings(club)}${locationSection(club)}${faqSection(club)}
${matchSection(club)}
${nearby.length ? `
<section class="band light">
  <div class="wrap">
    <div class="sec-head"><h2>More clubs in ${esc(club.town)}</h2><p><a class="text-link" href="${section === CLUBS && townHref(club.town) ? townHref(club.town) : '/clubs/'}">${section === CLUBS && townHref(club.town) ? `See all ${nearby.length + 1} in ${esc(club.town)} →` : 'See all clubs →'}</a></p></div>
    ${clubCards(nearby.slice(0, 3), section.base, { blurb: false })}
  </div>
</section>` : ''}${section === CLUBS ? journalBand(postsFor([club.slug]), `More on ${club.name}`) : ''}`,
  });
}

// Search menu entries, keyed the way search.json "menu" refers to them.
function menuEntry(key) {
  if (key === 'all') return { key, href: '/search/', label: SEARCH.all.label, group: 'find', cls: 'sub-all' };
  if (key === 'clubs') return { key, href: '/clubs/', label: 'Club communities', group: 'find' };
  if (key === 'no-club') return { key, href: '/search/no-club/', label: SEARCH.noClub.label, group: 'find' };
  if (key === 'beach') return BEACH.buildings.length ? { key, href: BEACH_BASE, label: 'Beach condos', group: 'find' } : null;
  if (key === 'new-developments') return developments.length ? { key, href: '/new-developments/', label: 'New developments', group: 'find' } : null;
  const life = SEARCH.lifestyle.find((c) => c.slug === key);
  if (life) return { key, href: `/search/${key}/`, label: life.label, group: 'lifestyle' };
  const mem = SEARCH.membership.find((c) => c.slug === key);
  if (mem) return { key, href: `/search/${key}/`, label: mem.label, group: 'membership' };
  return null;
}
const MENU = (SEARCH.menu || ['all']).map(menuEntry).filter(Boolean);
// Only categories in the menu get pages, tags and sitemap entries. The rest wait until they're added back.
const LIVE = FEATURES.filter((f) => (SEARCH.menu || []).includes(f.slug));
const isLive = (slug) => LIVE.some((f) => f.slug === slug);

// 6 or fewer items: one simple list. 7 or more: three labeled columns.
function searchMenu() {
  const link = (e) => `<li><a${e.cls ? ` class="${e.cls}"` : ''} href="${e.href}">${esc(e.label)}</a></li>`;
  if (MENU.length <= 6) {
    return `<div class="sub simple" id="sub-search"><ul>
            ${MENU.map(link).join('\n            ')}
          </ul></div>`;
  }
  const groups = [['find', 'Find a home'], ['lifestyle', 'By lifestyle'], ['membership', 'By membership']]
    .map(([g, h]) => [h, MENU.filter((e) => e.group === g)]).filter(([, items]) => items.length);
  return `<div class="sub mega" id="sub-search">
${groups.map(([h, items]) => `          <div class="mega-col"><p class="mega-h">${h}</p><ul>
            ${items.map(link).join('\n            ')}
          </ul></div>`).join('\n')}
        </div>`;
}

function searchNav(active) {
  // Same items as the Search menu, so the two always match.
  return `<nav class="chip-nav" aria-label="Search by">${MENU.map((e) => `<a href="${e.href}"${e.key === active ? ' aria-current="page"' : ''}>${esc(e.key === 'all' ? 'All homes' : e.label)}</a>`).join('')}</nav>`;
}

function idxBlock(embed, what, note) {
  const live = allHomesUrl();
  return embed
    ? `<div class="idx">${embed}</div>`
    : live ? `<div class="listings" id="listings">
        <p class="pending">${note || 'Search every home for sale across the towns we cover, live from the MLS.'}</p>
        <p>Filter by price, beds, and town on the search page. Questions about a club or HOA? Ask us anytime.</p>
        <div class="cta-row"><a class="btn solid" href="${esc(live)}" target="_blank" rel="noopener">Search homes for sale</a><a class="btn outline" href="/#match">Send a Club Match</a></div>
      </div>`
    : `<div class="listings" id="listings">
        <p class="pending">Live listings for ${esc(what)} are coming soon.</p>
        <p>Want to see what's for sale today? Send a Club Match and John will send you every active listing that fits.</p>
        <a class="btn solid" href="/#match">Send a Club Match</a>
      </div>`;
}

function emptyList(msg) {
  return `<div class="listings">
        <p class="pending">${msg}</p>
        <p>Tell us what you're looking for and we'll send the places that fit, with real costs and what's for sale today.</p>
        <a class="btn solid" href="/#match">Get my Club Match</a>
      </div>`;
}

// Cards for a mixed list of clubs and communities; each card carries its type for the toggle.
function mixedCards(list) {
  return `<div class="card-grid">
${list.map((c) => `      <a class="club-card" data-type="${c._type}" href="${c._type === 'club' ? CLUBS.base : COMMS.base}${c.slug}/"><span class="eyebrow">${esc(c.town)} · ${c._type === 'club' ? 'Club' : 'No club'}</span><h3>${esc(c.name)}</h3><p>${esc(c.blurb)}</p><span class="go">${c._type === 'club' ? 'Read the guide' : 'See the community'} →</span></a>`).join('\n')}
    </div>`;
}

function searchShell({ title, description, hero, active, listHead, list, idx, idxWhat }) {
  return layout({
    title, description,
    body: `
${hero}
<section class="band light">
  <div class="wrap">
    ${searchNav(active)}
    ${listHead}
    ${list}
  </div>
</section>
<section class="band sand">
  <div class="wrap">
    <div class="sec-head"><div><p class="eyebrow">For sale now</p><h2 style="margin-top:12px">Homes for sale</h2></div></div>
    ${idxBlock(idx, idxWhat, 'Open any community above to see just its homes, or search every home for sale across the towns we cover.')}
  </div>
</section>
${matchSection(null)}`,
  });
}

function searchAllPage() {
  const a = SEARCH.all;
  return layout({
    title: 'Search Homes for Sale | Country Club Dudes',
    description: 'Search homes for sale in Palm Beach County, in club communities and communities without a club.',
    body: `
${pageHero('Search', esc(a.title), esc(a.intro))}
<section class="band light">
  <div class="wrap">
    ${searchNav('all')}
    <div class="split-choice">
      <a class="choice" href="/clubs/"><span class="eyebrow">${clubs.length} clubs</span><h3>Club communities</h3><p>Golf, racquets, dining and a social calendar, with membership attached.</p><span class="go">Browse club guides →</span></a>
      <a class="choice" href="/search/no-club/"><span class="eyebrow">No membership required</span><h3>${esc(SEARCH.noClub.label)}</h3><p>Gated, 55+ and waterfront neighborhoods without club dues.</p><span class="go">Browse communities →</span></a>
    </div>
    ${idxBlock(a.idx, 'all homes')}
  </div>
</section>`,
  });
}

function noClubPage() {
  const n = SEARCH.noClub;
  const list = communities.map((c) => ({ ...c, _type: 'community' }));
  return searchShell({
    title: fitTitle(`${n.title} | Country Club Dudes`, n.title),
    description: `${n.intro} Palm Beach County homes for sale.`,
    hero: pageHero('Search', esc(n.title), esc(n.intro)),
    active: 'no-club',
    listHead: `<div class="sec-head"><div><p class="eyebrow">${list.length ? `${list.length} communit${list.length === 1 ? 'y' : 'ies'}` : 'Communities'}</p><h2 style="margin-top:12px">Communities</h2></div>${isLive('optional-membership') ? '<p>Not sure you want a club? <a class="text-link" href="/search/optional-membership/">See clubs with optional membership →</a></p>' : ''}</div>`,
    list: list.length ? mixedCards(list) : emptyList("We're putting this list together now."),
    idx: n.idx, idxWhat: 'communities without a club',
  });
}

function featurePage(cat, clubsOnly) {
  const list = [
    ...clubs.filter((c) => (c.tags || []).includes(cat.tag)).map((c) => ({ ...c, _type: 'club' })),
    ...(clubsOnly ? [] : communities.filter((c) => (c.tags || []).includes(cat.tag)).map((c) => ({ ...c, _type: 'community' }))),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const nClub = list.filter((c) => c._type === 'club').length, nComm = list.length - nClub;
  const toggle = clubsOnly ? '' : `<div class="seg" role="group" aria-label="Show">
      <button type="button" data-show="all" aria-pressed="true">All <span>${list.length}</span></button>
      <button type="button" data-show="club" aria-pressed="false">With a club <span>${nClub}</span></button>
      <button type="button" data-show="community" aria-pressed="false">Without a club <span>${nComm}</span></button>
    </div>`;
  return searchShell({
    title: fitTitle(`${cat.title} | Country Club Dudes`, cat.title),
    description: `${cat.intro} Palm Beach County homes for sale and community guides.`,
    hero: pageHero('Search', esc(cat.title), esc(cat.intro)),
    active: cat.slug,
    listHead: `<div class="sec-head"><div><p class="eyebrow">${clubsOnly ? 'Clubs' : 'Communities'}</p><h2 style="margin-top:12px">${clubsOnly ? 'Clubs that fit' : 'Places that fit'}</h2></div>${toggle}</div>`,
    list: list.length ? `<div class="filterable">${mixedCards(list)}<div class="filter-empty" hidden>${emptyList('Nothing here yet for this filter.')}</div></div>` : emptyList("We're putting this list together now."),
    idx: cat.idx, idxWhat: cat.title.toLowerCase(),
  });
}

// Community without a club: hero, highlights, listings and the Club Match form.
function communityPage(c) {
  return layout({
    title: fitTitle(`${c.name} Homes for Sale, ${c.town} | Country Club Dudes`, `${c.name} Homes for Sale, ${c.town}`, `${c.name} Homes for Sale | Country Club Dudes`, `${c.name} Homes for Sale`),
    description: c.seoDescription || `${c.name} homes for sale in ${c.town}, FL, with no club membership required. ${c.blurb} See live listings.`,
    image: c.photo,
    jsonld: (() => {
      const crumbs = breadcrumbs([['Communities without a club', '/search/no-club/'], ...(townHref(c.town) ? [[c.town, townHref(c.town)]] : []), [c.name, `/communities/${c.slug}/`]]);
      const faq = faqJsonld(c);
      return faq ? JSON.stringify({ '@context': 'https://schema.org', '@graph': [JSON.parse(crumbs), faq] }) : crumbs;
    })(),
    body: `
<section class="hero club-hero dark${heroClass(c.photo)}">
  <div class="wrap">
    <div class="hero-copy">
      <p class="crumbs"><a href="/search/no-club/">Communities without a club</a> / ${townHref(c.town) ? `<a href="${townHref(c.town)}">${esc(c.town)}</a>` : esc(c.town)}</p>
      <p class="eyebrow">${esc(c.town)} · No club membership</p>
      <h1>${esc(c.name)}</h1>
      <p class="lede">${esc(c.blurb)}</p>
${tagRow(c)}
      <div class="cta-row">${heroListingsBtn(c)}<a class="btn outline" href="#match">Ask about this community</a></div>
    </div>
    ${photo(c.photo, c.name, `${c.name}: entrance, streetscape or aerial`)}
  </div>
</section>
${introSection(c, 'The community')}${scorecardSection(c).replace(/href="#fees">Get the fees and dues/, 'href="#match">Ask about this community')}<section class="band sand">
  <div class="wrap">
${homesIntro(c)}    ${listingsBlock(c)}
  </div>
</section>
${locationSection(c)}${faqSection(c, ['#match', 'Ask about this community'])}
${matchSection(null)}`,
  });
}

// Beach condos: every building, grouped by town from Deerfield Beach north to Jupiter Island.
function beachIndex() {
  const towns = BEACH.towns.filter((t) => townBuildings(t.town).length);
  const n = BEACH.buildings.length;
  return layout({
    title: 'Beach Condos, Deerfield Beach to Jupiter Island | Country Club Dudes',
    description: `${n} oceanfront condo buildings from Deerfield Beach to Jupiter Island, town by town, with live listings for each building.`,
    body: `
${pageHero('Beach condos', 'Deerfield Beach to Jupiter Island', `${n} oceanfront condo buildings, town by town from south to north. Pick a building to see what's for sale in it right now.`)}
<section class="band light" aria-labelledby="beach-access-heading">
  <div class="wrap">
    <div class="town-group">
      <h2 id="beach-access-heading">Beach access by building</h2>
      <div class="sec-head">
        <p>See which condo buildings sit directly on the sand and which have beach access across the road, from south to north.</p>
      </div>
      <table class="card-table" aria-labelledby="beach-access-heading">
        <thead><tr><th scope="col">No.</th><th scope="col">Town / Building</th><th scope="col">Beach access</th></tr></thead>
        <tbody>
          <tr>
            <td class="n">1</td>
            <td class="q"><span class="eyebrow">Deerfield Beach</span><br><a class="text-link" href="https://www.countryclubdudes.com/beach/tiara-east/">Tiara East</a><br><span class="listing-addr">333 NE 21st Ave</span><br><a class="text-link listing-addr" href="https://homes.countryclubdudes.com/idx/results/listings?pt=sfr&amp;zipcode%5B%5D=33441&amp;aw_address%5B%5D=333+NE+21st" target="_blank" rel="noopener" aria-label="See units for sale in Tiara East">See units for sale →</a></td>
            <td class="why"><strong>Across the road with beach access</strong><br>The beach clubhouse, not the residences, is on the sand.</td>
          </tr>
          <tr>
            <td class="n">2</td>
            <td class="q"><span class="eyebrow">Deerfield Beach</span><br><a class="text-link" href="https://www.countryclubdudes.com/beach/orchid-beach/">Orchid Beach</a><br><span class="listing-addr">701 SE 21st Ave</span><br><a class="text-link listing-addr" href="https://homes.countryclubdudes.com/idx/results/listings?pt=sfr&amp;zipcode%5B%5D=33441&amp;aw_address%5B%5D=701+SE+21st" target="_blank" rel="noopener" aria-label="See units for sale in Orchid Beach">See units for sale →</a></td>
            <td class="why"><strong>Across the road with beach access</strong></td>
          </tr>
          <tr>
            <td class="n">3</td>
            <td class="q"><span class="eyebrow">Juno Beach</span><br><a class="text-link" href="https://www.countryclubdudes.com/beach/beachfront-at-juno-beach/">Beachfront at Juno Beach</a><br><span class="listing-addr">530 Ocean Dr</span><br><a class="text-link listing-addr" href="https://homes.countryclubdudes.com/idx/results/listings?pt=sfr&amp;zipcode%5B%5D=33408&amp;aw_address%5B%5D=530+Ocean+D" target="_blank" rel="noopener" aria-label="See units for sale in Beachfront at Juno Beach">See units for sale →</a></td>
            <td class="why"><strong>Directly on the sand</strong></td>
          </tr>
          <tr>
            <td class="n">4</td>
            <td class="q"><span class="eyebrow">Jupiter</span><br><a class="text-link" href="https://www.countryclubdudes.com/beach/ocean-trail/">Ocean Trail</a><br><span class="listing-addr">100, 200, 300 and 400 Ocean Trail Way</span><br><a class="text-link listing-addr" href="https://homes.countryclubdudes.com/idx/results/listings?pt=sfr&amp;zipcode%5B%5D=33477&amp;aw_address%5B%5D=100+Ocean+Trail&amp;aw_address%5B%5D=200+Ocean+Trail&amp;aw_address%5B%5D=300+Ocean+Trail&amp;aw_address%5B%5D=400+Ocean+Trail" target="_blank" rel="noopener" aria-label="See units for sale in Ocean Trail">See units for sale →</a></td>
            <td class="why"><strong>Directly on the sand</strong><br>No road to cross to reach the beach.</td>
          </tr>
          <tr>
            <td class="n">5</td>
            <td class="q"><span class="eyebrow">Jupiter Island</span><br><a class="text-link" href="https://www.countryclubdudes.com/beach/passages-of-jupiter-island/">Passages of Jupiter Island</a><br><span class="listing-addr">19750 S Beach Rd</span><br><a class="text-link listing-addr" href="https://homes.countryclubdudes.com/idx/results/listings?pt=sfr&amp;zipcode%5B%5D=33469&amp;aw_address%5B%5D=19750+S+Beach&amp;aw_address%5B%5D=19750+Beach" target="_blank" rel="noopener" aria-label="See units for sale in Passages of Jupiter Island">See units for sale →</a></td>
            <td class="why"><strong>Directly on the sand</strong></td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</section>
<section class="band light">
  <div class="wrap">
    ${searchNav('beach')}
    <nav class="chip-nav town-jump" aria-label="Jump to a town">${towns.map((t) => `<a href="#${slug(t.town)}">${esc(t.town)}</a>`).join('')}</nav>
${towns.map((t) => {
    const all = townBeachUrl(t.town);
    return `    <div class="town-group" id="${slug(t.town)}"><h2>${esc(t.town)}</h2>
    <div class="sec-head"><p>${esc(t.intro || '')}</p>${all ? `<p><a class="text-link" href="${esc(all)}" target="_blank" rel="noopener">Units for sale in all ${townBuildings(t.town).length} ${esc(t.town)} buildings →</a></p>` : ''}</div>
    ${beachCards(townBuildings(t.town))}
    </div>`;
  }).join('\n')}
  </div>
</section>
${matchSection(null)}`,
  });
}

// BreadcrumbList schema from [name, path] pairs.
function breadcrumbs(items) {
  return JSON.stringify({ '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: items.map(([name, p], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + p })) });
}

// One town: its clubs, its communities without a club, and a live search of every home for sale there.
function townPage(t) {
  // Optional town guide: src/guides/towns/<town slug>.json with intro {head, body[]}, faq [[q, a]] and seoDescription.
  const gf = path.join(GUIDES_DIR, 'towns', `${t.slug}.json`);
  const guide = fs.existsSync(gf) ? JSON.parse(fs.readFileSync(gf, 'utf8')) : null;
  const cityId = ((SEARCH.heroSearch || {}).cityIds || {})[t.name];
  const all = cityId ? idxUrl([['city[]', cityId]]) : '';
  // Optional raw HTML section placed after the club list band, before the town guide intro:
  // src/guides/towns/<town slug>.compare.html (used word for word).
  const cf = path.join(GUIDES_DIR, 'towns', `${t.slug}.compare.html`);
  const compare = fs.existsSync(cf) ? fs.readFileSync(cf, 'utf8').trim() : '';
  const n = t.clubs.length;
  const intro = `${n ? `${n} country club${n === 1 ? '' : 's'}` : ''}${n && t.communities.length ? ' and ' : ''}${t.communities.length ? `${t.communities.length} communit${t.communities.length === 1 ? 'y' : 'ies'} without a club` : ''} in ${t.name}, with live listings and what membership costs.`;
  return layout({
    title: fitTitle(`${t.name} Country Club Homes for Sale | Country Club Dudes`, `${t.name} Country Club Homes for Sale`),
    description: (guide && guide.seoDescription) || `${t.name}, FL country club homes for sale: ${intro.charAt(0).toLowerCase() + intro.slice(1)}`,
    jsonld: JSON.stringify([JSON.parse(breadcrumbs([['Clubs', '/clubs/'], [t.name, `/towns/${t.slug}/`]])),
      { '@context': 'https://schema.org', '@type': 'ItemList', name: `${t.name} country clubs`,
        itemListElement: t.clubs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, url: `${SITE}/clubs/${c.slug}/` })) },
      ...(guide && (guide.faq || []).length ? [{ '@context': 'https://schema.org', ...faqJsonld(guide) }] : [])]),
    body: `
${pageHero(`${esc(t.name)}, Florida`, `${esc(t.name)} country club homes`, esc(intro.charAt(0).toUpperCase() + intro.slice(1)))}
<section class="band light">
  <div class="wrap">
${all ? `    <div class="cta-row" style="margin-bottom:32px"><a class="btn solid" href="${esc(all)}" target="_blank" rel="noopener">See every home for sale in ${esc(t.name)}</a><a class="btn outline" href="#match">Help me pick a club</a></div>
` : ''}${n ? `    <div class="town-group"><h2>Country clubs in ${esc(t.name)}</h2>
    ${clubCards(t.clubs)}
    </div>
` : ''}${t.communities.length ? `    <div class="town-group"><h2>${esc(t.name)} communities without a club</h2>
    ${clubCards(t.communities, COMMS.base)}
    </div>
` : ''}    <p><a class="text-link" href="/clubs/">See clubs in every town →</a></p>
  </div>
</section>
${compare ? `${compare}\n` : ''}${guide && guide.intro ? `<section class="band sand">
  <div class="wrap split">
    <div class="split-intro"><p class="eyebrow">${esc(t.name)} guide</p><h2>${esc(guide.intro.head)}</h2><hr class="rule"></div>
    <div>${linkNames(guide.intro.body).map((p) => `<p>${p}</p>`).join('')}</div>
  </div>
</section>
` : ''}${guide ? faqSection({ name: `${t.name} country club`, faq: guide.faq }, ['#match', 'Help me pick a club']) : ''}${journalBand(postsFor(t.clubs.map((c) => c.slug)), `From the Journal: ${t.name} clubs`)}
${matchSection(null)}`,
  });
}

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function beachCards(list) {
  return `<div class="card-grid">
${list.map((b) => `      <a class="club-card" href="${BEACH_BASE}${b.slug}/"><span class="eyebrow">${esc(b.town)}</span><h3>${esc(b.name)}</h3>${(b.address || []).length ? `<span class="listing-addr card-addr">${esc(b.address[0])}</span>` : ''}<p>${esc(b.blurb)}</p><span class="go">See the building →</span></a>`).join('\n')}
    </div>`;
}

function beachPage(b) {
  const live = !b.idx && buildingUrl(b);
  const btn = live ? `<a class="btn gold" href="${esc(live)}" target="_blank" rel="noopener">See units for sale</a>` : `<a class="btn gold" href="#listings">See units for sale</a>`;
  const listings = b.idx ? `<div id="listings" class="idx">${b.idx}</div>` : live
    ? `<div class="listings" id="listings">
        <p class="pending">See every unit for sale in ${esc(b.name)} right now, live from the MLS.</p>
        <p>Find one you like? Ask us about the HOA, assessments and rental rules before you book a showing.</p>
        <div class="cta-row"><a class="btn solid" href="${esc(live)}" target="_blank" rel="noopener">See units for sale in ${esc(b.name)}</a><a class="btn outline" href="#match">Get alerts for new listings</a></div>
      </div>`
    : `<div class="listings" id="listings">
        <p class="pending">Live listings for ${esc(b.name)} are coming soon.</p>
        <p>Want to see what's for sale here today? Send us a note below and John will send you every active listing.</p>
        <a class="btn solid" href="#match">Send me the listings</a>
      </div>`;
  const nearby = townBuildings(b.town).filter((x) => x.slug !== b.slug);
  return layout({
    title: `${b.name} Condos for Sale, ${b.town} | Country Club Dudes`,
    description: `${b.name}, an oceanfront condo building in ${b.town}: units for sale and what it's like to live there.`,
    body: `
<section class="hero club-hero dark">
  <div class="wrap">
    <div class="hero-copy">
      <p class="crumbs"><a href="${BEACH_BASE}">Beach condos</a> / <a href="${BEACH_BASE}#${slug(b.town)}">${esc(b.town)}</a></p>
      <p class="eyebrow">${esc(b.town)}${(b.address || []).length ? ` · ${esc(b.address.length > 2 ? `${b.address[0]} and ${b.address.length - 1} more` : b.address.join(', '))}` : ''}</p>
      <h1>${esc(b.name)}</h1>
      <p class="lede">${esc(b.blurb)}</p>
${tagRow(b)}
      <div class="cta-row">${btn}<a class="btn outline" href="#match">Ask about this building</a></div>
    </div>
    ${photo(b.photo, b.name, `${b.name}: building, beach or view`)}
  </div>
</section>
<section class="band sand">
  <div class="wrap">
    <div class="sec-head"><div><p class="eyebrow">For sale now</p><h2 style="margin-top:12px">Units for sale in ${esc(b.name)}</h2></div></div>
    ${listings}
  </div>
</section>
${matchSection(null)}
${nearby.length ? `
<section class="band light">
  <div class="wrap">
    <div class="sec-head"><h2>More beach buildings in ${esc(b.town)}</h2><p><a class="text-link" href="${BEACH_BASE}">See all beach condos →</a></p></div>
    ${beachCards(nearby.slice(0, 3))}
  </div>
</section>` : ''}`,
  });
}

function tagRow(c) {
  const tags = LIVE.filter((f) => (c.tags || []).includes(f.tag));
  return tags.length ? `      <div class="tag-row">${tags.map((f) => `<a class="tag" href="/search/${f.slug}/">${esc(f.label)}</a>`).join('')}</div>` : '';
}

// ---- Journal -------------------------------------------------------------------------------

// Small Markdown converter (no installs): ## and ### headings, paragraphs, - and 1. lists,
// > quotes, **bold**, *italic*, [links](url), ![images](src), and raw HTML lines.
function md(src) {
  const inline = (t) => esc(t)
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, a, u) => `<img src="${u}" alt="${a}" loading="lazy">`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, a, u) => `<a href="${u}"${/^https?:/.test(u) && !u.includes('countryclubdudes.com') ? ' target="_blank" rel="noopener"' : ''}>${a}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  const out = [], toc = [];
  const blocks = src.trim().split(/\n{2,}/);
  for (const b of blocks) {
    const lines = b.split('\n');
    let mm;
    if (/^</.test(b.trim())) out.push(b);
    else if ((mm = b.match(/^(#{2,3})\s+(.+)$/))) {
      const id = mm[2].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      if (mm[1].length === 2) toc.push([id, mm[2]]);
      out.push(`<h${mm[1].length} id="${id}">${inline(mm[2])}</h${mm[1].length}>`);
    } else if (lines.length > 1 && lines.every((l) => /^\s*\|.*\|\s*$/.test(l))) {
      const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((x) => x.trim());
      const rows = lines.filter((l) => !/^\s*\|[\s:|-]+\|\s*$/.test(l)).map(cells);
      out.push(`<div class="table-wrap"><table><thead><tr>${rows[0].map((h) => `<th scope="col">${inline(h)}</th>`).join('')}</tr></thead><tbody>${rows.slice(1).map((r) => `<tr>${r.map((c, i) => (i === 0 ? `<th scope="row">${inline(c)}</th>` : `<td>${inline(c)}</td>`)).join('')}</tr>`).join('')}</tbody></table></div>`);
    } else if (lines.every((l) => /^\s*[-*]\s+/.test(l))) out.push(`<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*]\s+/, ''))}</li>`).join('')}</ul>`);
    else if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) out.push(`<ol>${lines.map((l) => `<li>${inline(l.replace(/^\s*\d+[.)]\s+/, ''))}</li>`).join('')}</ol>`);
    else if (lines.every((l) => /^>\s?/.test(l))) out.push(`<blockquote>${inline(lines.map((l) => l.replace(/^>\s?/, '')).join(' '))}</blockquote>`);
    else out.push(`<p>${inline(lines.join(' '))}</p>`);
  }
  return { html: out.join('\n'), toc };
}

const fmtDate = (d) => (d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');

function postCards(list, feature = false) {
  return `<div class="post-grid${feature ? ' feature' : ''}">
${list.map((p) => `      <a class="post-card" href="/journal/${p.slug}/" data-topic="${esc(p.topic)}">
        <div class="post-img">${p.image && hasImage(p.image) ? `<img src="/images/${esc(p.image)}" alt="" loading="lazy">` : '<img class="post-mark" src="/images/ccd-key-gold.png" alt="">'}</div>
        <div class="post-body"><span class="eyebrow">${esc(p.topic)}</span><h3>${esc(p.title)}</h3><p>${esc(p.description)}</p><span class="post-meta">${fmtDate(p.date)} · ${p.minutes} min read</span></div>
      </a>`).join('\n')}
    </div>`;
}

function journalIndex() {
  const topics = [...new Set(POSTS.map((p) => p.topic))];
  return layout({
    title: 'The Journal: Country Club Buying Guides | Country Club Dudes',
    description: 'Guides to Palm Beach County country clubs: membership costs, club comparisons, and what to ask before you buy in a club community.',
    body: `
${pageHero('The Journal', 'Club guides and buying advice', 'What we learn inside Palm Beach County&#39;s clubs: membership costs, club comparisons, and the questions to ask before you buy.')}
<section class="band light">
  <div class="wrap">
${topics.length > 1 ? `    <div class="seg journal-filter" role="group" aria-label="Topic"><button type="button" data-topic="all" aria-pressed="true">All</button>${topics.map((t) => `<button type="button" data-topic="${esc(t)}" aria-pressed="false">${esc(t)}</button>`).join('')}</div>\n` : ''}    ${postCards(POSTS, true)}
  </div>
</section>
${matchSection(null)}`,
  });
}

function postPage(p) {
  const { html, toc } = md(p.body);
  const related = POSTS.filter((x) => x.slug !== p.slug).sort((a, b) => (b.topic === p.topic) - (a.topic === p.topic)).slice(0, 3);
  const mentioned = p.clubs.map((slug) => clubs.find((c) => c.slug === slug) || communities.find((c) => c.slug === slug)).filter(Boolean);
  const url = `${SITE}/journal/${p.slug}/`;
  const jsonld = JSON.stringify([
    { '@context': 'https://schema.org', '@type': 'BlogPosting', headline: p.title, description: p.description, datePublished: p.date, dateModified: p.updated || p.date,
      author: { '@type': p.author === 'The Country Club Dudes' ? 'Organization' : 'Person', name: p.author },
      publisher: { '@type': 'Organization', name: 'Country Club Dudes', logo: { '@type': 'ImageObject', url: `${SITE}/images/ccd-logo-stacked-dark.png` } },
      image: `${SITE}/images/${p.image && hasImage(p.image) ? p.image : 'share/ccd-share.jpg'}`, mainEntityOfPage: url },
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Journal', item: `${SITE}/journal/` },
      { '@type': 'ListItem', position: 2, name: p.title, item: url }] },
  ]);
  return layout({
    title: fitTitle(`${p.title} | Country Club Dudes`, p.title), description: p.description, image: p.image, type: 'article', jsonld,
    body: `
<section class="page-hero dark post-hero">
  <div class="wrap">
    <p class="crumbs"><a href="/journal/">Journal</a> / ${esc(p.topic)}</p>
    <h1>${esc(p.title)}</h1>
    ${p.description ? `<p class="lede">${esc(p.description)}</p>` : ''}
    <p class="post-byline">${p.author === 'The Country Club Dudes' ? `${faces('sm')}By John Silverberg &amp; Shawn Miller` : esc(p.author)} · ${fmtDate(p.date)} · ${p.minutes} min read</p>
  </div>
</section>
${p.image && hasImage(p.image) ? `<div class="post-cover wrap"><img src="/images/${esc(p.image)}" alt="${esc(p.title)}" width="1440" height="810" fetchpriority="high"></div>` : ''}
<section class="band light post-band">
  <div class="wrap post-layout">
    <article class="prose">
${toc.length >= 3 ? `      <nav class="toc" aria-label="In this article"><p class="eyebrow">In this article</p><ul>${toc.map(([id, t]) => `<li><a href="#${id}">${esc(t)}</a></li>`).join('')}</ul></nav>\n` : ''}${html}
      <aside class="post-cta">${dudesFigure('dudes/journal.jpg', 'John Silverberg and Shawn Miller', '', 'dudes-figure dudes-post')}<p class="eyebrow">Club Match</p><h3>Want this for the clubs you're considering?</h3><p>Tell us how you play and what you want to spend. We'll send two or three clubs that fit, with real dues and what's for sale today.</p><a class="btn gold" href="#match">Get my Club Match</a></aside>
    </article>
  </div>
</section>
${mentioned.length ? `<section class="band sand">
  <div class="wrap">
    <div class="sec-head"><div><p class="eyebrow">In this article</p><h2 style="margin-top:12px">Clubs and communities mentioned</h2></div></div>
    ${[[mentioned.filter((c) => clubs.includes(c)), CLUBS.base], [mentioned.filter((c) => !clubs.includes(c)), COMMS.base]].filter(([l]) => l.length).map(([l, b]) => clubCards(l, b)).join('\n')}
  </div>
</section>` : ''}
${related.length ? `<section class="band light">
  <div class="wrap">
    <div class="sec-head"><h2>Keep reading</h2><p><a class="text-link" href="/journal/">All articles →</a></p></div>
    ${postCards(related)}
  </div>
</section>` : ''}
${matchSection(null)}`,
  });
}

// ---- Privacy policy (template: John and Premier Listings should review before launch) ------------
function privacyPage() {
  const updated = 'November 24, 2026';
  const sec = (h, ...ps) => `<h2>${h}</h2>\n${ps.map((x) => (x.startsWith('<') ? x : `<p>${x}</p>`)).join('\n')}`;
  return layout({
    title: 'Privacy Policy | Country Club Dudes',
    description: 'How Country Club Dudes and Premier Listings collect, use and protect your information, including phone calls, texts and email.',
    body: `
${pageHero('Legal', 'Privacy policy', `Last updated ${updated}`)}
<section class="band light post-band">
  <div class="wrap post-layout">
    <article class="prose">
<p>This policy explains how Country Club Dudes, a team of licensed real estate agents with Premier Listings ("we", "us"), collects, uses and protects information when you use countryclubdudes.com (the "site").</p>
${sec('Information we collect',
  '<ul><li><strong>Information you give us:</strong> your name, mobile number, email address and anything you share in our forms, such as the areas, budget, clubs and amenities you&#39;re interested in.</li><li><strong>Information collected automatically:</strong> basic technical and usage information, such as pages viewed, device and browser type, approximate location and how you arrived at the site, collected through cookies and similar tools (for example Google Analytics).</li></ul>')}
${sec('How we use your information',
  '<ul><li>To respond to your inquiry and send the clubs, communities and listings you asked about.</li><li>To contact you by phone call, text message and email about real estate, as you agreed when you submitted a form.</li><li>To improve the site and understand which pages are useful.</li><li>To meet legal, licensing and record-keeping requirements.</li></ul>')}
${sec('Calls, text messages and email',
  'When you check the consent box on our form, you agree that Country Club Dudes and Premier Listings may contact you by phone, text message and email at the number and address you provided, including calls and texts sent using automated technology. Consent isn&#39;t a condition of buying or selling a home.',
  'Message and data rates may apply, and message frequency varies. You can reply <strong>STOP</strong> to any text to opt out, or <strong>HELP</strong> for help. You can unsubscribe from emails using the link in any email, or ask us to stop calling at any time.',
  '<strong>We do not sell, rent or share your mobile number or text messaging consent with third parties or affiliates for their marketing purposes.</strong>')}
${sec('How we share information',
  'We share information only as needed to run the site and serve you:',
  '<ul><li><strong>Our brokerage,</strong> Premier Listings, and the agents on our team.</li><li><strong>Service providers</strong> that work on our behalf, such as website hosting and forms (Netlify), our customer relationship manager (Follow Up Boss), listing search (IDX Broker), email and texting tools, and analytics (Google). They may use your information only to provide their services to us.</li><li><strong>When required by law,</strong> or to protect our rights, our clients or others.</li></ul>',
  'We do not sell your personal information.')}
${sec('Cookies and analytics',
  'We use cookies and similar tools to understand how the site is used and, where enabled, to measure advertising. You can block or delete cookies in your browser settings; the site will still work.')}
${sec('Listing information and other sites',
  'Home searches open on our listing search provider&#39;s site, and some links go to Instagram and other sites. Those sites have their own privacy policies. Listing information is provided by the MLS and is deemed reliable but not guaranteed.')}
${sec('How long we keep information',
  'We keep your information for as long as needed to serve you and to meet legal and brokerage record-keeping requirements.')}
${sec('Your choices',
  'You can ask us to update or delete your contact information, or to stop contacting you, at any time using the details below.')}
${sec('Children',
  'This site is not meant for children under 13, and we don&#39;t knowingly collect their information.')}
${sec('Changes to this policy',
  'We may update this policy from time to time. The date at the top shows when it last changed.')}
${sec('Contact us',
  `Country Club Dudes at Premier Listings, Delray Beach, Florida<br>Shawn Miller: <a href="tel:${PHONES.shawn[1]}">${PHONES.shawn[0]}</a><br>John Silverberg: <a href="tel:${PHONES.john[1]}">${PHONES.john[0]}</a>`)}
    </article>
  </div>
</section>`,
  });
}

// ---- Page not found (Netlify serves dist/404.html for any missing page) --------------------------
function notFoundPage() {
  return layout({
    title: 'Page not found | Country Club Dudes',
    description: 'That page could not be found.',
    noindex: true,
    body: `
<section class="hero hero-full dark nf">
  ${heroMedia()}
  <div class="wrap">
    <div class="hero-copy">
      <p class="hero-kicker">Error 404</p>
      <h1>That shot went out of bounds.</h1>
      <p class="lede">The page you were looking for isn&#39;t here. It may have moved, or the link may have a typo. Try a search, or pick up from one of these.</p>
      ${heroSearch()}
      <p class="hero-alt"><a class="text-link" href="/">Home</a> <span aria-hidden="true">·</span> <a class="text-link" href="/clubs/">Club guides</a> <span aria-hidden="true">·</span> <a class="text-link" href="/search/">Search all homes</a>${POSTS.length ? ' <span aria-hidden="true">·</span> <a class="text-link" href="/journal/">Journal</a>' : ''} <span aria-hidden="true">·</span> <a class="text-link" href="/#match">Get my Club Match</a></p>
    </div>
  </div>
</section>`,
  });
}

function thanksPage() {
  return layout({
    title: 'Thanks | Country Club Dudes',
    description: 'Thanks for reaching out to the Country Club Dudes.',
    noindex: true,
    body: `
<section class="page-hero dark" style="min-height:60vh">
  <div class="wrap">
    <p class="eyebrow">Club Match received</p>
    <h1>Got it. We'll be in touch soon.</h1>
    <p class="lede">John or Shawn will reach out with your short list, usually the same day.</p>
    <div class="dudes-line">${faces('lg')}<p class="contact-line">Can't wait? Call or text Shawn at <a class="text-link" href="tel:${PHONES.shawn[1]}">${PHONES.shawn[0]}</a> or John at <a class="text-link" href="tel:${PHONES.john[1]}">${PHONES.john[0]}</a>.</p></div>
    ${dudesFigure('dudes/thanks.jpg', 'John Silverberg and Shawn Miller', '')}
    <div class="cta-row"><a class="btn gold" href="/clubs/">Keep browsing clubs</a></div>
  </div>
</section>`,
  });
}

// Thank-you page for the fees and dues form on one club (or development) page. noindex and left
// out of the sitemap. "Keep browsing" goes back to that club; the text link goes to the full list.
function feeThanksPage(club, section = CLUBS) {
  const all = section === DEVS ? 'Browse all new developments' : 'Browse all clubs';
  return layout({
    title: `Thanks | ${club.name} | Country Club Dudes`,
    description: `Thanks for requesting the ${club.name} fees and dues schedule.`,
    noindex: true,
    body: `
<section class="page-hero dark" style="min-height:60vh">
  <div class="wrap">
    <p class="eyebrow">${ownerOf(club) ? 'Request received' : 'Fees &amp; dues request received'}</p>
    <h1>Got it. We'll be in touch soon.</h1>
    <p class="lede">${ownerOf(club) ? `${whoReaches(club)} will reach out about ${esc(club.name)}, usually the same day.` : `John or Shawn will send you the current ${esc(club.name)} membership fees and dues schedule, usually the same day.`}</p>
    <div class="dudes-line">${faces('lg', ownerOf(club))}<p class="contact-line">${callLine(club, "Can't wait?")}</p></div>
    ${dudesFigure('dudes/thanks.jpg', 'John Silverberg and Shawn Miller', '')}
    <div class="cta-row"><a class="btn gold" href="${section.base}${club.slug}/">Keep browsing ${esc(club.name)}</a></div>
    <p class="hero-alt" style="margin-top:18px"><a class="text-link" href="${section.base}">${all}</a></p>
  </div>
</section>`,
  });
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
fs.copyFileSync(path.join(SRC, 'styles.css'), path.join(OUT, 'styles.css'));
if (fs.existsSync(path.join(SRC, 'images'))) fs.cpSync(path.join(SRC, 'images'), path.join(OUT, 'images'), { recursive: true });
write('index.html', homePage());
write('clubs/index.html', clubsIndex());
for (const club of clubs) {
  write(`clubs/${club.slug}/index.html`, clubPage(club));
  write(`clubs/${club.slug}/thanks/index.html`, feeThanksPage(club));
}
// New Developments is hidden until src/developments.json has at least one entry.
if (developments.length) {
  write('new-developments/index.html', developmentsIndex());
  for (const dev of developments) {
    write(`new-developments/${dev.slug}/index.html`, clubPage(dev, DEVS));
    write(`new-developments/${dev.slug}/thanks/index.html`, feeThanksPage(dev, DEVS));
  }
}
write('search/index.html', searchAllPage());
write('search/no-club/index.html', noClubPage());
for (const cat of SEARCH.lifestyle.filter((c) => isLive(c.slug))) write(`search/${cat.slug}/index.html`, featurePage(cat, false));
for (const cat of SEARCH.membership.filter((c) => isLive(c.slug))) write(`search/${cat.slug}/index.html`, featurePage(cat, true));
for (const c of communities) write(`communities/${c.slug}/index.html`, communityPage(c));
if (BEACH.buildings.length) {
  write('beach/index.html', beachIndex());
  for (const b of BEACH.buildings) write(`beach/${b.slug}/index.html`, beachPage(b));
}
for (const t of TOWNS) write(`towns/${t.slug}/index.html`, townPage(t));
write('thanks/index.html', thanksPage());
write('privacy/index.html', privacyPage());
write('404.html', notFoundPage());
if (POSTS.length) {
  write('journal/index.html', journalIndex());
  for (const p of POSTS) write(`journal/${p.slug}/index.html`, postPage(p));
  // A post without its own image goes out with the generic share card and a blank thumbnail.
  for (const p of POSTS) if (!(p.image && hasImage(p.image))) console.warn(`Journal: "${p.slug}" has no image. Add src/images/journal/${p.slug}.jpg (1440x810) or it shares with the generic card.`);
}
const urls = ['/', '/clubs/', ...TOWNS.map((t) => `/towns/${t.slug}/`), '/search/', '/search/no-club/', ...LIVE.map((c) => `/search/${c.slug}/`), ...communities.map((c) => `/communities/${c.slug}/`), ...clubs.map((c) => `/clubs/${c.slug}/`), ...(developments.length ? ['/new-developments/', ...developments.map((d) => `/new-developments/${d.slug}/`)] : []), ...(BEACH.buildings.length ? [BEACH_BASE, ...BEACH.buildings.map((b) => `${BEACH_BASE}${b.slug}/`)] : []), ...(POSTS.length ? ['/journal/', ...POSTS.map((p) => `/journal/${p.slug}/`)] : []), '/privacy/'];
// lastmod tells Google when to recrawl: articles use their own date (or "updated"), every other page
// uses the date of the latest commit, which is when the site's content last changed.
let SITE_UPDATED = new Date().toISOString().slice(0, 10);
try { SITE_UPDATED = require('child_process').execSync('git log -1 --format=%cs', { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || SITE_UPDATED; } catch (e) { /* not a git checkout: use today */ }
const postDates = Object.fromEntries(POSTS.map((p) => [`/journal/${p.slug}/`, p.updated || p.date]));
const lastmod = (u) => postDates[u] || SITE_UPDATED;
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${SITE}${u}</loc><lastmod>${lastmod(u)}</lastmod></url>`).join('\n')}\n</urlset>\n`);
write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`);
console.log(`Built ${clubs.length} club pages, ${BEACH.buildings.length} beach building pages and ${developments.length} new development pages into dist/`);
