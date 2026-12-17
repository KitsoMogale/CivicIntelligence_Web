"""In-app reference tools the AI teacher can call.

These answer from the checked data that ships with the app, so maps can shade
real first-level areas and charts can use published World Bank series without
the model guessing codes or numbers.
"""
import asyncio
import json
import time

from backend.catalog import COUNTRIES, COUNTRY_PROFILES, INDICATORS, REGIONS, SEED, read_data

_COUNTRY = {c["code"]: c for c in COUNTRIES}
_PROFILE = {p["code"]: p for p in COUNTRY_PROFILES}
_SOURCES = {s["id"]: s for s in SEED["sources"]}
_INDICATORS = {i["code"]: i for i in INDICATORS["indicators"]}
AREA_IDS = {r["entityId"] for r in REGIONS}
COUNTRY_CODES = set(_COUNTRY)
INDICATOR_CODES = sorted(_INDICATORS)
# Short names must be explicit: "United States" also partially matches the
# United States Virgin Islands in the catalogue.
_COUNTRY_ALIASES = {"united states": "US"}


def _source(source_id):
    s = _SOURCES.get(source_id)
    if not s or not s.get("url"):
        return None
    return {"title": s["title"][:240], "url": s["url"], "date": s.get("retrievedAt")}


def find_country(query):
    """Accepts an ISO alpha-2/alpha-3 code or an English name."""
    q = " ".join(str(query or "").split())
    code = q.replace(".", "").upper()
    if code in _COUNTRY:
        return _COUNTRY[code]
    lowered = q.casefold()
    if lowered in _COUNTRY_ALIASES:
        return _COUNTRY.get(_COUNTRY_ALIASES[lowered])
    for c in COUNTRIES:
        if (code and code == c.get("iso3", "").upper()) or lowered == c["name"].casefold():
            return c
    matches = [c for c in COUNTRIES if lowered and lowered in c["name"].lower()]
    return matches[0] if len(matches) == 1 else None


def country_reference(query):
    country = find_country(query)
    if not country:
        return {"error": "Unknown country. Use an ISO code such as KE, or the English name."}
    code = country["code"]
    profile = _PROFILE.get(code, {})
    boundary = profile.get("boundary") or {}
    areas = sorted(
        ({"id": READABLE.get(r["entityId"], r["entityId"]), "name": r["name"]} for r in REGIONS if r["country"] == code),
        key=lambda a: a["name"],
    )
    sources = [s for s in (_source(boundary.get("sourceId")),) if s]
    return {
        "code": code,
        "name": country["name"],
        "continent": country.get("continent"),
        "status": country.get("status"),
        "mapCenter": [round(v, 4) for v in country["center"]],
        "mapZoom": round(country["zoom"], 2),
        "areaUse": "Shade the whole country with area id '" + code + "'; shade first-level divisions with the ids below.",
        "divisionLabel": boundary.get("divisionLabel"),
        "boundaryYear": boundary.get("year"),
        "boundaryNote": boundary.get("note") or "Reference geometry for teaching; not a legal boundary claim.",
        "areas": areas,
        # Ready-made comparison set for country heatmaps (get_world_bank_data).
        "neighbours": [{"code": c, "name": _COUNTRY[c]["name"]} for c in sorted(NEIGHBOURS.get(code, [])) if c in _COUNTRY],
        "sources": sources,
        "indicators": [
            {"code": i, "name": _INDICATORS[i]["name"]}
            for i in profile.get("comparisonIndicators", [])
            if i in _INDICATORS
        ],
    }


def indicator_series(indicator, countries, start=None, end=None):
    meta = _INDICATORS.get(indicator)
    if not meta:
        return {"error": "Unknown indicator. Available: " + ", ".join(sorted(_INDICATORS))}
    codes = []
    for query in list(countries or [])[:12]:
        c = find_country(query)
        if c and c["code"] not in codes:
            codes.append(c["code"])
    if not codes:
        return {"error": "No known countries. Use ISO codes such as KE or NA."}
    series = {}
    for code in codes:
        points = sorted(
            (o for o in meta["observations"] if o["country"] == code
             and (start is None or o["year"] >= start) and (end is None or o["year"] <= end)),
            key=lambda o: o["year"],
        )
        series[code] = {"name": _COUNTRY[code]["name"], "points": [{"year": o["year"], "value": o["value"]} for o in points]}
    return {
        "indicator": indicator,
        "name": meta["name"],
        "unit": meta.get("unit"),
        "definition": meta.get("description"),
        "period": INDICATORS.get("period"),
        "series": series,
        "note": "Values are published figures. null means not published; keep it null, never estimate.",
        "sources": [
            {
                "title": "World Bank · " + meta["name"],
                "url": "https://data.worldbank.org/indicator/" + indicator,
                "date": INDICATORS.get("retrievedAt"),
            },
            *[s for s in (_source(i) for i in meta.get("sourceIds", [])) if s],
        ],
    }


def _plain(name):
    import unicodedata
    text = unicodedata.normalize("NFKD", str(name)).encode("ascii", "ignore").decode().casefold()
    return "".join(ch for ch in text if ch.isalnum())


_BY_NAME = {}
for _r in REGIONS:
    _BY_NAME.setdefault((_r["country"], _plain(_r["name"])), []).append(_r["entityId"])


def resolve_area(area_id, label):
    """Area ids are opaque, so a model can mistype one; recover it from the area's name in the same country."""
    area_id = canonical_ref(area_id)
    if area_id in AREA_IDS or area_id in COUNTRY_CODES:
        return area_id
    country = find_country(label)
    if country and _plain(country["name"]) == _plain(label):
        return country["code"]
    match = _BY_NAME.get((area_id[:2].upper(), _plain(label)), [])
    return match[0] if len(match) == 1 else None


# ---------------------------------------------------------------- Live data
# World Development Indicators the teacher can map or chart for any country.
WORLD_BANK = {
    "SP.POP.TOTL": ("Population, total", "people"),
    "EN.POP.DNST": ("Population density", "people per km²"),
    "SP.URB.TOTL.IN.ZS": ("Urban population", "% of total population"),
    "SP.DYN.LE00.IN": ("Life expectancy at birth", "years"),
    "NY.GDP.MKTP.CD": ("GDP", "current US$"),
    "NY.GDP.PCAP.CD": ("GDP per person", "current US$"),
    "NY.GDP.MKTP.KD.ZG": ("GDP growth", "annual %"),
    "FP.CPI.TOTL.ZG": ("Inflation, consumer prices", "annual %"),
    "SL.UEM.TOTL.ZS": ("Unemployment (ILO estimate)", "% of labour force"),
    "SI.POV.GINI": ("Gini index (income inequality)", "0-100"),
    "NV.AGR.TOTL.ZS": ("Agriculture, forestry and fishing", "% of GDP"),
    "NV.IND.TOTL.ZS": ("Industry including construction", "% of GDP"),
    "NV.SRV.TOTL.ZS": ("Services", "% of GDP"),
    "NE.EXP.GNFS.ZS": ("Exports of goods and services", "% of GDP"),
    "NE.IMP.GNFS.ZS": ("Imports of goods and services", "% of GDP"),
    "NY.GDP.TOTL.RT.ZS": ("Natural resource rents", "% of GDP"),
    "NY.GDP.MINR.RT.ZS": ("Mineral rents", "% of GDP"),
    "BX.KLT.DINV.WD.GD.ZS": ("Foreign direct investment, net inflows", "% of GDP"),
    "GC.DOD.TOTL.GD.ZS": ("Central government debt", "% of GDP"),
    "EG.ELC.ACCS.ZS": ("Access to electricity", "% of population"),
    "IT.NET.USER.ZS": ("Internet users", "% of population"),
    "SH.H2O.BASW.ZS": ("Basic drinking water services", "% of population"),
    "SE.ADT.LITR.ZS": ("Adult literacy rate", "% of people 15+"),
    "SE.PRM.ENRR": ("Primary school enrolment", "% gross"),
    "SH.XPD.CHEX.GD.ZS": ("Health spending", "% of GDP"),
    "AG.LND.FRST.ZS": ("Forest area", "% of land area"),
    "AG.LND.AGRI.ZS": ("Agricultural land", "% of land area"),
    "MS.MIL.XPND.GD.ZS": ("Military spending", "% of GDP"),
}
_ISO3 = {c.get("iso3") or c.get("providerId"): c["code"] for c in COUNTRIES if c.get("iso3") or c.get("providerId")}
_cache = {}


async def world_bank(indicator, countries, client, start=2010, end=2025):
    """Published World Bank values. countries: ISO codes/names (up to 60) or ["ALL"]."""
    if indicator not in WORLD_BANK:
        return {"error": "Unknown indicator. Choose one of: " + ", ".join(WORLD_BANK)}
    name, unit = WORLD_BANK[indicator]
    everyone = [str(c).upper() for c in countries or []] == ["ALL"]
    codes = []
    if not everyone:
        for query in list(countries or [])[:60]:
            c = find_country(query)
            if c and c["code"] not in codes:
                codes.append(c["code"])
        if not codes:
            return {"error": "No known countries. Use ISO codes such as KE, or ['ALL']."}
    iso3 = "all" if everyone else ";".join(_COUNTRY[c].get("iso3") or _COUNTRY[c]["providerId"] for c in codes)
    url = f"https://api.worldbank.org/v2/country/{iso3}/indicator/{indicator}"
    key = (url, start, end)
    if key not in _cache:
        try:
            # The API is sometimes slow on uncached queries; never let it stall a lesson.
            response = await client.get(url, params={"format": "json", "date": f"{start}:{end}", "per_page": 20000}, timeout=12)
            response.raise_for_status()
            body = response.json()
            if not isinstance(body, list) or len(body) < 2 or not isinstance(body[1], list):
                raise ValueError("no data")
            _cache[key] = body[1]
        except Exception:
            if indicator in _INDICATORS and not everyone:
                bundled = indicator_series(indicator, codes)
                bundled["note"] = "Live World Bank data was unavailable; these are the app's bundled published figures. " + bundled.get("note", "")
                return bundled
            return {"error": "World Bank data is not responding right now. Use web search for these figures, or leave the map without values."}
    rows = _cache[key]
    series = {}
    for row in rows:
        code = _ISO3.get(row.get("countryiso3code"))
        if not code or (codes and code not in codes):
            continue
        series.setdefault(code, []).append({"year": int(row["date"]), "value": row["value"]})
    result = {}
    for code, points in series.items():
        points.sort(key=lambda p: p["year"])
        latest = next((p for p in reversed(points) if p["value"] is not None), None)
        entry = {"name": _COUNTRY[code]["name"], "latest": latest}
        if not everyone and len(codes) <= 12:
            entry["series"] = points
        result[code] = entry
    return {
        "indicator": indicator,
        "name": name,
        "unit": unit,
        "values": result,
        "note": "Published figures; latest is the most recent year with a value. null means not published: keep it null, never estimate. Years can differ between countries; say so.",
        "sources": [{"title": "World Bank · " + name, "url": "https://data.worldbank.org/indicator/" + indicator, "date": None}],
    }


_place_lock = asyncio.Lock()
_place_cache = {}
_last_place = [0.0]
# Nominatim's usage policy asks for an identifying User-Agent and at most one request per second.
USER_AGENT = "CivicIntelligence-learning-app/0.2 (educational map; low volume)"
# A found building, works, port, station or stretch of road comes with its mapped shape, so the map can go to the
# thing itself. A city, district or boundary stands for something larger and stays a point; so does anything wider
# than this many degrees (a region, not a site).
SITE_SPAN = 0.5
BROAD_TYPES = {"city", "town", "village", "hamlet", "suburb", "quarter", "neighbourhood", "city_district", "district", "county",
               "state", "province", "region", "municipality", "country", "continent"}
_footprint_cache = {}


# Bundled national figures and biggest cities (scripts/build-country-facts.py).
try:
    FACTS = read_data("country-facts.json")
except FileNotFoundError:
    FACTS = {"countries": {}, "indicators": {}, "sources": {}}
_CITIES = {}
for _code, _facts in FACTS["countries"].items():
    for _city in _facts.get("cities", []):
        _CITIES.setdefault(_plain(_city["name"]), []).append((_code, _city))


def city_source(city):
    return {"title": "GeoNames · " + city["name"], "url": f"https://www.geonames.org/{city['id']}", "date": None}


def country_facts(query):
    """Latest national figures (World Bank) and the biggest cities (GeoNames) of one country, from bundled data."""
    country = find_country(query)
    if not country or country["code"] not in FACTS["countries"]:
        return {"error": "No bundled facts for this country."}
    facts = FACTS["countries"][country["code"]]
    figures = [{"indicator": code, "name": FACTS["indicators"][code]["name"], "unit": FACTS["indicators"][code]["unit"],
                "value": value, "year": year} for code, (value, year) in facts.get("figures", {}).items() if code in FACTS["indicators"]]
    cities = [{"name": c["name"], "longitude": c["longitude"], "latitude": c["latitude"], "population": c["population"],
               **({"capital": True} if c.get("capital") else {}), "sourceUrl": city_source(c)["url"]} for c in facts.get("cities", [])]
    world_bank_source = FACTS["sources"].get("worldBank")
    geonames = FACTS["sources"].get("geonames")
    return {
        "country": country["code"],
        "figures": figures,
        "biggestCities": cities,
        "note": "figures: the latest published World Bank value of each indicator, with its year (cite https://data.worldbank.org/indicator/<indicator>). "
                "biggestCities: city centres with approximate populations from GeoNames, biggest first; a population may count a wider "
                "municipality, so call them approximate. Use a city's longitude, latitude and sourceUrl directly for places (precision approximate); "
                "call find_places only for places not listed here.",
        "sources": [{"title": s["title"], "url": s["url"], "date": FACTS.get("generatedAt")} for s in (world_bank_source, geonames) if s],
        # Not shown to the model: links its places and figures may cite.
        "_citable": [*({"title": "World Bank · " + f["name"], "url": "https://data.worldbank.org/indicator/" + f["indicator"], "date": None} for f in figures),
                     *(city_source(c) for c in facts.get("cities", []))],
    }


def bundled_place(query, country):
    """A city from the bundled list: instant, no request to OpenStreetMap."""
    name, _, rest = str(query).partition(",")
    if not country and rest.strip():
        country = find_country(rest.strip())
    matches = [(code, city) for code, city in _CITIES.get(_plain(name), []) if not country or code == country["code"]]
    if len(matches) != 1:
        return None
    code, city = matches[0]
    return {"results": [{
        "name": f"{city['name']}, {_COUNTRY[code]['name']} (city centre, about {city['population']:,} people)",
        "longitude": city["longitude"], "latitude": city["latitude"], "kind": "place/city",
        "precision": "approximate", "source": city_source(city),
    }], "note": "Use sourceUrl = source.url and add the source to the layer."}


async def find_place(query, country, client):
    """Coordinates for a named place from OpenStreetMap, with a link to check it."""
    query = str(query or "").strip()[:200]
    c = find_country(country) if country else None
    key = (query.casefold(), c["code"] if c else "")
    if not query:
        return {"error": "Give a place name"}
    local = bundled_place(query, c)
    if local:
        return local
    if key not in _place_cache:
        async with _place_lock:
            wait = 1.05 - (time.monotonic() - _last_place[0])
            if wait > 0:
                await asyncio.sleep(wait)
            params = {"q": query, "format": "jsonv2", "limit": 3}
            if c:
                params["countrycodes"] = c["code"].lower()
            response = await client.get("https://nominatim.openstreetmap.org/search", params=params, headers={"User-Agent": USER_AGENT}, timeout=15)
            _last_place[0] = time.monotonic()
            response.raise_for_status()
            _place_cache[key] = response.json()
    results = []
    for r in _place_cache[key][:3]:
        url = f"https://www.openstreetmap.org/{r['osm_type']}/{r['osm_id']}"
        results.append({
            "name": r.get("display_name", query)[:200],
            "longitude": round(float(r["lon"]), 5),
            "latitude": round(float(r["lat"]), 5),
            "kind": f"{r.get('category', r.get('class', ''))}/{r.get('type', '')}",
            # A mapped point is a published location; a town or area centre is approximate.
            "precision": "exact" if r.get("osm_type") == "node" and r.get("addresstype") not in ("city", "town", "village", "state", "county", "country") else "approximate",
            "source": {"title": "OpenStreetMap · " + r.get("display_name", query)[:200], "url": url, "date": None},
        })
        if _site_like(r):
            results[-1]["_osm"] = r["osm_type"][0].upper() + str(r["osm_id"])
    if not results:
        return {"results": [], "note": "Not found. Try another spelling, or leave this place off the map."}
    return {"results": results, "note": "Use sourceUrl = source.url and add the source to the layer."}


def _site_like(r):
    """A search result whose mapped shape is the thing itself: a building, works, port, airport, park or stretch of road,
    not a city, district or boundary, and not wider than a site."""
    if r.get("osm_type") not in ("way", "relation") or not r.get("osm_id"):
        return False
    if (r.get("category") or r.get("class")) in ("boundary", "place") or r.get("addresstype") in BROAD_TYPES:
        return False
    try:
        south, north, west, east = (float(x) for x in r.get("boundingbox") or [])
    except (TypeError, ValueError):
        return False
    return max(north - south, east - west) <= SITE_SPAN


def site_ref(url):
    """The shape store's key for the mapped shape of a found place, from its OpenStreetMap link."""
    parts = str(url or "").rstrip("/").split("/")
    return f"site-{parts[-2]}-{parts[-1]}"[:120] if len(parts) >= 2 else ""


def _span_km(geometry):
    points = []

    def walk(c):
        if c and isinstance(c[0], (int, float)):
            points.append(c)
        else:
            for x in c or []:
                walk(x)
    walk(geometry.get("coordinates"))
    if not points:
        return 0.0
    import math
    lat = sum(p[1] for p in points) / len(points)
    wide = (max(p[0] for p in points) - min(p[0] for p in points)) * 111.32 * math.cos(math.radians(lat))
    high = (max(p[1] for p in points) - min(p[1] for p in points)) * 110.57
    return max(wide, high)


async def _footprints(keys, client):
    """The mapped shapes of site-like results by OpenStreetMap key ("W123"), in one request to Nominatim's lookup."""
    from backend.shapes import simplify
    missing = [k for k in dict.fromkeys(keys) if k not in _footprint_cache][:50]
    if missing:
        async with _place_lock:
            wait = 1.05 - (time.monotonic() - _last_place[0])
            if wait > 0:
                await asyncio.sleep(wait)
            response = await client.get("https://nominatim.openstreetmap.org/lookup", headers={"User-Agent": USER_AGENT}, timeout=20,
                                        params={"osm_ids": ",".join(missing), "format": "jsonv2", "polygon_geojson": 1,
                                                "polygon_threshold": 0.00001})
            _last_place[0] = time.monotonic()
        response.raise_for_status()
        for r in response.json():
            g = r.get("geojson") or {}
            if r.get("osm_type") and g.get("type") in ("Polygon", "MultiPolygon", "LineString", "MultiLineString"):
                _footprint_cache[r["osm_type"][0].upper() + str(r.get("osm_id"))] = simplify(g)
        for k in missing:
            _footprint_cache.setdefault(k, None)
        while len(_footprint_cache) > 400:
            _footprint_cache.pop(next(iter(_footprint_cache)))
    return {k: _footprint_cache.get(k) for k in keys}


async def find_places(queries, client, shapes=None):
    """Look up several places in one call (OpenStreetMap allows one request per second). A found building, works, port or
    stretch of road comes with its mapped outline or line (kept in `shapes`, by site_ref of its source), so lessons can
    go to the thing itself."""
    results = []
    for q in list(queries or [])[:15]:
        query = (q or {}).get("query", "") if isinstance(q, dict) else str(q)
        country = (q or {}).get("country", "") if isinstance(q, dict) else ""
        try:
            found = await find_place(query, country, client)
        except Exception:
            found = {"error": "The place finder did not respond for this place; leave it off the map."}
        results.append({"query": query, **found})
    firsts = [(p.get("results") or [None])[0] for p in results]
    keys = [f["_osm"] for f in firsts if f and f.get("_osm")]
    try:
        mapped = await _footprints(keys, client) if keys and shapes is not None else {}
    except Exception:
        mapped = {}  # the points still stand
    for place in results:
        for r in place.get("results") or []:
            geometry = mapped.get(r.pop("_osm", None))
            if geometry and r is place["results"][0]:
                shapes[site_ref(r["source"]["url"])] = {"geometry": geometry}
                km = _span_km(geometry)
                size = f"about {km:.1f} km" if km >= 0.95 else f"about {round(km * 1000, -1):.0f} m"
                r["footprint"] = (f"line, {size} as mapped" if "Line" in geometry["type"] else f"outline, {size} across")
    return {"places": results, "note": "Use each result's longitude, latitude and precision; set sourceUrl to its source.url and list that source on the layer. Skip places that were not found. A result with a footprint has its real outline or line mapped: a close or detail shot of it shows the thing itself."}


# Readable area ids. Boundary ids are opaque hashes ("ke-area-3334e6…") that a
# model easily mistypes, so the teacher sees "ke-baringo" and the server maps it back.
def _slug(name):
    import unicodedata
    text = unicodedata.normalize("NFKD", str(name)).encode("ascii", "ignore").decode().lower()
    out, dash = [], False
    for ch in text:
        if ch.isalnum():
            out.append(ch)
            dash = False
        elif not dash:
            out.append("-")
            dash = True
    return "".join(out).strip("-")[:60] or "area"


ALIAS = {}
READABLE = {}
for _r in sorted(REGIONS, key=lambda r: (r["country"], r["name"])):
    base = _r["country"].lower() + "-" + _slug(_r["name"])
    alias, n = base, 2
    while alias in ALIAS and ALIAS[alias] != _r["entityId"]:
        alias, n = base + "-" + str(n), n + 1
    ALIAS[alias] = _r["entityId"]
    READABLE[_r["entityId"]] = alias


def canonical_ref(ref):
    """A readable area id becomes the boundary id; everything else is unchanged."""
    return ALIAS.get(ref, ref)


def _neighbours():
    """Countries sharing a border in the app's world map, found from shared border points."""
    import collections
    from backend.catalog import ROOT
    data = json.loads((ROOT / "public/data/countries.geojson").read_text(encoding="utf-8"))
    owners = collections.defaultdict(set)
    for feature in data["features"]:
        code, geometry = feature["properties"]["code"], feature["geometry"]
        polygons = [geometry["coordinates"]] if geometry["type"] == "Polygon" else geometry["coordinates"]
        for polygon in polygons:
            for ring in polygon:
                for x, y in ring:
                    owners[(round(x, 3), round(y, 3))].add(code)
    shared = collections.Counter()
    for codes in owners.values():
        for a in codes:
            for b in codes:
                if a < b:
                    shared[(a, b)] += 1
    result = collections.defaultdict(list)
    for (a, b), count in shared.items():
        if count >= 2:
            result[a].append(b)
            result[b].append(a)
    return result


NEIGHBOURS = _neighbours()
