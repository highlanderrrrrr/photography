// ============================================================
// Lee Sagi — Photography
//
// albums.json
//   "albums":   album folders under images/, in menu order
//   "homepage": the Work page, one "album/file" per line, in display order
//   "homepage2": optional second section under the first (e.g. color photos),
//   with "homepage2Label" as its small heading
// images/<album>/album.json
//   title, cover, and photos: {"file", "caption"?, "w"?, "h"?}
//   w/h (pixel size) let rows lay out before images load; without them
//   the row is laid out again once the photo arrives.
// Each photo can have up to three sizes, all with the same file name:
//   thumbnails/<file>  ~800px   small tiles
//   large/<file>       1600px   big tiles
//   <file>             original lightbox
// A missing size falls back to the next larger one.
// ============================================================

let albums = [];
let homepage = [];
let homepage2 = [];
let currentList = [];
let currentIndex = 0;
const exifCache = new Map();

const views = {
  work: document.getElementById('work-view'),
  collections: document.getElementById('collections-view'),
  album: document.getElementById('album-view'),
  about: document.getElementById('about-view'),
  contact: document.getElementById('contact-view')
};
const homeStrips = document.getElementById('home-strips');
const homeStrips2 = document.getElementById('home-strips-2');
const homeLabel2 = document.getElementById('home-label-2');
const albumStrips = document.getElementById('album-strips');
const albumTitleEl = document.getElementById('album-title');
const collectionsGrid = document.getElementById('collections-grid');
const emptyState = document.getElementById('empty-state');

const lightbox = document.getElementById('lightbox');
const lbImage = document.getElementById('lb-image');
const lbCaption = document.getElementById('lb-caption');
const lbExif = document.getElementById('lb-exif');
const lbOuting = document.getElementById('lb-outing');
// Outing pages (outings/<name>/index.html) carry their photos in this tag instead of using albums.json
const outingData = document.getElementById('outing-data');
const outingStrips = Array.from(document.querySelectorAll('.outing-strip'));
const secStrips = Array.from(document.querySelectorAll('.sec-strip'));
// Which outing each photo belongs to (made by build-seo.py), for the link under the caption
let photoOutings = {};

// ---------- Loading ----------

if (outingData) {
  initOuting();
} else {
  fetch('/outings/outings.json')
    .then((res) => (res.ok ? res.json() : {}))
    .then((map) => { photoOutings = map || {}; })
    .catch(() => {});
  loadSite();
}

function initOuting() {
  const data = JSON.parse(outingData.textContent);
  const photos = data.photos.map((p) => ({
    key: p.key,
    file: '/images/' + p.key,
    large: '/images/' + p.key.replace(/\/([^/]+)$/, '/large/$1'),
    thumb: '/images/' + p.key.replace(/\/([^/]+)$/, '/thumbnails/$1'),
    caption: p.caption || '',
    ratio: p.w && p.h ? p.w / p.h : 0,
    lat: p.lat,
    lon: p.lon,
    mapUrl: p.mapUrl // set by build-lights.py: the stop's own map link, used for "View on map"
  }));
  // Older outing pages: one strip after each paragraph.
  outingStrips.forEach((strip) => {
    const start = Number(strip.dataset.start) || 0;
    const count = strip.children.length;
    buildStrips(strip, photos.slice(start, start + count), photos, start);
    layoutStrips(strip);
  });
  // Cover photo: opens the full-screen viewer at the first photo.
  const cover = document.querySelector('.o-cover-img');
  if (cover) cover.addEventListener('click', (e) => { e.preventDefault(); openLightbox(photos, 0); });
  // Time sections: every photo opens the viewer at its place in the whole outing.
  secStrips.forEach((strip) => {
    const start = Number(strip.dataset.start) || 0;
    strip.querySelectorAll('.sfig').forEach((fig, i) => {
      fig.photo = photos[start + i];
      const link = fig.querySelector('a');
      if (link) link.addEventListener('click', (e) => { e.preventDefault(); openLightbox(photos, start + i); });
    });
    layoutSecStrip(strip);
  });
  // Preview on this Mac only: show where text is still missing. Never shown on the live site.
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
    document.querySelectorAll('.o-sec.empty .o-body').forEach((body) => {
      const p = document.createElement('p');
      p.className = 'o-ph';
      p.textContent = 'Write about ' + body.parentElement.dataset.stamp + ' here, under its time line in outing.txt. (Only you see this, in preview.)';
      body.prepend(p);
    });
    const intro = document.querySelector('.o-intro');
    if (intro && !intro.querySelector('p')) {
      const p = document.createElement('p');
      p.className = 'o-ph';
      p.textContent = 'Write the intro under the --- line in outing.txt: why you went, what you were after. (Only you see this, in preview.)';
      intro.appendChild(p);
    }
  }
  const mapEl = document.getElementById('outing-map');
  if (mapEl) buildOutingMap(mapEl, photos);
  setTimeout(() => voteInitOuting(photos), 0); // after the voting code below has loaded
}

// Rows of three that fill the width; a row of one or two keeps the same height and sits centered.
// Phones get one photo per row.
function layoutSecStrip(strip) {
  if (!strip || strip.offsetParent === null) return;
  const figs = Array.from(strip.querySelectorAll('.sfig'));
  strip.querySelectorAll('.srow').forEach((r) => r.replaceWith(...r.childNodes));
  const W = strip.getBoundingClientRect().width - 1;
  const gap = 14;
  const ratio = (f) => (f.photo && f.photo.ratio) || 1.5;
  const rows = [];
  const per = W > 700 ? 3 : 1;
  for (let i = 0; i < figs.length; i += per) rows.push(figs.slice(i, i + per));
  const fullH = (W - gap * 2) / 4.5;  // height of a row of three 3:2 photos
  let lastFullH = 0;  // Short rows match the full row above them (2026-12-02)
  rows.forEach((row) => {
    const sum = row.reduce((s, f) => s + ratio(f), 0);
    let h = (W - gap * (row.length - 1)) / sum;
    // No full row above (a short section): a lone photo is sized like a row of two of its shape,
    // a pair like a row of three; capped at 75% of the window height, never smaller than before (2026-12-02 v3).
    const k = row.length === 1 ? 2 : 3;
    const ownH = Math.max(fullH, Math.min((W - gap * (k - 1)) / (k * (sum / row.length)), window.innerHeight * 0.75));
    if (per === 3 && row.length < 3) h = Math.min(h, lastFullH || ownH);
    else if (per === 3) lastFullH = h;
    const div = document.createElement('div');
    div.className = 'srow';
    row.forEach((f) => { f.style.width = Math.floor(ratio(f) * h) + 'px'; div.appendChild(f); });
    strip.appendChild(div);
  });
}

// Map with a pin per located photo; a pin opens a small preview, the preview opens the photo.
function buildOutingMap(el, photos) {
  const figure = el.closest('figure');
  const pts = photos.map((p, i) => ({ p, i })).filter(({ p }) => typeof p.lat === 'number' && typeof p.lon === 'number');
  if (!window.L || pts.length < 2) { if (figure) figure.hidden = true; return; }
  const map = L.map(el, { scrollWheelZoom: false, dragging: !L.Browser.mobile });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
  }).addTo(map);
  pts.forEach(({ p, i }) => {
    const pin = L.circleMarker([p.lat, p.lon], { radius: 7, color: '#000', weight: 2, fillColor: '#fff', fillOpacity: 1 }).addTo(map);
    const box = document.createElement('button');
    box.type = 'button';
    box.className = 'map-pop';
    const img = document.createElement('img');
    img.src = p.thumb;
    img.alt = p.caption;
    img.onerror = () => { img.onerror = null; img.src = p.large; };
    box.appendChild(img);
    if (p.caption) {
      const t = document.createElement('span');
      t.textContent = p.caption.split(' - ')[0];
      box.appendChild(t);
    }
    box.addEventListener('click', () => { map.closePopup(); openLightbox(photos, i); });
    pin.bindPopup(box, { closeButton: false, maxWidth: 220, minWidth: 180 });
  });
  map.fitBounds(pts.map(({ p }) => [p.lat, p.lon]), { padding: [40, 40], maxZoom: 17 });
}

function loadSite() {
fetch('albums.json')
  .then((res) => {
    if (!res.ok) throw new Error('albums.json not found');
    return res.json();
  })
  .then((payload) => {
    const dirs = Array.isArray(payload) ? payload : (payload.albums || []);
    return Promise.all(dirs.map((dir) => loadAlbum(dir).catch((err) => {
      console.warn('Skipping album', dir, err);
      return null;
    }))).then((loaded) => {
      albums = loaded.filter(Boolean);
      homepage = resolveHomepage(Array.isArray(payload) ? null : payload.homepage);
      homepage2 = !Array.isArray(payload) && Array.isArray(payload.homepage2) && payload.homepage2.length ? resolveHomepage(payload.homepage2) : [];
      homeLabel2.textContent = (!Array.isArray(payload) && payload.homepage2Label) || '';
      homeLabel2.hidden = !homepage2.length;
      route();
    });
  })
  .catch((err) => {
    console.error(err);
    emptyState.textContent = 'Could not load albums.json. Check the browser console.';
    emptyState.hidden = false;
  });
}

function loadAlbum(dir) {
  const base = 'images/' + dir + '/';
  return fetch(base + 'album.json')
    .then((res) => {
      if (!res.ok) throw new Error('album.json not found in ' + base);
      return res.json();
    })
    .then((album) => {
      const photos = (album.photos || []).map((p) => ({
        key: dir + '/' + p.file,
        file: base + p.file,
        large: base + 'large/' + p.file,
        thumb: base + 'thumbnails/' + p.file,
        caption: p.caption || '',
        favorite: p.favorite === true,
        ratio: p.w && p.h ? p.w / p.h : 0,
        albumTitle: album.title || dir
      }));
      const cover = photos.find((p) => album.cover && p.key === dir + '/' + album.cover) || photos[0];
      return { id: dir, title: album.title || dir, cover, photos };
    });
}

// "homepage" lists photos as "album/file". Unknown entries are skipped with a
// console warning. Without a list, photos marked "favorite" are used instead.
function resolveHomepage(list) {
  const byKey = new Map();
  albums.forEach((a) => a.photos.forEach((p) => byKey.set(p.key, p)));
  if (Array.isArray(list) && list.length) {
    return list.map((key) => {
      const p = byKey.get(key);
      if (!p) console.warn('homepage: no photo named', key);
      return p;
    }).filter(Boolean);
  }
  const favorites = [];
  albums.forEach((a) => a.photos.forEach((p) => { if (p.favorite) favorites.push(p); }));
  return favorites;
}

// ---------- Routing ----------

window.addEventListener('hashchange', route);

function route() {
  const hash = decodeURIComponent(location.hash.replace(/^#/, ''));
  let view = 'work';
  let album = null;
  if (hash.startsWith('album/')) {
    album = albums.find((a) => a.id === hash.slice(6));
    view = album ? 'album' : 'collections';
  } else if (views[hash]) {
    view = hash;
  }

  Object.entries(views).forEach(([name, el]) => { el.hidden = name !== view; });
  document.querySelectorAll('nav a[data-view]').forEach((a) => {
    const active = a.dataset.view === view || (view === 'album' && a.dataset.view === 'collections');
    if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });

  // Work page = its own poll (set "home", 2026-11-29), separate from collections and outings.
  if (view === 'album') voteActivate('album-' + album.id, 'collection');
  else if (view === 'work') voteActivate('home', 'page');
  else voteActivate(null);
  voteBanner(view === 'work' ? homeStrips : albumStrips, view === 'album' || view === 'work');

  if (view === 'work') {
    document.title = 'Lee Sagi — Photography';
    const allHome = homepage.concat(homepage2);
    if (!homeStrips.childElementCount) buildStrips(homeStrips, homepage, allHome, 0);
    if (homepage2.length && !homeStrips2.childElementCount) buildStrips(homeStrips2, homepage2, allHome, homepage.length);
    [homeStrips, homeStrips2].forEach((s) => Array.from(s.children).forEach((t) => voteDecorate(t, t.photo)));
    voteRefresh();
    layoutStrips(homeStrips);
    layoutStrips(homeStrips2);
  } else if (view === 'collections') {
    document.title = 'Collections — Lee Sagi';
    if (!collectionsGrid.childElementCount) buildCollections();
    layoutStrips(collectionsGrid);
  } else if (view === 'album') {
    document.title = album.title + ' — Lee Sagi';
    albumTitleEl.textContent = album.title;
    if (albumStrips.dataset.album !== album.id) {
      albumStrips.dataset.album = album.id;
      buildStrips(albumStrips, album.photos);
      Array.from(albumStrips.children).forEach((t) => voteDecorate(t, t.photo));
      voteRefresh();
    }
    layoutStrips(albumStrips);
  } else {
    document.title = view.charAt(0).toUpperCase() + view.slice(1) + ' — Lee Sagi';
  }
  window.scrollTo(0, 0);
}

// ---------- Collections ----------

// Collection covers in the same justified rows as the Work page (2026-11-12),
// each with its name on the photo.
function buildCollections() {
  collectionsGrid.innerHTML = '';
  albums.forEach((album, index) => {
    const c = album.cover || {};
    const a = document.createElement('a');
    a.className = 'tile collection-tile';
    a.href = '#album/' + encodeURIComponent(album.id);
    a.setAttribute('aria-label', album.title + ', ' + album.photos.length + (album.photos.length === 1 ? ' photo' : ' photos'));
    a.photo = { ratio: c.ratio || 0, thumb: c.thumb, large: c.large, file: c.file };
    a.style.setProperty('--ar', c.ratio || 1.5);
    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    img.loading = index < 3 ? 'eager' : 'lazy';
    if (!c.ratio) {
      img.addEventListener('load', () => {
        if (!img.naturalWidth) return;
        a.photo.ratio = img.naturalWidth / img.naturalHeight;
        a.style.setProperty('--ar', a.photo.ratio);
        layoutStrips(collectionsGrid);
      }, { once: true });
    }
    const name = document.createElement('span');
    name.className = 'collection-name';
    name.textContent = album.title;
    a.append(img, name);
    collectionsGrid.appendChild(a);
  });
}

// ---------- Photo rows ----------

function buildStrips(container, photos, all = photos, offset = 0) {
  container.innerHTML = '';
  photos.forEach((photo, index) => {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'tile';
    tile.setAttribute('aria-label', photo.caption ? 'Open: ' + photo.caption : 'Open photo ' + (index + 1));
    tile.style.setProperty('--ar', photo.ratio || 1.5);
    tile.photo = photo;

    const img = document.createElement('img');
    img.alt = photo.caption || '';
    img.decoding = 'async';
    if (offset + index < 3) { img.loading = 'eager'; img.fetchPriority = 'high'; } else { img.loading = 'lazy'; }
    if (!photo.ratio) {
      // No w/h in album.json: lay the row out again once the real shape is known.
      img.addEventListener('load', () => {
        if (!img.naturalWidth) return;
        photo.ratio = img.naturalWidth / img.naturalHeight;
        tile.style.setProperty('--ar', photo.ratio);
        layoutStrips(container);
      }, { once: true });
    }
    tile.appendChild(img);
    tile.addEventListener('click', () => openLightbox(all, offset + index));
    container.appendChild(tile);
  });
}

// Splits photos into rows that exactly fill the width. Breaks are chosen so
// rows stay near the target height, rows with a vertical photo may run taller
// (so it isn't squeezed), and three photos per row is preferred.
function layoutStrips(container) {
  if (!container || container.offsetParent === null) return;
  const tiles = Array.from(container.children);
  if (!tiles.length) return;
  const ar = tiles.map((t) => t.photo.ratio || 1.5);
  const W = container.getBoundingClientRect().width - 1;
  const gap = parseFloat(getComputedStyle(container).columnGap) || 0;
  const wide = W > 700;
  // Above phone width the row height scales with the page (460px at a 1354px grid),
  // so a narrower window shows the same rows, just smaller.
  const target = wide ? W * (460 / 1354) : parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--row'));
  const preferThree = wide ? Math.pow(target * 0.9, 2) : 0;

  const n = ar.length;
  const best = new Array(n + 1).fill(Infinity);
  const cut = new Array(n + 1).fill(0);
  best[0] = 0;
  for (let j = 1; j <= n; j++) {
    let sum = 0;
    for (let i = j - 1; i >= 0; i--) {
      sum += ar[i];
      const k = j - i;
      const h = (W - gap * (k - 1)) / sum;
      if (h < target * 0.45) break;
      let tall = 0;
      for (let x = i; x < j; x++) if (ar[x] < 1) tall++;
      const goal = tall ? target * 1.45 : target;
      let cost = best[i] + Math.pow(h - goal, 2);
      for (let x = i; x < j; x++) if (ar[x] < 1 && ar[x] * h < W * 0.26) cost += Math.pow(W * 0.26 - ar[x] * h, 2) * 4;
      if (k !== 3) cost += preferThree;
      if (cost < best[j]) { best[j] = cost; cut[j] = i; }
    }
  }
  const rows = [];
  // Main page (2026-12-24): always 3 photos per row, so the order in albums.json decides
  // the rows; only the last row can hold fewer, and it's never taller than the row above.
  const three = wide && container === homeStrips;
  if (three) for (let i = 0; i < n; i += 3) rows.push([i, Math.min(i + 3, n)]);
  else for (let j = n; j > 0; j = cut[j]) rows.unshift([cut[j], j]);

  const dpr = window.devicePixelRatio || 1;
  let above = 0;
  rows.forEach(([i, j]) => {
    let sum = 0;
    for (let x = i; x < j; x++) sum += ar[x];
    let h = (W - gap * (j - i - 1)) / sum;
    if (three && j - i < 3 && above) h = Math.min(h, above);
    above = h;
    for (let x = i; x < j; x++) {
      const w = ar[x] * h;
      tiles[x].style.width = w + 'px';
      tiles[x].style.height = h + 'px';
      pickSize(tiles[x].querySelector('img'), tiles[x].photo, Math.max(w, h) * dpr);
    }
  });
}

// Smallest file that's sharp at this tile size; only ever upgrades.
function pickSize(img, photo, neededPx) {
  const level = neededPx <= 760 ? 0 : 1;
  if (img.dataset.level !== undefined && Number(img.dataset.level) >= level) return;
  img.dataset.level = level;
  setSource(img, level === 0 ? [photo.thumb, photo.large, photo.file] : [photo.large, photo.file]);
}

function setSource(img, candidates) {
  let i = 0;
  img.onerror = () => { i += 1; if (i < candidates.length) img.src = candidates[i]; };
  img.src = candidates[0];
}

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { layoutStrips(homeStrips); layoutStrips(homeStrips2); layoutStrips(albumStrips); layoutStrips(collectionsGrid); outingStrips.forEach(layoutStrips); secStrips.forEach(layoutSecStrip); }, 80);
});

// ---------- Lightbox ----------

// [degrees, minutes, seconds] + "N"/"S"/"E"/"W" -> signed decimal degrees, or null
function gpsDegrees(dms, ref) {
  if (typeof dms === 'number') return /[SW]/i.test(ref || '') ? -Math.abs(dms) : dms;
  if (!Array.isArray(dms) || dms.length < 2) return null;
  const v = Number(dms[0]) + Number(dms[1]) / 60 + Number(dms[2] || 0) / 3600;
  if (!isFinite(v)) return null;
  return /[SW]/i.test(ref || '') ? -v : v;
}

async function getPhotoMeta(photo) {
  if (exifCache.has(photo.file)) return exifCache.get(photo.file);
  let text = '';
  let map = '';
  if (window.exifr) {
    const tags = await window.exifr.parse(photo.file, { pick: ['Make', 'Model', 'FocalLength', 'FNumber', 'ExposureTime', 'ISO', 'GPSLatitude', 'GPSLongitude', 'GPSLatitudeRef', 'GPSLongitudeRef'] }).catch(() => null);
    if (tags) {
      const parts = [];
      const camera = tags.Model || tags.Make;
      if (camera) parts.push(camera);
      if (tags.FocalLength) parts.push(Math.round(tags.FocalLength) + 'mm');
      if (tags.FNumber) parts.push('ƒ/' + tags.FNumber);
      if (tags.ExposureTime) parts.push(tags.ExposureTime >= 1 ? tags.ExposureTime + 's' : '1/' + Math.round(1 / tags.ExposureTime) + 's');
      if (tags.ISO) parts.push('ISO ' + tags.ISO);
      text = parts.join(' · ');
      const lat = typeof tags.latitude === 'number' ? tags.latitude : gpsDegrees(tags.GPSLatitude, tags.GPSLatitudeRef);
      const lon = typeof tags.longitude === 'number' ? tags.longitude : gpsDegrees(tags.GPSLongitude, tags.GPSLongitudeRef);
      if (lat !== null && lon !== null) {
        map = 'https://www.google.com/maps?q=' + lat.toFixed(6) + ',' + lon.toFixed(6);
      }
    }
  }
  if (photo.mapUrl) map = photo.mapUrl; // Christmas lights page: the house's address, not the camera's lagging GPS
  const meta = { text, map };
  exifCache.set(photo.file, meta);
  return meta;
}

// Viewer controls (2026-11-12): caption, arrows and X show when a photo opens,
// fade after UI_HIDE_MS, and come back on tap/click (toggle) or mouse move.
const UI_HIDE_MS = 3000;
let uiTimer = null;
let uiShownAt = 0;
function showUI() {
  if (lightbox.classList.contains('lb-ui-hidden')) uiShownAt = Date.now();
  lightbox.classList.remove('lb-ui-hidden');
  clearTimeout(uiTimer);
  uiTimer = setTimeout(hideUI, UI_HIDE_MS);
}
function hideUI() {
  clearTimeout(uiTimer);
  // keep the controls up while the mouse rests on them
  if (lightbox.querySelector('.lb-meta-box a:hover, .lb-close:hover, .lb-nav:hover')) { uiTimer = setTimeout(hideUI, UI_HIDE_MS); return; }
  lightbox.classList.add('lb-ui-hidden');
}
function toggleUI() {
  // a click right after the mouse brought the controls back keeps them up
  if (lightbox.classList.contains('lb-ui-hidden') || Date.now() - uiShownAt < 700) showUI(); else hideUI();
}

function openLightbox(list, index) {
  currentList = list;
  currentIndex = index;
  showCurrent();
  lightbox.hidden = false;
  document.body.style.overflow = 'hidden';
  voteRefresh();
  lbHistoryPush();
}

function closeLightbox() {
  lightbox.hidden = true;
  clearTimeout(uiTimer);
  document.body.style.overflow = '';
  lbHistoryDrop();
}

// Back button closes the viewer (2026-11-29). Opening a photo adds one entry to the
// browser history (same address); Back (or the phone's back gesture) removes it and
// closes the viewer, leaving the page where it was. Arrows and swipes add nothing, so
// one Back always closes. The X and Esc take the entry back out, so a later Back
// goes to the previous page as before.
let lbInHistory = false;
function lbHistoryPush() {
  if (lbInHistory) return;
  try { history.pushState({ lb: 1 }, '', location.href); lbInHistory = true; } catch (e) { /* history blocked */ }
}
function lbHistoryDrop() {
  if (!lbInHistory) return;
  lbInHistory = false;
  if (history.state && history.state.lb) history.back();
}
window.addEventListener('popstate', () => {
  if (!lbInHistory) return;
  lbInHistory = false;          // the entry is already gone
  if (!lightbox.hidden) closeLightbox();
});
// Page reloaded (or came back) while its viewer entry was still in the history: the viewer
// is closed now, so turn that entry back into a plain one.
if (history.state && history.state.lb && lightbox.hidden) {
  try { history.replaceState(null, '', location.href); } catch (e) { /* ignore */ }
}

// GoatCounter: log each photo shown in the lightbox as an event
function trackPhoto(photo) {
  try {
    if (window.goatcounter && window.goatcounter.count) {
      window.goatcounter.count({
        path: 'photo: ' + photo.file.replace(/^\/?images\//, ''),
        title: photo.caption || '',
        event: true,
      });
    }
  } catch (e) { /* analytics blocked or not loaded */ }
}

async function showCurrent() {
  const photo = currentList[currentIndex];
  trackPhoto(photo);
  showUI();
  lbImage.alt = photo.caption || '';
  setSource(lbImage, [photo.file, photo.large]);
  lbCaption.textContent = photo.caption || '';
  lbExif.textContent = '';
  voteRefresh();
  const outing = photoOutings[photo.key];
  if (lbOuting) {
    lbOuting.hidden = !outing;
    if (outing) { lbOuting.href = outing.url; lbOuting.textContent = 'From the outing: ' + outing.short + ' \u2192'; }
  }
  const next = currentList[(currentIndex + 1) % currentList.length];
  if (next) { const pre = new Image(); pre.src = next.file; }
  const meta = await getPhotoMeta(photo);
  if (currentList[currentIndex] !== photo) return;
  lbExif.textContent = meta.text;
  if (meta.map) {
    const a = document.createElement('a');
    a.className = 'lb-map';
    a.href = meta.map;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = 'View on map \u2197';
    if (meta.text) lbExif.append(' \u00b7 ');
    lbExif.append(a);
  }
}

function showNext() { currentIndex = (currentIndex + 1) % currentList.length; showCurrent(); }
function showPrev() { currentIndex = (currentIndex - 1 + currentList.length) % currentList.length; showCurrent(); }

document.getElementById('lb-close').addEventListener('click', closeLightbox);
document.getElementById('lb-next').addEventListener('click', showNext);
document.getElementById('lb-prev').addEventListener('click', showPrev);
// The photo fills the screen, so a tap or click on it shows or hides the caption and controls.
// Close with the X or Esc.
lightbox.addEventListener('click', (e) => {
  if (e.target === lightbox || e.target === lbImage || e.target.closest('.lb-meta-box') && !e.target.closest('a')) toggleUI();
});
let lastMove = 0;
lightbox.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return; // phones: only taps toggle
  const now = Date.now();
  if (now - lastMove < 150) return;
  lastMove = now;
  showUI();
});

document.addEventListener('keydown', (e) => {
  if (lightbox.hidden) return;
  if (e.key === 'Escape') { closeLightbox(); return; }
  if (e.key === 'ArrowRight') showNext();
  if (e.key === 'ArrowLeft') showPrev();
});

// Swipe on touch screens
let touchX = 0;
let touchY = 0;
lightbox.addEventListener('touchstart', (e) => {
  if (e.touches.length !== 1) return;
  touchX = e.touches[0].clientX;
  touchY = e.touches[0].clientY;
}, { passive: true });
lightbox.addEventListener('touchend', (e) => {
  const t = e.changedTouches[0];
  if (!t) return;
  const dx = t.clientX - touchX;
  const dy = t.clientY - touchY;
  if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
  if (dx < 0) showNext(); else showPrev();
}, { passive: true });

document.getElementById('year').textContent = new Date().getFullYear();

// ---------- Pick your top 3 (2026-11-29) ----------
// Each outing, each collection and the Work page (set "home", added 2026-11-29) is its own poll:
// a visitor can pick up to 3 photos per page, and a pick on one page doesn't show on another.
// Picks are kept in this browser (localStorage) and sent to the photo-votes Worker on Cloudflare.
// Totals are private: https://photo-votes.btbw666.workers.dev/stats (password).
// Hearts: viewer = always (stays when the controls fade); tiles = hover heart on a laptop,
// always-visible faint heart on phones/tablets, tappable without opening the photo (2026-12-02).
// No "N of 3" counter (it read like a rating); the 4th pick shows a short message instead.
// Links with ?vote also show a short banner.

const VOTE_API = 'https://photo-votes.btbw666.workers.dev';
const VOTE_MAX = 3;
const VOTE_KEY = 'leesagi-votes';
const voteHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
const voteVerb = voteHover ? 'click' : 'tap';
const voteParam = new URLSearchParams(location.search).has('vote');
const HEART_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';

let voteSet = null;      // e.g. "album-the-streets" or "outing-rockridge-college-avenue-midday"
let voteKind = '';       // "collection" or "outing" (used in the messages)
let votePending = 0;
let voteMemory = null;   // used when localStorage is blocked

function voteLoad() {
  if (voteMemory) return voteMemory;
  let data = null;
  try { data = JSON.parse(localStorage.getItem(VOTE_KEY) || 'null'); } catch (e) { /* blocked */ }
  if (!data || typeof data !== 'object') data = {};
  if (typeof data.browser !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(data.browser)) {
    data.browser = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
      : 'b-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
  }
  if (!data.sets || typeof data.sets !== 'object') data.sets = {};
  voteMemory = data;
  voteSave();
  return data;
}
function voteSave() { try { localStorage.setItem(VOTE_KEY, JSON.stringify(voteMemory)); } catch (e) { /* keep in memory */ } }
function votePicks() { const d = voteLoad(); return voteSet ? (d.sets[voteSet] || []) : []; }
function voteSetPicks(list) { const d = voteLoad(); d.sets[voteSet] = list; voteSave(); }
function voteId(photo) { return photo && photo.key ? photo.key.split('/').pop() : ''; }

// Switch the current poll (null = no hearts, e.g. Collections list, About, Contact).
function voteActivate(set, kind) {
  voteSet = set;
  voteKind = kind || '';
  document.body.classList.toggle('vote-on', !!set);
  voteRefresh();
  if (!set) return;
  // The Worker is the source of truth; it fixes this browser's list if the two drifted.
  const asked = set;
  fetch(VOTE_API + '/mine?set=' + encodeURIComponent(set) + '&browser=' + encodeURIComponent(voteLoad().browser))
    .then((r) => (r.ok ? r.json() : null))
    .then((res) => {
      if (!res || !Array.isArray(res.picks) || voteSet !== asked || votePending) return;
      voteSetPicks(res.picks.slice(0, VOTE_MAX));
      voteRefresh();
    })
    .catch(() => {});
}

// Add a heart to a photo tile (album rows, outing sections, outing cover).
function voteDecorate(tile, photo) {
  if (!tile || !photo || tile.querySelector('.vote-heart')) return;
  const id = voteId(photo);
  if (!id) return;
  const heart = document.createElement('span');
  heart.className = 'vote-heart';
  heart.dataset.photo = id;
  heart.innerHTML = HEART_SVG;
  heart.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    voteToggle(photo);
  });
  tile.classList.add('has-vote');
  tile.appendChild(heart);
}

function voteToggle(photo) {
  if (!voteSet) return;
  const id = voteId(photo);
  const picks = votePicks();
  const picked = !picks.includes(id);
  if (picked && picks.length >= VOTE_MAX) { voteLimitMessage(); return; }
  const before = picks.slice();
  voteSetPicks(picked ? picks.concat(id) : picks.filter((p) => p !== id));
  voteRefresh();
  const set = voteSet;
  votePending++;
  fetch(VOTE_API + '/pick', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ set, photo: id, browser: voteLoad().browser, picked })
  })
    .then((r) => {
      if (r.ok) return;
      voteRevert(set, before);
      if (r.status === 409) voteLimitMessage(); else voteToast('Couldn’t save your pick. Please try again.');
    })
    .catch(() => { voteRevert(set, before); voteToast('Couldn’t save your pick. Check your connection and try again.'); })
    .finally(() => { votePending--; });
}

function voteRevert(set, before) {
  const d = voteLoad();
  d.sets[set] = before;
  voteSave();
  voteRefresh();
}

// "in this outing", "in this collection", or "on this page" (Work page)
function voteWhere() { return voteKind === 'page' || !voteKind ? 'on this page' : 'in this ' + voteKind; }

// 4th pick (2026-12-02): short, same wording on every page type.
function voteLimitMessage() {
  voteToast('You can pick ' + VOTE_MAX + ' favorites per page. ' +
    voteVerb.charAt(0).toUpperCase() + voteVerb.slice(1) + ' a filled heart to swap.');
}

let voteToastTimer;
function voteToast(text) {
  let el = document.getElementById('vote-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'vote-toast';
    el.className = 'vote-toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(voteToastTimer);
  voteToastTimer = setTimeout(() => el.classList.remove('show'), 4500);
}

// Viewer heart: bottom right, stays visible when the caption and arrows fade.
const lbVote = document.createElement('div');
lbVote.className = 'lb-vote';
lbVote.hidden = true;
lbVote.innerHTML = '<button type="button" class="lb-heart" aria-pressed="false" aria-label="Pick this photo">' + HEART_SVG + '</button>';
lightbox.appendChild(lbVote);
const lbHeart = lbVote.querySelector('.lb-heart');
lbVote.addEventListener('click', (e) => e.stopPropagation());
lbHeart.addEventListener('click', () => { const p = currentList[currentIndex]; if (p) voteToggle(p); });

function voteRefresh() {
  const picks = votePicks();
  document.querySelectorAll('.vote-heart').forEach((h) => h.classList.toggle('picked', picks.includes(h.dataset.photo)));
  const photo = currentList[currentIndex];
  const show = !!voteSet && !lightbox.hidden && !!photo;
  lbVote.hidden = !show;
  if (show) {
    const on = picks.includes(voteId(photo));
    lbHeart.classList.toggle('picked', on);
    lbHeart.setAttribute('aria-pressed', on ? 'true' : 'false');
    lbHeart.setAttribute('aria-label', on ? 'Remove from your picks' : 'Pick this photo');
  }
}

// Banner for links from social posts (?vote).
function voteBanner(where, show) {
  let el = document.getElementById('vote-banner');
  if (!show || !voteParam) { if (el) el.hidden = true; return; }
  if (!el) {
    el = document.createElement('div');
    el.id = 'vote-banner';
    el.className = 'vote-banner';
    el.innerHTML = '<span></span><button type="button" aria-label="Close">&times;</button>';
    el.querySelector('button').addEventListener('click', () => { el.hidden = true; el.dataset.closed = '1'; });
  }
  if (el.dataset.closed) return;
  el.querySelector('span').innerHTML = 'Pick your top ' + VOTE_MAX + ' ' + voteWhere() +
    ': open a photo and ' + voteVerb + ' <span class="vb-heart">' + HEART_SVG + '</span>';
  if (el.parentNode !== where.parentNode || el.nextSibling !== where) where.parentNode.insertBefore(el, where);
  el.hidden = false;
}

// Outing pages: the outing is the poll.
function voteInitOuting(photos) {
  const slug = location.pathname.split('/').filter(Boolean)[1] || '';
  if (!/^[A-Za-z0-9_-]{1,90}$/.test(slug)) return;
  voteKind = 'outing';
  document.querySelectorAll('.sec-strip .sfig').forEach((fig) => voteDecorate(fig.querySelector('.tile'), fig.photo));
  document.querySelectorAll('.outing-strip .tile').forEach((t) => voteDecorate(t, t.photo));
  voteDecorate(document.querySelector('.o-cover-img'), photos[0]);
  voteActivate('outing-' + slug, 'outing');
  const first = document.querySelector('.o-cover') || document.querySelector('main > *');
  if (first) voteBanner(first, true);
}
