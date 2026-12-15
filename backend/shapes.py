"""Real geography for lessons: shapes, facilities and photos.

- find_shapes: the real outline or line of a named feature (a park, lake,
  river, railway, pipeline, special zone) from OpenStreetMap via Nominatim,
  with Overpass as a fallback for lines Nominatim does not index; or a road
  route through given points from the public OSRM router.
- find_facilities: mapped facilities of one kind in a country (power stations,
  ports, airports, mines, hospitals...) from Overpass.
- find_images: freely licensed photos from Wikimedia Commons, with credit.

Shapes are kept on the server: the AI gets a short ref and puts that in a
shapes layer; the service attaches the (simplified) geometry. All requests
identify the app with a generic name and stay at low volume.
"""
import asyncio
import math
import re
import time

from backend.catalog import read_data
from backend.reference import USER_AGENT, find_country

NOMINATIM = "https://nominatim.openstreetmap.org/search"
# Public Overpass servers are often busy; try each in turn within one time budget.
OVERPASS = [
    "https://overpass-api.de/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]
OVERPASS_BUDGET = 20  # seconds for one lookup, across servers
try:
    BUNDLED = read_data("facilities.json")  # scripts/build-facilities.py
except FileNotFoundError:
    BUNDLED = {"kinds": {}, "sources": {}}
OSRM = "https://router.project-osrm.org/route/v1/driving/"
COMMONS = "https://commons.wikimedia.org/w/api.php"
MAX_POINTS = 1500  # per shape, after simplification
_nominatim_lock = asyncio.Lock()
_last_nominatim = [0.0]


# ------------------------------------------------------------ geometry helpers
def _perpendicular(p, a, b):
    if a == b:
        return math.hypot(p[0] - a[0], p[1] - a[1])
    (x, y), (x1, y1), (x2, y2) = p, a, b
    return abs((y2 - y1) * x - (x2 - x1) * y + x2 * y1 - y2 * x1) / math.hypot(x2 - x1, y2 - y1)


def _douglas_peucker(points, tolerance):
    """Fewer points along the same line (iterative, so long rivers cannot overflow the stack)."""
    if len(points) < 3:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        start, end = stack.pop()
        best, index = 0.0, None
        for i in range(start + 1, end):
            d = _perpendicular(points[i], points[start], points[end])
            if d > best:
                best, index = d, i
        if index is not None and best > tolerance:
            keep[index] = True
            stack += [(start, index), (index, end)]
    return [p for p, k in zip(points, keep) if k]


def _clean(position):
    return [round(max(-180.0, min(180.0, float(position[0]))), 5), round(max(-85.0, min(85.0, float(position[1]))), 5)]


def _parts(geometry):
    """(kind, list of lines or rings) for counting and simplifying."""
    t, c = geometry["type"], geometry["coordinates"]
    if t == "LineString":
        return [c]
    if t == "MultiLineString":
        return c
    if t == "Polygon":
        return c
    if t == "MultiPolygon":
        return [ring for polygon in c for ring in polygon]
    return []


def simplify(geometry, max_points=MAX_POINTS):
    """A lighter copy of a line or area: small enough to keep on the board, still true to the shape."""
    t = geometry.get("type")
    if t not in ("LineString", "MultiLineString", "Polygon", "MultiPolygon"):
        return None
    tolerance = 0.0
    for _ in range(14):
        def line(points):
            points = [_clean(p) for p in points]
            return _douglas_peucker(points, tolerance) if tolerance else points

        def ring(points):
            out = line(points)
            if out and out[0] != out[-1]:
                out.append(out[0])
            return out if len(out) >= 4 else None

        c = geometry["coordinates"]
        if t == "LineString":
            new = {"type": t, "coordinates": line(c)}
            ok = len(new["coordinates"]) >= 2
        elif t == "MultiLineString":
            lines = [l for l in (line(x) for x in c) if len(l) >= 2]
            # The longest pieces carry the shape; tiny fragments are left out.
            lines.sort(key=len, reverse=True)
            new = {"type": t, "coordinates": lines[:300]}
            ok = bool(lines)
        elif t == "Polygon":
            rings = [r for r in (ring(x) for x in c) if r]
            new = {"type": t, "coordinates": rings[:60]}
            ok = bool(rings) and ring(c[0]) is not None
        else:
            polygons = []
            for polygon in c:
                rings = [r for r in (ring(x) for x in polygon) if r]
                if rings and ring(polygon[0]) is not None:
                    polygons.append(rings[:60])
            polygons.sort(key=lambda p: len(p[0]), reverse=True)
            new = {"type": t, "coordinates": polygons[:120]}
            ok = bool(polygons)
        if ok and sum(len(p) for p in _parts(new)) <= max_points and all(len(p) <= 2000 for p in _parts(new)):
            return new
        tolerance = tolerance * 2 if tolerance else 0.0005
    return None


def _length_km(geometry):
    total = 0.0
    for line in _parts(geometry):
        for a, b in zip(line, line[1:]):
            dx = (b[0] - a[0]) * 111.32 * math.cos(math.radians((a[1] + b[1]) / 2))
            dy = (b[1] - a[1]) * 110.574
            total += math.hypot(dx, dy)
    return round(total)


def _center(geometry):
    points = [p for part in _parts(geometry) for p in part]
    if not points:
        return None
    return [round(sum(p[0] for p in points) / len(points), 4), round(sum(p[1] for p in points) / len(points), 4)]


async def _nominatim(client, params):
    """Nominatim asks for at most one request per second."""
    async with _nominatim_lock:
        wait = 1.05 - (time.monotonic() - _last_nominatim[0])
        if wait > 0:
            await asyncio.sleep(wait)
        response = await client.get(NOMINATIM, params=params, headers={"User-Agent": USER_AGENT}, timeout=20)
        _last_nominatim[0] = time.monotonic()
    response.raise_for_status()
    return response.json()


async def _overpass(client, query):
    """The first server that answers within the budget; a busy server (502, 429, 504) is skipped at once."""
    deadline = time.monotonic() + OVERPASS_BUDGET
    last = None
    for url in OVERPASS:
        left = deadline - time.monotonic()
        if left < 3:
            break
        try:
            response = await client.post(url, data={"data": query}, headers={"User-Agent": USER_AGENT}, timeout=min(left, 28))
            response.raise_for_status()
            return response.json().get("elements", [])
        except Exception as error:  # busy, timed out or not JSON: try the next server
            last = error
    raise last or TimeoutError("Overpass did not answer")


def _country_area(code):
    return f'area["ISO3166-1"="{code}"]["admin_level"="2"]->.c;'


# --------------------------------------------------------------- find_shapes
async def _named_shape(query, country, client):
    params = {"q": query, "format": "jsonv2", "polygon_geojson": 1, "polygon_threshold": 0.001, "limit": 5}
    if country:
        params["countrycodes"] = country["code"].lower()
    for r in await _nominatim(client, params):
        geometry = r.get("geojson") or {}
        if geometry.get("type") in ("LineString", "MultiLineString", "Polygon", "MultiPolygon"):
            # What it is on the map ("waterway/river", "landuse/reservoir"), so it is drawn in the look of its kind.
            feature = f"{r.get('category') or r.get('class') or ''}/{r.get('type') or ''}".strip("/")
            return geometry, r.get("display_name", query), f"https://www.openstreetmap.org/{r['osm_type']}/{r['osm_id']}", feature
    # Lines such as railways are often not indexed by Nominatim: look them up by name,
    # then by shorter forms of it ("Mombasa-Nairobi Standard Gauge Railway" -> "Standard Gauge Railway").
    if not country:
        return None, None, None, None
    words = [w for w in re.split(r"[\s,\-\u2013\u2014/]+", query) if w]
    names = []
    for n in (len(words), 3, 2):
        candidate = " ".join(words[-n:]) if n <= len(words) else ""
        if len(candidate) >= 6 and candidate not in names:
            names.append(candidate)
    for name in names[:2]:
        pattern = re.escape(name).replace('"', "")[:120]
        elements = await _overpass(client, f'[out:json][timeout:25];{_country_area(country["code"])}'
                                           f'(way["name"~"{pattern}",i]["railway"](area.c);way["name:en"~"{pattern}",i]["railway"](area.c);'
                                           f'way["name"~"{pattern}",i]["waterway"](area.c);way["name"~"{pattern}",i]["man_made"="pipeline"](area.c);'
                                           f'way["name"~"{pattern}",i]["power"="line"](area.c);'
                                           f'way["name"~"{pattern}",i]["highway"~"motorway|trunk|primary"](area.c););out geom 600;')
        lines = [[[n["lon"], n["lat"]] for n in e.get("geometry", [])] for e in elements if e.get("type") == "way"]
        lines = [l for l in lines if len(l) >= 2]
        if lines:
            first = elements[0]
            tags = first.get("tags", {})
            key = next((k for k in ("waterway", "railway", "man_made", "power", "highway") if k in tags), "")
            return ({"type": "MultiLineString", "coordinates": lines}, tags.get("name", name),
                    f"https://www.openstreetmap.org/way/{first['id']}", f"{key}/{tags[key]}" if key else "")
    return None, None, None, None


async def _road_route(points, client):
    coords = ";".join(f"{float(p[0]):.5f},{float(p[1]):.5f}" for p in points[:10])
    response = await client.get(OSRM + coords, params={"overview": "full", "geometries": "geojson"},
                                headers={"User-Agent": USER_AGENT}, timeout=20)
    response.raise_for_status()
    body = response.json()
    route = (body.get("routes") or [None])[0]
    if not route:
        return None, None
    return route["geometry"], round(route.get("distance", 0) / 1000)


async def _lookup(q, client):
    """One shape: (what the AI is told, the simplified geometry or None)."""
    query = str((q or {}).get("query", ""))[:200].strip()
    country = find_country((q or {}).get("country")) if (q or {}).get("country") else None
    route = [p for p in (q or {}).get("route") or [] if isinstance(p, list) and len(p) == 2]
    try:
        if len(route) >= 2:
            geometry, km = await _road_route(route, client)
            if not geometry:
                return {"query": query, "error": "No road route found between those points."}, None
            url = "https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=" + ";".join(
                f"{p[1]:.4f},{p[0]:.4f}" for p in route[:10])
            name, source_title = query or "Road route", "OSRM route on OpenStreetMap roads · " + (query or "route")
            feature = "highway/route"
        else:
            geometry, name, url, feature = await _named_shape(query, country, client)
            if not geometry:
                return {"query": query, "error": "Not found as a mapped line or area. Try the local or official name, or draw it as a link (say it is schematic)."}, None
            source_title, km = "OpenStreetMap · " + str(name)[:180], None
    except Exception:
        return {"query": query, "error": "The map service is busy and did not answer for this shape; draw it as a link and say it is schematic."}, None
    geometry = simplify(geometry)
    if not geometry:
        return {"query": query, "error": "The shape could not be simplified for the map."}, None
    line = "Line" in geometry["type"]
    return {
        "query": query, "name": str(name)[:200], "kind": "line" if line else "area", "feature": str(feature or "")[:80],
        **({"lengthKm": km if km is not None else _length_km(geometry)} if line else {}),
        "center": _center(geometry),
        "source": {"title": source_title, "url": url, "date": None},
    }, geometry


async def find_shapes(queries, client, store):
    """Real shapes by name (or a road route through points). Geometry stays in `store`, keyed by ref.
    Lookups run side by side; Nominatim still gets one request a second."""
    looked = await asyncio.gather(*(_lookup(q, client) for q in list(queries or [])[:8]))
    results = []
    for result, geometry in looked:
        if geometry is not None:
            ref = "shape-" + str(len(store) + 1)
            store[ref] = geometry
            result = {**result, "ref": ref}
        results.append(result)
    return {
        "shapes": results,
        "note": "Draw these with set_layer kind \"shapes\": one shape per result with ref = the result's ref, "
                "and list each result's source on the layer. The service attaches the real geometry. Shape ids "
                "can be used like places: callouts, marks, focus, fit, and zones (a corridor along a line).",
        "_citable": [r["source"] for r in results if "source" in r],
    }


# ---------------------------------------------------------- find_facilities
FACILITIES = {
    "power": ['nwr["power"="plant"]'],
    "port": ['nwr["landuse"="port"]', 'nwr["harbour"="yes"]["name"]'],
    "airport": ['nwr["aeroway"="aerodrome"]["iata"]'],
    "mine": ['nwr["industrial"="mine"]', 'nwr["man_made"="mineshaft"]["name"]', 'nwr["landuse"="quarry"]["name"]'],
    "oil-gas": ['nwr["industrial"="oil"]', 'nwr["man_made"="petroleum_well"]["name"]', 'nwr["industrial"="refinery"]'],
    "dam": ['nwr["waterway"="dam"]["name"]'],
    "hospital": ['nwr["amenity"="hospital"]["name"]'],
    "university": ['nwr["amenity"="university"]["name"]'],
    "prison": ['nwr["amenity"="prison"]["name"]'],
    "stadium": ['nwr["leisure"="stadium"]["name"]'],
    "border-crossing": ['node["barrier"="border_control"]'],
    "rail-station": ['node["railway"="station"]["name"]'],
    "courthouse": ['nwr["amenity"="courthouse"]["name"]'],
    "embassy": ['nwr["office"="diplomatic"]["name"]', 'nwr["amenity"="embassy"]["name"]'],
}
_PLANT_CATEGORY = {"coal": "coal", "gas": "gas", "oil": "gas", "diesel": "gas", "hydro": "hydro", "nuclear": "nuclear",
                   "solar": "solar", "wind": "wind", "geothermal": "power", "biomass": "power"}
_CATEGORY = {"power": "power", "port": "port", "airport": "airport", "mine": "mine", "oil-gas": "oil-gas", "dam": "dam",
             "hospital": "health", "university": "university", "prison": "police", "stadium": "stadium",
             "border-crossing": "border", "rail-station": "rail", "courthouse": "court", "embassy": "embassy"}


async def find_facilities(country, kind, limit, client):
    """Mapped facilities of one kind in a country, as points ready for a places layer."""
    c = find_country(country)
    if not c:
        return {"error": "Unknown country. Use an ISO code such as KE."}
    if kind not in FACILITIES:
        return {"error": "Unknown kind. Choose one of: " + ", ".join(FACILITIES)}
    limit = max(1, min(80, int(limit or 40)))
    bundled = (BUNDLED["kinds"].get("power" if kind == "power" else "airport" if kind == "airport" else "", {})).get(c["code"])
    if bundled is not None:
        # Instant, from the bundled open datasets.
        source = BUNDLED["sources"]["power" if kind == "power" else "airport"]
        items = bundled["items"][:limit]
        return {
            "country": c["code"], "kind": kind, "total": bundled["total"], "facilities": items,
            "note": ("The largest power stations by capacity (valueMW), with fuel and first year; category is the fuel's icon. "
                     if kind == "power" else "Airports with scheduled flights, large ones first. ")
                    + "Use longitude, latitude and sourceUrl in a places layer (value = valueMW for bubbles), list the dataset as a source, "
                      "and give the data's date when it matters (the power data is from 2021).",
            "sources": [{"title": source["title"], "url": source["url"], "date": BUNDLED.get("generatedAt")}],
            "_citable": [{"title": source["title"] + " · " + f["name"], "url": f["sourceUrl"], "date": None} for f in items],
        }
    body = "".join(f + "(area.c);" for f in FACILITIES[kind])
    try:
        elements = await _overpass(client, f"[out:json][timeout:25];{_country_area(c['code'])}({body});out center tags 400;")
    except Exception:
        return {"error": "The OpenStreetMap facility search did not respond; use web_search or leave them off the map."}
    found = []
    for e in elements:
        tags = e.get("tags", {})
        lat = e.get("lat", (e.get("center") or {}).get("lat"))
        lon = e.get("lon", (e.get("center") or {}).get("lon"))
        if lat is None or lon is None:
            continue
        name = tags.get("name:en") or tags.get("name")
        if not name and kind not in ("power", "port", "border-crossing"):
            continue
        source = tags.get("plant:source", "").split(";")[0]
        category = _PLANT_CATEGORY.get(source, "power") if kind == "power" else _CATEGORY[kind]
        output = tags.get("plant:output:electricity", "")
        mw = re.match(r"^\s*([\d.]+)\s*(MW|GW)", output, re.I)
        found.append({
            "name": (name or kind.replace("-", " ").title())[:160],
            "longitude": round(float(lon), 5), "latitude": round(float(lat), 5),
            "category": category,
            "detail": "; ".join(x for x in (source and "source: " + source, output and "output: " + output,
                                            tags.get("operator") and "operator: " + tags["operator"]) if x)[:200],
            "valueMW": (float(mw.group(1)) * (1000 if mw.group(2).upper() == "GW" else 1)) if mw else None,
            "notable": bool(tags.get("wikidata")),
            "sourceUrl": f"https://www.openstreetmap.org/{e['type']}/{e['id']}",
        })
    # Well-known facilities (with a Wikidata link) and bigger power stations first.
    found.sort(key=lambda f: (not f["notable"], -(f["valueMW"] or 0)))
    kept = found[:limit]
    return {
        "country": c["code"], "kind": kind, "total": len(found), "facilities": kept,
        "note": "Points as mapped in OpenStreetMap (precision exact for nodes, approximate centres for areas). "
                "Use longitude, latitude and sourceUrl in a places layer (display \"heat\" shows where they cluster), "
                "list the OpenStreetMap source, and say coverage may be incomplete.",
        "sources": [{"title": f"OpenStreetMap · {kind.replace('-', ' ')} in {c['name']}", "url": "https://www.openstreetmap.org/copyright", "date": None}],
        "_citable": [{"title": "OpenStreetMap · " + f["name"], "url": f["sourceUrl"], "date": None} for f in kept],
    }


# --------------------------------------------------------------- find_images
def _plain_text(html):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", str(html or ""))).strip()


async def find_images(query, client):
    """Freely licensed photos from Wikimedia Commons, with author and licence for the credit line."""
    query = str(query or "").strip()[:200]
    if not query:
        return {"error": "Give a search"}
    try:
        response = await client.get(COMMONS, params={
            "action": "query", "generator": "search", "gsrnamespace": 6, "gsrsearch": query + " filetype:bitmap",
            "gsrlimit": 6, "prop": "imageinfo", "iiprop": "url|extmetadata", "iiurlwidth": 480, "format": "json",
        }, headers={"User-Agent": USER_AGENT}, timeout=15)
        response.raise_for_status()
        pages = (response.json().get("query") or {}).get("pages", {})
    except Exception:
        return {"error": "Wikimedia Commons did not respond; continue without a photo."}
    images = []
    for page in sorted(pages.values(), key=lambda p: p.get("index", 0)):
        info = (page.get("imageinfo") or [{}])[0]
        meta = info.get("extmetadata", {})
        thumb, licence = info.get("thumburl", ""), _plain_text((meta.get("LicenseShortName") or {}).get("value"))
        if not thumb.startswith("https://upload.wikimedia.org/") or not licence:
            continue
        author = _plain_text((meta.get("Artist") or {}).get("value"))[:120] or "Unknown author"
        images.append({
            "image": thumb, "page": info.get("descriptionurl", ""),
            "title": page.get("title", "").removeprefix("File:")[:160],
            "description": _plain_text((meta.get("ImageDescription") or {}).get("value"))[:200],
            "credit": f"{author} · {licence} · Wikimedia Commons"[:300],
        })
    return {
        "images": images[:5],
        "note": "For a photo card: a notes item with kind \"photo\", image = one result's image and credit = its credit; "
                "list its page as a source of the layer. Only use a photo that shows what the card says.",
        "_citable": [{"title": "Wikimedia Commons · " + i["title"], "url": i["page"], "date": None} for i in images if i["page"]]
                    + [{"title": "Photo · " + i["title"], "url": i["image"], "date": None} for i in images],
    }
