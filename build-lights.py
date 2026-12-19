#!/usr/bin/env python3
"""Build the Hayward Christmas Lights page: leesagi.com/hayward-christmas-lights/

Run from the website folder:   python3 build-lights.py

Its own script (not update-site.py), because this page is not an outing:
  - photos live in images/hayward-christmas-lights/ (update-site.py doesn't touch that folder,
    so the photos KEEP their GPS: Lee's decision, 2026-12-18, this page is about locations)
  - hayward-christmas-lights/stops.json holds each stop: file, capture time, where it is
    (lat/lon), and the street address when we are sure of it ("place": "address").
    "place": "gps" means the camera's GPS (it lags a few minutes, so it can be off by a few houses).
  - a new photo dropped in the folder is added to stops.json automatically from its GPS.
    To give it an address later, edit its entry: "address": "123 Main St", "lat"/"lon" of the
    house, "place": "address".  To take a stop off the page, delete its photo and its entry.

What it does:
  1. Makes large/ (1600px) and thumbnails/ (800px) copies of new photos (same as the rest of the site).
  2. Orders the stops in the shortest driving-style route (straight-line distance, open path).
     If the route has a clear far end, that end is #1. Photos at one exact point stay together,
     in the order they were taken.
  3. Writes hayward-christmas-lights/index.html: numbered map, numbered photos, a Map link
     (Google Maps directions) under each photo, and the site's full-screen viewer.

Needs Pillow (already used by update-site.py).
"""
import html
import json
import math
import os
import re
import sys
from datetime import date

try:
    from PIL import Image, ImageOps
except ImportError:
    sys.exit("Pillow isn't installed. Run this once:  python3 -m pip install --user Pillow")

ROOT = os.path.dirname(os.path.abspath(__file__))
SLUG = "hayward-christmas-lights"
IMG_DIR = os.path.join(ROOT, "images", SLUG)
DATA = os.path.join(ROOT, SLUG, "stops.json")
PAGE = os.path.join(ROOT, SLUG, "index.html")
SITE = "https://leesagi.com"
CITY = "Hayward, CA"
LEAFLET = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4"
INTRO = [
    "Hayward houses with Christmas lights, numbered in the most efficient driving order. "
    "Start at any number, tap \u201cMap\u201d under the photo, and Google Maps will route you there. "
    "Then go to the next number and keep going for as long as you like.",
    "You can skip any house and tap any stop's map link to go straight to it. "
    "The map at the top shows every stop, so you can find the ones closest to you.",
]


def esc(s):
    return html.escape(str(s), quote=True)


# ---------- photos ----------

def exif_facts(path):
    """(lat, lon, 'YYYY-MM-DDTHH:MM:SS') from a photo, Nones when missing."""
    try:
        with Image.open(path) as im:
            ex = im.getexif()
            g = ex.get_ifd(0x8825)
            t = ex.get_ifd(0x8769).get(36867) or ex.get(306)
    except Exception:
        return None, None, None
    lat = lon = None
    try:
        deg = lambda v: float(v[0]) + float(v[1]) / 60 + float(v[2]) / 3600
        lat = round(deg(g[2]) * (-1 if str(g.get(1, "N")).upper().startswith("S") else 1), 6)
        lon = round(deg(g[4]) * (-1 if str(g.get(3, "E")).upper().startswith("W") else 1), 6)
    except Exception:
        pass
    taken = t.replace(":", "-", 2).replace(" ", "T") if t else None
    return lat, lon, taken


def make_copies(name):
    """large/ 1600px and thumbnails/ 800px, like update-site.py. Skips copies that already exist."""
    src = os.path.join(IMG_DIR, name)
    for sub, px, q in (("large", 1600, 82), ("thumbnails", 800, 80)):
        out = os.path.join(IMG_DIR, sub, name)
        if os.path.exists(out):
            continue
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with Image.open(src) as im:
            exif = im.info.get("exif")
            icc = im.info.get("icc_profile")
            im = ImageOps.exif_transpose(im).convert("RGB")
            im.thumbnail((px, px), Image.LANCZOS)
            kw = {"quality": q, "optimize": True, "progressive": True}
            if icc:
                kw["icc_profile"] = icc
            im.save(out, "JPEG", **kw)
        print(f"  made {sub}/{name}")


def size_of(name):
    with Image.open(os.path.join(IMG_DIR, name)) as im:
        im = ImageOps.exif_transpose(im)
        return im.size


# ---------- route ----------

def miles(a, b):
    r = 3958.8
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def best_path(points):
    """Shortest open path through all points: nearest neighbour from every start, then 2-opt and moves."""
    n = len(points)
    if n < 3:
        return list(range(n)), 0.0
    d = [[miles(points[i], points[j]) for j in range(n)] for i in range(n)]
    length = lambda p: sum(d[p[i]][p[i + 1]] for i in range(len(p) - 1))

    def improve(p):
        better = True
        while better:
            better = False
            for i in range(n - 1):
                for j in range(i + 1, n):
                    q = p[:i] + p[i:j + 1][::-1] + p[j + 1:]
                    if length(q) < length(p) - 1e-9:
                        p, better = q, True
            for i in range(n):
                for j in range(n):
                    if i != j:
                        q = p[:]
                        q.insert(j, q.pop(i))
                        if length(q) < length(p) - 1e-9:
                            p, better = q, True
        return p

    best = None
    for s in range(n):
        p, left = [s], set(range(n)) - {s}
        while left:
            nxt = min(left, key=lambda j: d[p[-1]][j])
            p.append(nxt)
            left.remove(nxt)
        p = improve(p)
        if best is None or length(p) < length(best):
            best = p
    # Start at the end that's farther from the middle (the "far edge"), so #1 is an edge of the tour.
    mid = (sum(x for x, _ in points) / n, sum(y for _, y in points) / n)
    if miles(points[best[-1]], mid) > miles(points[best[0]], mid):
        best.reverse()
    return best, length(best)


# ---------- page ----------

def site_parts():
    with open(os.path.join(ROOT, "index.html"), encoding="utf-8") as f:
        idx = f.read()
    m = re.search(r'<header class="site-header">.*?</header>', idx, flags=re.S)
    header = m.group(0) if m else ""
    header = re.sub(r'href="#"', 'href="/"', header)
    header = re.sub(r'href="#', 'href="/#', header)
    lb = re.search(r'<div id="lightbox".*?\n  </div>\n', idx, flags=re.S)
    css_v = (re.search(r'style\.css\?v=(\d+)', idx) or [None, "1"])[1]
    js_v = (re.search(r'script\.js\?v=(\d+)', idx) or [None, "1"])[1]
    return header, (lb.group(0) if lb else ""), css_v, js_v


def lights_svg():
    """A drooping string of colored bulbs across the top of the title band."""
    colors = ["#e53935", "#43a047", "#fbc02d", "#1e88e5", "#ff7043"]
    swags, w, out = 6, 1200, []
    path = "M0,10 " + " ".join(f"Q{(i + .5) * w / swags:.0f},44 {(i + 1) * w / swags:.0f},10" for i in range(swags))
    out.append(f'<path d="{path}" fill="none" stroke="#0a1f15" stroke-width="2.5"/>')
    k = 0
    for i in range(swags):
        for t in (0.2, 0.4, 0.6, 0.8):
            x0, x1, cx = i * w / swags, (i + 1) * w / swags, (i + .5) * w / swags
            x = (1 - t) ** 2 * x0 + 2 * (1 - t) * t * cx + t * t * x1
            y = (1 - t) ** 2 * 10 + 2 * (1 - t) * t * 44 + t * t * 10
            c = colors[k % len(colors)]
            k += 1
            out.append(f'<g transform="translate({x:.1f},{y:.1f}) rotate({(t - .5) * -50:.0f})">'
                       f'<circle r="11" cy="11" fill="{c}" opacity=".28"/><rect x="-3" y="-2" width="6" height="5" rx="1" fill="#2d3b31"/>'
                       f'<ellipse cy="10" rx="5" ry="8" fill="{c}"/></g>')
    return (f'          <svg class="hl-lights" viewBox="0 0 {w} 56" preserveAspectRatio="none" aria-hidden="true">'
            + "".join(out) + "</svg>")


def maps_link(s):
    where = f'{s["address"]}, {CITY}' if s.get("place") == "address" and s.get("address") else f'{s["lat"]},{s["lon"]}'
    return "https://www.google.com/maps/dir/?api=1&destination=" + where.replace(" ", "+").replace(",", "%2C")


def main():
    if not os.path.isdir(IMG_DIR):
        sys.exit(f"No photos folder: images/{SLUG}/")
    data = {"title": "", "stops": []}
    if os.path.exists(DATA):
        with open(DATA, encoding="utf-8") as f:
            data = json.load(f)
    files = sorted(f for f in os.listdir(IMG_DIR) if f.lower().endswith((".jpg", ".jpeg")))
    known = {s["file"] for s in data["stops"]}
    for gone in sorted(known - set(files)):
        print(f"  removed from the page (photo not in the folder): {gone}")
    data["stops"] = [s for s in data["stops"] if s["file"] in files]
    for name in files:
        if name in known:
            continue
        lat, lon, taken = exif_facts(os.path.join(IMG_DIR, name))
        if lat is None:
            print(f"  WARNING: {name} has no GPS, so it's not on the page. Add its lat/lon to stops.json.")
            data["stops"].append({"file": name, "taken": taken, "place": "none"})
            continue
        data["stops"].append({"file": name, "taken": taken, "lat": lat, "lon": lon, "place": "gps"})
        print(f"  new stop from GPS: {name}")
    with open(DATA, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1, ensure_ascii=False)
        f.write("\n")

    stops = [s for s in data["stops"] if isinstance(s.get("lat"), (int, float))]
    for s in stops:
        make_copies(s["file"])
        s["w"], s["h"] = size_of(s["file"])

    # One map point per exact location; photos at one point stay together, in the order taken.
    points, groups = [], {}
    for s in stops:
        k = (round(s["lat"], 6), round(s["lon"], 6))
        if k not in groups:
            groups[k] = []
            points.append(k)
        groups[k].append(s)
    order, total = best_path(points)
    tour = [s for i in order for s in sorted(groups[points[i]], key=lambda s: s.get("taken") or "")]
    print(f"  route: {len(tour)} stops, {len(points)} map points, {total:.1f} miles in straight lines")

    header, lightbox, css_v, js_v = site_parts()
    title = data.get("title") or "Hayward Christmas Lights: A Self-Guided Tour"
    desc = (f"A self-guided tour of {len(tour)} houses with Christmas lights in Hayward, CA, numbered in driving order, "
            "with a map and Google Maps directions to every stop.")
    photos, tiles, pins = [], [], []
    for n, s in enumerate(tour, 1):
        key = f"{SLUG}/{s['file']}"
        cap = f"Stop {n}"  # Lee 12/18: no addresses on the page (only some have one); the Map link is enough
        link = maps_link(s)
        photos.append({"key": key, "caption": cap, "w": s["w"], "h": s["h"], "mapUrl": link})
        pins.append([n, s["lat"], s["lon"]])
        w = round(300 * s["w"] / s["h"])
        large = f"/images/{SLUG}/large/{s['file']}"
        tiles.append(
            f'            <figure class="sfig" style="width:{w}px">'
            f'<a class="tile" href="{esc(large)}"><img src="{esc(large)}" alt="{esc(cap)}" loading="lazy">'
            f'<span class="hl-num" aria-hidden="true">{n}</span></a>'
            f'<figcaption>'
            f'<a class="hl-map" href="{esc(link)}" target="_blank" rel="noopener">Map \u2197</a></figcaption></figure>')

    intro = "\n".join(f"          <p>{esc(p)}</p>" for p in INTRO)
    snow = "".join(f'<i style="left:{(i * 37) % 100}%;animation-duration:{7 + (i * 3) % 6}s;animation-delay:-{(i * 1.7) % 9:.1f}s;opacity:{0.4 + (i % 4) * 0.15:.2f}"></i>' for i in range(26))
    og = f"/images/{SLUG}/large/{tour[0]['file']}" if tour else "/logo.png"
    out = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>{esc(title)}</title>
  <meta name="description" content="{esc(desc)}">
  <link rel="canonical" href="{SITE}/{SLUG}/">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="Lee Sagi Photography">
  <meta property="og:title" content="{esc(title)}">
  <meta property="og:description" content="{esc(desc)}">
  <meta property="og:url" content="{SITE}/{SLUG}/">
  <meta property="og:image" content="{SITE}{esc(og)}">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,500;0,8..60,600;1,8..60,400&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/style.css?v={css_v}">
  <link rel="stylesheet" href="{LEAFLET}/leaflet.min.css">
  <script src="https://cdn.jsdelivr.net/npm/exifr/dist/full.umd.js"></script>
  <link rel="icon" type="image/png" href="/favicon/favicon-96x96.png" sizes="96x96" />
  <link rel="icon" type="image/svg+xml" href="/favicon/favicon.svg" />
  <link rel="shortcut icon" href="/favicon/favicon.ico" />
  <link rel="apple-touch-icon" sizes="180x180" href="/favicon/apple-touch-icon.png" />
  <style>
    /* Hayward Christmas Lights page only (build-lights.py). Festive and light (Lee, 12/18): cream page,
       pine-green title band with a string of lights, red numbers, a normal (not darkened) street map. */
    :root {{ color-scheme: light; --bg: #fbf6ec; --fg: #1f2a22; --muted: rgba(31, 42, 34, 0.68); --line: rgba(31, 42, 34, 0.16);
            --pine: #123d2a; --berry: #b3121f; --gold: #e2b24a; --tile-bg: #e9e1d0; }}
    /* Header strip stays black like the rest of the site (Lee, 12/18), full width, cream page below it */
    .site-header {{ position: relative; isolation: isolate; color: #fff; padding-block: 14px 22px; margin-bottom: 24px; }}
    .site-header::before {{ content: ""; position: absolute; z-index: -1; top: 0; bottom: 0; left: -100vmax; right: -100vmax; background: #000; }}
    html, body {{ overflow-x: clip; }}
    .hl-band {{ position: relative; overflow: hidden; background: var(--pine); color: #fbf6ec; border-radius: 14px;
               padding: 64px clamp(20px, 5vw, 56px) 40px; margin: 0 0 30px; }}
    .hl-lights {{ position: absolute; left: 0; right: 0; top: 0; width: 100%; height: 56px; display: block; }}
    .hl-band h1 {{ font-weight: 500; font-size: clamp(32px, 4.6vw, 58px); line-height: 1.05; margin: 0 0 16px; text-wrap: balance; color: #fff; }}
    .hl-band h1 span {{ color: var(--gold); font-style: italic; font-weight: 400; }}
    .hl-band p {{ margin: 0; max-width: 40em; font-size: 18px; color: rgba(251, 246, 236, 0.86); }}
    .hl-snow {{ position: absolute; inset: 0; pointer-events: none; }}
    .hl-snow i {{ position: absolute; top: -10px; width: 5px; height: 5px; border-radius: 50%; background: rgba(255,255,255,0.75); animation: hl-fall linear infinite; }}
    @keyframes hl-fall {{ to {{ transform: translate(14px, 420px); opacity: 0; }} }}
    @media (prefers-reduced-motion: reduce) {{ .hl-snow {{ display: none; }} }}
    .hl-page .o-intro {{ max-width: none; }}
    .hl-page .o-intro p {{ color: var(--fg); }}
    .hl-map-fig {{ width: 100%; max-width: none; margin: 18px 0 40px; }}
    .hl-map-fig .map {{ aspect-ratio: 4 / 3; background: #e9e1d0; border-radius: 10px; overflow: hidden; border: 1px solid var(--line); }}
    @media (min-width: 900px) {{ .hl-map-fig .map {{ aspect-ratio: 16 / 9; }} }}
    .hl-map-fig .leaflet-tile-pane {{ filter: none; }}
    .hl-map-fig .leaflet-popup-content-wrapper, .hl-map-fig .leaflet-popup-tip {{ background: #fff; color: var(--fg); }}
    .hl-pin {{ background: var(--berry); color: #fff; border: 2px solid #fff; border-radius: 50%; box-shadow: 0 1px 3px rgba(0,0,0,.35);
              font: 700 12px/20px var(--sans, system-ui, sans-serif); text-align: center; width: 24px !important; height: 24px !important; box-sizing: border-box; }}
    .sfig .tile {{ position: relative; border-radius: 8px; overflow: hidden; }}
    .hl-num {{ position: absolute; left: 10px; top: 10px; min-width: 36px; height: 36px; padding: 0 8px; box-sizing: border-box; border-radius: 18px;
              background: var(--berry); color: #fff; border: 2px solid #fff; font: 700 17px/32px var(--sans, system-ui, sans-serif); text-align: center; pointer-events: none; }}
    .sfig figcaption {{ display: flex; gap: 10px; align-items: center; justify-content: flex-end; font-family: var(--sans); font-size: 14px; color: var(--muted); }}
    .hl-map {{ flex: none; color: var(--pine); font-family: var(--sans); font-weight: 600; text-decoration: none; padding: 7px 14px;
              border: 1.5px solid var(--pine); border-radius: 999px; }}
    .hl-map:hover, .hl-map:focus-visible {{ background: var(--pine); color: #fff; }}
    .leaflet-popup-content a.hl-map {{ display: inline-block; margin-top: 6px; padding: 4px 12px; }}
    .hl-page .map-pop span {{ font-family: var(--sans); }}
  </style>
</head>
<body>
  <div class="wrap">
    {header}

    <main>
      <article class="o-page hl-page">
        <header class="hl-band">
{lights_svg()}
          <div class="hl-snow" aria-hidden="true">{snow}</div>
          <h1>{esc(title.split(":")[0])}{(":<br><span>" + esc(title.split(":", 1)[1].strip()) + "</span>") if ":" in title else ""}</h1>
          <p>{len(tour)} houses, one map, directions to every stop.</p>
        </header>
        <div class="o-intro outing-text">
{intro}
        </div>
        <figure class="outing-map hl-map-fig">
          <div id="lights-map" class="map" role="region" aria-label="Map of every stop, numbered in route order"></div>
          <figcaption>{len(tour)} stops. Tap a number to see the house.</figcaption>
        </figure>
        <section class="o-sec">
          <div class="o-body">
            <div class="sec-strip" data-start="0" aria-label="Photographs">
{chr(10).join(tiles)}
            </div>
          </div>
        </section>
      </article>
    </main>

    <footer class="site-footer"><span>Lee Sagi</span><span>&copy; <span id="year">{date.today().year}</span></span></footer>
  </div>

  {lightbox}
  <script type="application/json" id="outing-data">{json.dumps({"photos": photos}, ensure_ascii=False)}</script>
  <script src="{LEAFLET}/leaflet.min.js"></script>
  <script src="/script.js?v={js_v}"></script>
  <script>
  (function () {{
    var el = document.getElementById('lights-map');
    var pins = {json.dumps(pins)};
    var data = JSON.parse(document.getElementById('outing-data').textContent).photos;
    if (!window.L || !el) {{ if (el) el.closest('figure').hidden = true; return; }}
    var list = data.map(function (p) {{
      return {{ key: p.key, file: '/images/' + p.key, large: '/images/' + p.key.replace(/\\/([^/]+)$/, '/large/$1'),
               thumb: '/images/' + p.key.replace(/\\/([^/]+)$/, '/thumbnails/$1'), caption: p.caption, ratio: p.w / p.h, mapUrl: p.mapUrl }};
    }});
    var map = L.map(el, {{ scrollWheelZoom: false, dragging: true }});  // drag on phones too: people pan around to find stops near them
    L.tileLayer('https://tile.openstreetmap.org/{{z}}/{{x}}/{{y}}.png', {{
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
    }}).addTo(map);
    // Photos taken at one exact GPS point share a pin location: fan their numbers out in a small ring so every number shows.
    var same = {{}};
    pins.forEach(function (pin) {{ var k = pin[1] + ',' + pin[2]; same[k] = (same[k] || 0) + 1; }});
    var seen = {{}};
    pins.forEach(function (pin, i) {{
      var p = list[i];
      var k = pin[1] + ',' + pin[2], cnt = same[k], j = seen[k] = (seen[k] || 0) + 1, dx = 0, dy = 0;
      if (cnt > 1) {{ var r = 9 + 4 * cnt, a = 2 * Math.PI * (j - 1) / cnt - Math.PI / 2; dx = Math.round(r * Math.cos(a)); dy = Math.round(r * Math.sin(a)); }}
      var icon = L.divIcon({{ className: 'hl-pin', html: String(pin[0]), iconSize: [24, 24], iconAnchor: [12 - dx, 12 - dy] }});
      var m = L.marker([pin[1], pin[2]], {{ icon: icon, title: p.caption, zIndexOffset: 1000 - i }}).addTo(map);
      var box = document.createElement('div');
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'map-pop';
      var img = document.createElement('img'); img.src = p.thumb; img.alt = p.caption;
      var t = document.createElement('span'); t.textContent = p.caption;
      b.appendChild(img); b.appendChild(t);
      b.addEventListener('click', function () {{ map.closePopup(); openLightbox(list, i); }});
      var a = document.createElement('a'); a.href = p.mapUrl; a.target = '_blank'; a.rel = 'noopener';
      a.className = 'hl-map'; a.textContent = 'Map \\u2197';
      box.appendChild(b); box.appendChild(a);
      m.bindPopup(box, {{ closeButton: false, maxWidth: 220, minWidth: 180 }});
    }});
    map.fitBounds(pins.map(function (p) {{ return [p[1], p[2]]; }}), {{ padding: [24, 24] }});
  }})();
  </script>
  <script>
    window.goatcounter = {{ no_onload: true }};
    window.addEventListener('load', function () {{
      if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({{ path: location.pathname }});
    }});
  </script>
  <script data-goatcounter="https://leesagi.goatcounter.com/count" async src="//gc.zgo.at/count.js"></script>
</body>
</html>
"""
    os.makedirs(os.path.dirname(PAGE), exist_ok=True)
    with open(PAGE, "w", encoding="utf-8") as f:
        f.write(out)
    print(f"Done: {SLUG}/index.html ({len(tour)} stops)")


if __name__ == "__main__":
    main()
