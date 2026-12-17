"""Real features from OpenStreetMap by kind (find_features), drawn in the look of their kind and status.

The AI asks for up to four kinds (reservoirs, rivers, dams, treatment works, power lines, railways, mines,
protected areas, hospitals...) near a place or line its research found, in a box, or across a country. The
answer becomes one dataset: points with the icon of their kind, and real lines and outlines (a reservoir as
a water body, a river along its course, a railway with its sleepers), each with its recorded attributes,
its source and its status: existing, under construction, planned or disused.

Data comes from Postpass (https://postpass.geofabrik.de), Geofabrik's public OpenStreetMap database, which
answers SQL with GeoJSON. Outlines come assembled from their relations, with their size, so the server picks
the largest and simplifies them, and the segments of a named river or railway are joined into one line. (The
public Overpass servers were full or down when this was built, in December 2026.) Postpass publishes no usage
limits: a search sends one to three small queries, answers are cached, and requests carry the app's generic name.

Bounded: a search covers at most 150 km around a place or line, a box up to 5 degrees a side, or one country;
it returns at most 60 features, the largest or best known first, and says how many it left out.
"""
import asyncio
import hashlib
import json
import math
import re
import time
from datetime import datetime, timezone

from backend.reference import USER_AGENT, find_country
from backend.shapes import simplify

POSTPASS = "https://postpass.geofabrik.de/api/interpreter"
POSTPASS_TIMEOUT = 75          # seconds for one query (a country-wide search can queue)
CACHE_SECONDS, CACHE_SIZE = 3600, 64
MAX_FEATURES, GEOMETRY_POINTS = 60, 14000
SITE_M2, SITE_POINTS = 40e6, 400   # an icon's own outline: at most 40 km² (a large airport), simplified to 400 points
STATUSES = ("existing", "construction", "planned", "disused")
STATUS_TEXT = {"construction": "under construction", "planned": "planned", "disused": "disused"}
OSM_COPYRIGHT = "https://www.openstreetmap.org/copyright"
_cache = {}
_gate = asyncio.Semaphore(3)

# ------------------------------------------------------------------------- kinds
# name: (label, plural, drawn, matches, category, colour, width, dash, refine)
#   drawn: "point" (an icon), "line" (segments joined by name), "area" (an outline; mapped points stay icons)
#   matches: tag sets, any of which makes a feature of this kind ({key: None} means the key is present)
#   refine: (key, pattern) the value must match, or (key, None) the key must be absent
# More specific kinds come first: a canal in a tunnel is a water tunnel when both are asked for.
_K = {
    # Water
    "reservoir": ("Reservoir", "Reservoirs", "area", [{"water": "reservoir"}, {"landuse": "reservoir"}], "water", "blue", 1.4, "solid", None),
    "lake": ("Lake", "Lakes", "area", [{"water": "lake"}], "water", "blue", 1.4, "solid", None),
    "wetland": ("Wetland", "Wetlands", "area", [{"natural": "wetland"}], "nature", "teal", 1.2, "solid", None),
    "water-tunnel": ("Water tunnel", "Water tunnels", "line", [{"waterway": "pressurised"}, {"waterway": "canal", "tunnel": "yes"},
                                                              {"waterway": "canal", "tunnel": "flooded"}], "water", "blue", 2.6, "dotted", None),
    "river": ("River", "Rivers", "line", [{"waterway": "river"}], "water", "blue", 2.6, "solid", None),
    "canal": ("Canal", "Canals", "line", [{"waterway": "canal"}], "water", "blue", 2.2, "solid", None),
    "water-pipeline": ("Water pipeline", "Water pipelines", "line", [{"man_made": "pipeline"}], "water", "indigo", 2.0, "solid",
                       ("substance", r"water")),
    "dam": ("Dam", "Dams", "point", [{"waterway": "dam"}], "dam", "blue", 2, "solid", None),
    "treatment-works": ("Water treatment works", "Water treatment works", "point", [{"man_made": "water_works"}], "treatment", "blue", 2,
                        "solid", None),
    "wastewater-works": ("Wastewater works", "Wastewater works", "point", [{"man_made": "wastewater_plant"}], "wastewater", "brown", 2,
                         "solid", None),
    "pump-station": ("Pump station", "Pump stations", "point", [{"man_made": "pumping_station"}], "pump", "blue", 2, "solid", None),
    "water-storage": ("Water reservoir or tower", "Water reservoirs and towers", "point",
                      [{"man_made": "reservoir_covered"}, {"man_made": "water_tower"}, {"man_made": "storage_tank", "content": "water"}],
                      "storage", "blue", 2, "solid", None),
    "desalination": ("Desalination plant", "Desalination plants", "point", [{"man_made": "desalination_plant"},
                                                                            {"water_works": "desalination"}], "treatment", "blue", 2, "solid", None),
    "borehole": ("Borehole", "Boreholes", "point", [{"man_made": "water_well"}], "water", "blue", 2, "solid", None),
    "spring": ("Spring", "Springs", "point", [{"natural": "spring"}], "water", "blue", 2, "solid", None),
    # Energy
    "solar-farm": ("Solar farm", "Solar farms", "area", [{"power": "plant", "plant:source": "solar"}], "solar", "yellow", 1.4, "solid", None),
    "wind-farm": ("Wind farm", "Wind farms", "area", [{"power": "plant", "plant:source": "wind"}], "wind", "teal", 1.4, "solid", None),
    "power-station": ("Power station", "Power stations", "point", [{"power": "plant"}], "power", "yellow", 2, "solid", None),
    "substation": ("Substation", "Substations", "point", [{"power": "substation"}], "substation", "yellow", 2, "solid", None),
    "power-line": ("Power line", "Power lines", "line", [{"power": "line"}], "power", "yellow", 1.8, "solid", None),
    "oil-gas-pipeline": ("Oil or gas pipeline", "Oil and gas pipelines", "line", [{"man_made": "pipeline"}], "oil-gas", "orange", 2.0,
                         "solid", ("substance", r"oil|gas|fuel|petrol|diesel|crude|kerosene|lng|lpg|condensate")),
    "refinery": ("Refinery", "Refineries", "point", [{"industrial": "refinery"}], "refinery", "orange", 2, "solid", None),
    "oil-gas-field": ("Oil or gas field", "Oil and gas fields", "area", [{"industrial": "oil"}, {"industrial": "gas"}], "oil-gas", "orange",
                      1.4, "solid", None),
    # Transport
    "railway": ("Railway", "Railways", "line", [{"railway": "rail"}], "rail", "grey", 2.0, "solid", ("service", None)),
    "rail-station": ("Station", "Stations", "point", [{"railway": "station"}], "rail", "grey", 2, "solid", None),
    "road": ("Major road", "Major roads", "line", [{"highway": "motorway"}, {"highway": "trunk"}, {"highway": "primary"}], "road", "amber",
             2.0, "solid", None),
    "port": ("Port", "Ports", "area", [{"landuse": "port"}, {"industrial": "port"}, {"harbour": "yes"}], "port", "teal", 1.4, "solid", None),
    "airport": ("Airport", "Airports", "area", [{"aeroway": "aerodrome"}], "airport", "grey", 1.4, "solid", None),
    "border-crossing": ("Border crossing", "Border crossings", "point", [{"barrier": "border_control"}], "border", "grey", 2, "solid", None),
    "ferry": ("Ferry route", "Ferry routes", "line", [{"route": "ferry"}], "port", "teal", 1.8, "dashed", None),
    # Land and environment
    "protected-area": ("Protected area", "Protected areas", "area", [{"boundary": "protected_area"}, {"boundary": "national_park"},
                                                                     {"leisure": "nature_reserve"}], "nature", "green", 1.6, "solid", None),
    "forest": ("Forest", "Forests", "area", [{"landuse": "forest"}, {"natural": "wood"}], "nature", "green", 1.0, "solid", None),
    "glacier": ("Glacier", "Glaciers", "area", [{"natural": "glacier"}], "nature", "teal", 1.2, "solid", None),
    "island": ("Island", "Islands", "area", [{"place": "island"}], "nature", "brown", 1.2, "solid", None),
    "peak": ("Peak", "Peaks", "point", [{"natural": "peak"}], "peak", "brown", 2, "solid", None),
    # Settlements
    "city": ("City or town", "Cities and towns", "point", [{"place": "city"}, {"place": "town"}], "city", "grey", 2, "solid", None),
    "suburb": ("Suburb or township", "Suburbs and townships", "point", [{"place": "suburb"}, {"place": "township"}, {"place": "quarter"}],
               "town", "grey", 2, "solid", None),
    "informal-settlement": ("Informal settlement", "Informal settlements", "area", [{"landuse": "residential", "residential": "informal"},
                                                                                   {"informal": "yes"}], "town", "orange", 1.2, "solid", None),
    # Government and services
    "hospital": ("Hospital", "Hospitals", "point", [{"amenity": "hospital"}], "health", "red", 2, "solid", None),
    "clinic": ("Clinic", "Clinics", "point", [{"amenity": "clinic"}, {"healthcare": "clinic"}], "health", "red", 2, "solid", None),
    "school": ("School", "Schools", "point", [{"amenity": "school"}], "school", "green", 2, "solid", None),
    "university": ("University", "Universities", "point", [{"amenity": "university"}], "university", "green", 2, "solid", None),
    "police": ("Police station", "Police stations", "point", [{"amenity": "police"}], "police", "indigo", 2, "solid", None),
    "prison": ("Prison", "Prisons", "point", [{"amenity": "prison"}], "police", "indigo", 2, "solid", None),
    "court": ("Court", "Courts", "point", [{"amenity": "courthouse"}], "court", "purple", 2, "solid", None),
    "government-office": ("Government office", "Government offices", "point", [{"office": "government"}, {"amenity": "townhall"}],
                          "government", "purple", 2, "solid", None),
    "embassy": ("Embassy", "Embassies", "point", [{"office": "diplomatic"}, {"amenity": "embassy"}], "embassy", "purple", 2, "solid", None),
    "military": ("Military area", "Military areas", "area", [{"landuse": "military"}, {"military": "base"}, {"military": "barracks"}],
                 "military", "red", 1.4, "solid", None),
    "landfill": ("Landfill", "Landfills", "area", [{"landuse": "landfill"}], "other", "brown", 1.4, "solid", None),
    # Economy and industry
    "mine": ("Mine", "Mines", "area", [{"landuse": "quarry"}, {"industrial": "mine"}, {"man_made": "mineshaft"}, {"landuse": "mining"}],
             "mine", "brown", 1.4, "solid", None),
    "industrial-area": ("Industrial area", "Industrial areas", "area", [{"landuse": "industrial"}], "factory", "purple", 1.2, "solid", None),
    "factory": ("Factory", "Factories", "point", [{"man_made": "works"}], "factory", "purple", 2, "solid", None),
    "market": ("Market", "Markets", "point", [{"amenity": "marketplace"}], "market", "orange", 2, "solid", None),
    "data-centre": ("Data centre", "Data centres", "point", [{"telecom": "data_center"}, {"building": "data_center"}], "telecoms", "purple", 2,
                    "solid", None),
    # History and culture
    "heritage-site": ("Heritage site", "Heritage sites", "point", [{"heritage": None}, {"historic": "monument"}, {"historic": "memorial"},
                                                                   {"historic": "archaeological_site"}, {"historic": "castle"},
                                                                   {"historic": "fort"}, {"historic": "ruins"}], "landmark", "amber", 2,
                      "solid", None),
    "battlefield": ("Battlefield", "Battlefields", "point", [{"historic": "battlefield"}], "landmark", "red", 2, "solid", None),
    "place-of-worship": ("Place of worship", "Places of worship", "point", [{"amenity": "place_of_worship"}], "religious", "purple", 2,
                         "solid", None),
    "attraction": ("Attraction", "Attractions", "point", [{"tourism": "attraction"}], "tourism", "pink", 2, "solid", None),
}
KINDS = {name: dict(zip(("label", "plural", "drawn", "matches", "category", "color", "width", "dash", "refine"), spec))
         for name, spec in _K.items()}
KIND_NAMES = list(KINDS)
# The keys whose lifecycle a feature's status is read from: "disused:railway", "railway=construction", "proposed:power"...
MAIN_KEYS = ("railway", "highway", "power", "man_made", "waterway", "landuse", "amenity", "aeroway", "building", "leisure", "natural",
             "water", "industrial", "office", "historic", "military", "barrier", "public_transport", "tourism", "route", "harbour",
             "healthcare", "telecom", "place", "boundary")
LIFECYCLE = {"construction": "construction", "proposed": "planned", "planned": "planned", "disused": "disused",
             "abandoned": "disused", "demolished": "disused", "razed": "disused"}
CLOSED = ("closed", "decommissioned", "out_of_service", "abandoned", "disused")
# What a click on a feature shows: recorded attributes only, with their meaning.
FIELDS = {"name": "Name", "name:en": "English name", "operator": "Operator", "owner": "Owner", "capacity": "Capacity (as recorded)",
          "plant:output:electricity": "Output (as recorded)", "plant:source": "Energy source", "generator:source": "Energy source",
          "voltage": "Voltage (V)", "substance": "Carries", "diameter": "Diameter", "material": "Material", "usage": "Use",
          "gauge": "Gauge (mm)", "electrified": "Electrified", "ref": "Reference", "start_date": "Opened or built",
          "height": "Height (m)", "ele": "Elevation (m)", "population": "Population", "resource": "Resource", "product": "Product",
          "iata": "IATA code", "icao": "ICAO code", "protect_class": "Protection class", "designation": "Designation",
          "construction": "Under construction as", "proposed": "Proposed as", "location": "Location", "wikidata": "Wikidata",
          "heritage": "Heritage level", "description": "Description"}


def _cut(value, limit):
    return str(value).strip()[:limit]


# ------------------------------------------------------------------------ status
def _lifecycle_key(key):
    """('construction', 'railway') for 'construction:railway', when the second part is a feature's main key."""
    prefix, _, rest = key.partition(":")
    return (prefix, rest) if rest in MAIN_KEYS and prefix in LIFECYCLE else None


def status_of(tags):
    """existing, construction, planned or disused, as the feature's tags record it (the SQL in status_sql reads the same)."""
    tags = tags or {}
    prefixed = {LIFECYCLE[p[0]] for p in (_lifecycle_key(k) for k in tags) if p}
    values = {tags.get(k) for k in MAIN_KEYS}
    if ("disused" in prefixed or values & {"disused", "abandoned"} or tags.get("disused") == "yes" or tags.get("abandoned") == "yes"
            or tags.get("operational_status") in CLOSED):
        return "disused"
    if ("construction" in prefixed or "construction" in values
            or (tags.get("construction") not in (None, "", "no", "minor"))):
        return "construction"
    if "planned" in prefixed or values & {"proposed", "planned"} or tags.get("proposed") not in (None, "", "no"):
        return "planned"
    return "existing"


def _sql_text(text):
    return "'" + str(text).replace("'", "''") + "'"


def _contains(match):
    """SQL for one tag set: an indexed containment test (and key tests for {key: None})."""
    values = {k: v for k, v in match.items() if v is not None}
    parts = ([f"tags @> {_sql_text(json.dumps(values, ensure_ascii=False))}::jsonb"] if values else []) + \
            [f"tags ? {_sql_text(k)}" for k, v in match.items() if v is None]
    return "(" + " AND ".join(parts) + ")"


def status_sql():
    """The status of a row as SQL, the same rules as status_of."""
    def prefixed(prefixes):
        keys = [f"{p}:{k}" for p in prefixes for k in MAIN_KEYS]
        return "tags ?| array[" + ", ".join(_sql_text(k) for k in keys) + "]"

    def any_value(values):
        return "(" + " OR ".join(f"tags->>{_sql_text(k)} IN ({', '.join(_sql_text(v) for v in values)})" for k in MAIN_KEYS) + ")"
    disused = [p for p, s in LIFECYCLE.items() if s == "disused"]
    return (f"CASE WHEN {prefixed(disused)} OR {any_value(('disused', 'abandoned'))} OR tags->>'disused' = 'yes' "
            f"OR tags->>'abandoned' = 'yes' OR tags->>'operational_status' IN ({', '.join(_sql_text(v) for v in CLOSED)}) THEN 'disused' "
            f"WHEN {prefixed(['construction'])} OR {any_value(('construction',))} "
            f"OR coalesce(tags->>'construction', '') NOT IN ('', 'no', 'minor') THEN 'construction' "
            f"WHEN {prefixed(['proposed', 'planned'])} OR {any_value(('proposed', 'planned'))} "
            f"OR coalesce(tags->>'proposed', '') NOT IN ('', 'no') THEN 'planned' ELSE 'existing' END")


# ----------------------------------------------------------------------- matching
def _variants(match, status):
    """The tag sets for a kind in one status: the feature itself, or its lifecycle forms (construction:railway=rail,
    railway=construction + construction=rail, landuse=construction + construction=dam, disused:railway=rail...)."""
    if status == "existing" or any(v is None for v in match.values()):
        return [match] if status in ("existing", "any") else []
    key, value = next(iter(match.items()))
    rest = {k: v for k, v in list(match.items())[1:]}
    forms = {
        "construction": [{f"construction:{key}": value}, {key: "construction", "construction": value},
                         {"landuse": "construction", "construction": value}],
        "planned": [{f"proposed:{key}": value}, {f"planned:{key}": value}, {key: "proposed", "proposed": value}],
        "disused": [{f"disused:{key}": value}, {f"abandoned:{key}": value}] + (
            [{key: "disused"}, {key: "abandoned"}] if key == "railway" else []),
    }
    chosen = [match] if status == "any" else []
    for s, sets in forms.items():
        if status in ("any", s):
            chosen += [{**f, **rest} for f in sets]
    return chosen


def _refine_sql(refine):
    if not refine:
        return ""
    key, pattern = refine
    return f" AND NOT (tags ? {_sql_text(key)})" if pattern is None else f" AND coalesce(tags->>{_sql_text(key)}, '') ~* {_sql_text(pattern)}"


def _refined(kind, tags):
    refine = KINDS[kind]["refine"]
    if not refine:
        return True
    key, pattern = refine
    return key not in tags if pattern is None else bool(re.search(pattern, str(tags.get(key) or ""), re.I))


def kind_sql(kind, status):
    """Rows of this kind (in this status, or any) as SQL."""
    spec = KINDS[kind]
    sets = [v for m in spec["matches"] for v in _variants(m, status)]
    return "((" + " OR ".join(_contains(m) for m in sets) + ")" + _refine_sql(spec["refine"]) + ")" if sets else "FALSE"


def _holds(tags, match):
    return all((k in tags) if v is None else tags.get(k) == v for k, v in match.items())


def kind_of(tags, kinds, status="any"):
    """The first asked-for kind a feature is (its lifecycle forms included), in the registry's order of specificity."""
    for kind in [k for k in KIND_NAMES if k in kinds]:
        if _refined(kind, tags) and any(_holds(tags, v) for m in KINDS[kind]["matches"] for v in _variants(m, status)):
            return kind
    return None


# ------------------------------------------------------------------------ where
def _box(w, s, e, n):
    return f"ST_MakeEnvelope({w:.6f},{s:.6f},{e:.6f},{n:.6f},4326)"


def _wkt(lines):
    """A light WKT for points or lines (each a list of (longitude, latitude))."""
    parts = []
    for line in lines:
        step = max(1, len(line) // 150)
        kept = line[::step] + ([line[-1]] if (len(line) - 1) % step else [])
        parts.append("(" + ", ".join(f"{float(x):.5f} {float(y):.5f}" for x, y in kept) + ")")
    if all(len(line) == 1 for line in lines):
        return "MULTIPOINT(" + ", ".join(f"({float(line[0][0]):.5f} {float(line[0][1]):.5f})" for line in lines) + ")"
    return "MULTILINESTRING(" + ", ".join(p for p, line in zip(parts, lines) if len(line) >= 2) + ")"


def _area_of_lines(lines, km):
    """A search area within km of points or lines: (box clause, exact clause, span in degrees, centre)."""
    xs = [float(p[0]) for line in lines for p in line]
    ys = [float(p[1]) for line in lines for p in line]
    lat = max(-80.0, min(80.0, (min(ys) + max(ys)) / 2))
    dy, dx = km / 110.574, km / (111.32 * max(0.1, math.cos(math.radians(lat))))
    w, s, e, n = max(-180, min(xs) - dx), max(-85, min(ys) - dy), min(180, max(xs) + dx), min(85, max(ys) + dy)
    exact = f"ST_DWithin(geom::geography, ST_GeomFromText({_sql_text(_wkt(lines))}, 4326)::geography, {km * 1000:.0f})"
    return {"box": f"geom && {_box(w, s, e, n)}", "exact": exact, "span": max(e - w, n - s), "with": ""}


def resolve_area(args, store, shapes, default_country):
    """Where to search: near a found place, line or outline (within km), in a box, or across a country.
    Returns (area, description) or (None, error)."""
    near = _cut(args.get("near") or "", 80)
    km = args.get("km")
    km = float(km) if isinstance(km, (int, float)) and not isinstance(km, bool) and math.isfinite(km) else None
    if near:
        km = max(1.0, min(150.0, km or 25.0))
        found = _locate(near, store, shapes)
        if not found:
            return None, (f"'{near}' is not a place or line research has found. Use an ID from find_places, find_shapes, "
                          "find_facilities or find_features, or give bounds.")
        lines, label = found
        return {**_area_of_lines(lines, km), "label": f"within {km:g} km of {label}", "key": _slug(label)[:24]}, None
    bounds = [b for b in args.get("bounds") or [] if isinstance(b, (int, float)) and not isinstance(b, bool) and math.isfinite(b)]
    if len(bounds) == 4:
        w, s, e, n = bounds
        if not (-180 <= w < e <= 180 and -85 <= s < n <= 85):
            return None, "Use bounds [west, south, east, north] in degrees."
        if e - w > 5 or n - s > 5:
            return None, "Bounds are at most 5 degrees a side; search a whole country with country instead."
        x, y = (w + e) / 2, (s + n) / 2
        key = f"box-{abs(x):.0f}{'e' if x >= 0 else 'w'}-{abs(y):.0f}{'n' if y >= 0 else 's'}"
        return {"box": f"geom && {_box(w, s, e, n)}", "exact": "", "span": max(e - w, n - s), "with": "",
                "label": "in the chosen area", "key": key}, None
    country = find_country(_cut(args.get("country") or "", 60) or default_country or "")
    if not country:
        return None, "Say where to search: near (an ID research found) with km, bounds, or a country code."
    code = country["code"]
    outline = (f"country_outline AS (SELECT ST_Simplify(geom, 0.03) AS geom FROM postpass_polygon WHERE osm_type = 'R' "
               f"AND tags @> {_sql_text(json.dumps({'admin_level': '2', 'ISO3166-1': code}))}::jsonb LIMIT 1), ")
    return {"box": "geom && (SELECT ST_Envelope(geom) FROM country_outline)",
            "exact": "ST_Intersects(geom, (SELECT geom FROM country_outline))", "span": 12.0,
            "with": outline, "label": f"in {country['name']}", "key": code.lower()}, None


def _locate(ref, store, shapes):
    """(lines of (longitude, latitude), name) for an ID research found: a place, a found shape or a found feature."""
    for d in (store.items.values() if store else []):
        for item in d.get("items") or []:
            if item.get("id") == ref:
                return [[(item["longitude"], item["latitude"])]], item.get("label") or ref
        for shape in d.get("shapes") or []:
            if shape.get("id") == ref:
                stored = (shapes or {}).get(shape.get("ref"))
                geometry = stored.get("geometry") if isinstance(stored, dict) and "geometry" in stored else stored
                lines = _outline_lines(geometry)
                if lines:
                    return lines, shape.get("label") or ref
    return None


def _outline_lines(geometry):
    if not isinstance(geometry, dict):
        return []
    t, c = geometry.get("type"), geometry.get("coordinates") or []
    if t == "LineString":
        return [c]
    if t == "MultiLineString":
        return list(c)
    if t == "Polygon":
        return c[:1]
    if t == "MultiPolygon":
        return [p[0] for p in c if p]
    if t == "Point":
        return [[c]]
    return []


# ------------------------------------------------------------------------ queries
def _where(area, conditions):
    return f"{area['box']} AND ({conditions})"


# A road's or line's number, as OpenStreetMap keeps it in ref: N3, M1, A40, I-95, R 21.
ROAD_NUMBER = re.compile(r"^[A-Za-z]{1,3}[\s-]?\d{1,4}[A-Za-z]?$")


def _name_sql(name):
    """Rows whose name contains this text (letters, digits, spaces and a few marks only), or whose number is this
    road number (the N3 is mapped as many ways named after streets and bypasses, each with ref N3)."""
    clean = re.sub(r"[^\w\s'.\-]", "", name, flags=re.U).strip()[:60]
    if not clean:
        return ""
    like = _sql_text("%" + clean.replace("\\", "").replace("%", "").replace("_", " ") + "%")
    numbered = ""
    if ROAD_NUMBER.match(clean):
        number = re.sub(r"[\s-]", "", clean).upper()
        numbered = (" OR (';' || upper(replace(replace(coalesce(tags->>'ref', ''), ' ', ''), '-', '')) || ';') LIKE "
                    + _sql_text(f"%;{number};%"))
    return f"(tags->>'name' ILIKE {like} OR tags->>'name:en' ILIKE {like}{numbered})"


def _count_points(g):
    """How many points a geometry has."""
    def walk(c):
        return 1 if c and isinstance(c[0], (int, float)) else sum(walk(x) for x in c)
    return walk(g.get("coordinates") or [])


def _tolerance(span):
    return round(max(0.00008, min(0.02, span / 1800)), 6)


def _kind_case(kinds, status):
    """The kind of a row as SQL: the first asked-for kind it is, in the registry's order (as kind_of reads it)."""
    return "CASE " + " ".join(f"WHEN {kind_sql(k, status)} THEN {_sql_text(k)}" for k in KIND_NAMES if k in kinds) + " END"


POPULATION = "CASE WHEN tags->>'population' ~ '^[0-9]{1,9}$' THEN (tags->>'population')::bigint ELSE 0 END"


def points_sql(kinds, status, area, name, per_kind):
    """Points, the best known of each kind first: those with a Wikidata entry, then named, then the most populous or largest."""
    conditions = " OR ".join(kind_sql(k, status) for k in kinds)
    named = _name_sql(name)
    exact = f"WHERE {area['exact']}" if area["exact"] else ""
    return (f"WITH {area['with']}cand AS MATERIALIZED (SELECT osm_type, osm_id, tags, area_m2, geom FROM postpass_pointpolygon "
            f"WHERE {_where(area, conditions)}{' AND ' + named if named else ''}), "
            f"k AS (SELECT *, {_kind_case(kinds, status)} AS kind FROM cand {exact}), "
            f"r AS (SELECT *, row_number() OVER (PARTITION BY kind ORDER BY (tags ? 'wikidata') DESC, (tags ? 'name') DESC, "
            f"{POPULATION} DESC, coalesce(area_m2, 0) DESC) AS rn FROM k) "
            f"SELECT osm_type, osm_id, tags, area_m2, ST_PointOnSurface(geom) AS geom, "
            # Mapped as an outline (a power station's site, a hospital's grounds, a stadium): that outline too, so a close
            # shot shows the thing itself. Simplified to about a metre; larger than a big airport is not a site.
            f"CASE WHEN GeometryType(geom) LIKE '%POLYGON' AND coalesce(area_m2, 0) BETWEEN 1 AND {SITE_M2} "
            f"THEN ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom, 0.00001), 6) END AS outline "
            f"FROM r WHERE rn <= {per_kind} ORDER BY kind, rn")


def areas_sql(kinds, status, area, name, per_kind):
    """Outlines, the largest of each kind first; an unnamed reservoir takes the name of the dam wall at its edge (the Vaal
    Dam's water)."""
    conditions = " OR ".join(kind_sql(k, status) for k in kinds)
    named = _name_sql(name)
    dams = "reservoir" in kinds
    # A name filter cannot see a reservoir's name from its dam: unnamed reservoirs stay in, and are filtered after.
    name_clause = (f" AND ({named}{' OR NOT (tags ? ' + _sql_text('name') + ')' if dams else ''})" if named else "")
    exact = f"WHERE {area['exact']}" if area["exact"] else ""
    tolerance = _tolerance(area["span"])
    dam = ("LEFT JOIN LATERAL (SELECT coalesce(x.tags->>'name:en', x.tags->>'name') AS dam FROM postpass_pointlinepolygon x "
           "WHERE NOT (top.tags ? 'name') AND (top.tags @> '{\"water\": \"reservoir\"}'::jsonb OR top.tags @> '{\"landuse\": \"reservoir\"}'::jsonb) "
           "AND x.geom && ST_Expand(top.geom, 0.01) AND x.tags @> '{\"waterway\": \"dam\"}'::jsonb AND x.tags ? 'name' "
           "ORDER BY ST_Distance(x.geom, top.geom) LIMIT 1) d ON true" if dams else "")
    return (f"WITH {area['with']}cand AS MATERIALIZED (SELECT osm_type, osm_id, tags, area_m2, geom FROM postpass_pointpolygon "
            f"WHERE {_where(area, conditions)}{name_clause}), "
            f"k AS (SELECT *, {_kind_case(kinds, status)} AS kind FROM cand {exact}), "
            f"r AS (SELECT *, row_number() OVER (PARTITION BY kind ORDER BY coalesce(area_m2, 0) DESC, (tags ? 'name') DESC) AS rn FROM k), "
            f"top AS (SELECT * FROM r WHERE rn <= {per_kind}) "
            f"SELECT top.osm_type, top.osm_id, top.tags, top.area_m2, {'d.dam' if dams else 'NULL'} AS dam, "
            f"ST_X(ST_PointOnSurface(top.geom)) AS x, ST_Y(ST_PointOnSurface(top.geom)) AS y, "
            f"CASE WHEN GeometryType(top.geom) LIKE '%POINT' THEN top.geom "
            # Each area is simplified for its own size (about 1/250 of its width), never coarser than the search allows:
            # a reservoir found in a country-wide search keeps its shoreline when the lesson zooms in on it.
            f"ELSE ST_SimplifyPreserveTopology(top.geom, LEAST({tolerance}, GREATEST(0.00008, "
            f"sqrt(coalesce(top.area_m2, 0)) / 27750000.0))) END AS geom FROM top {dam} ORDER BY top.kind, top.rn")


def lines_sql(kinds, status, area, name, per_kind):
    """Lines joined by name (a river's or railway's segments become one line), unnamed ones by operator and class
    (a power line's voltage, a road's class), each run split where it breaks off (two rivers of the same name).
    Of each kind, the named and longest runs first; only those kept are joined and simplified."""
    conditions = " OR ".join(kind_sql(k, status) for k in kinds)
    named = _name_sql(name)
    exact = f"WHERE {area['exact']}" if area["exact"] else ""
    tolerance = _tolerance(area["span"])
    voltage = "split_part(coalesce(tags->>'voltage', ''), ';', 1)"
    return (f"WITH {area['with']}cand AS MATERIALIZED (SELECT osm_type, osm_id, tags, length_m, geom FROM postpass_line "
            f"WHERE {_where(area, conditions)}{' AND ' + named if named else ''}), "
            f"l AS (SELECT osm_type, osm_id, tags, length_m, geom, {_kind_case(kinds, status)} AS kind, {status_sql()} AS status, "
            # A numbered road is one road by its number (the N3), not a string of street names.
            f"CASE WHEN tags ? 'highway' AND coalesce(tags->>'ref', '') <> '' THEN split_part(tags->>'ref', ';', 1) "
            f"ELSE coalesce(nullif(tags->>'name:en', ''), nullif(tags->>'name', ''), nullif(tags->>'ref', ''), '') END AS name, "
            f"CASE WHEN {voltage} ~ '^[0-9]+$' THEN ({voltage}::bigint / 1000)::text || ' kV' "
            f"WHEN tags ? 'highway' THEN coalesce(nullif(tags->>'construction', ''), tags->>'highway') ELSE '' END AS class "
            f"FROM cand {exact}), "
            f"g AS (SELECT *, CASE WHEN name = '' THEN coalesce(tags->>'operator', '') || '|' || class ELSE '' END AS gkey FROM l), "
            f"clustered AS (SELECT *, ST_ClusterDBSCAN(geom, 0.05, 1) OVER (PARTITION BY kind, status, name, gkey) AS part FROM g), "
            f"grouped AS (SELECT kind, status, name, gkey, part, count(*) AS ways, sum(length_m) AS length_m, "
            f"(array_agg(tags ORDER BY length_m DESC))[1] AS tags, (array_agg(osm_type ORDER BY length_m DESC))[1] AS osm_type, "
            f"(array_agg(osm_id ORDER BY length_m DESC))[1] AS osm_id, (array_agg(class ORDER BY length_m DESC))[1] AS class "
            f"FROM clustered GROUP BY kind, status, name, gkey, part), "
            f"kept AS (SELECT * FROM (SELECT *, row_number() OVER (PARTITION BY kind ORDER BY (name <> '') DESC, length_m DESC) AS rn "
            f"FROM grouped) ranked WHERE rn <= {per_kind}) "
            f"SELECT kind, status, name, ways, length_m, tags, osm_type, osm_id, class, "
            f"(SELECT ST_Simplify(ST_LineMerge(ST_CollectionExtract(ST_Collect(c.geom), 2)), {tolerance}) FROM clustered c "
            f"WHERE c.kind = kept.kind AND c.status = kept.status AND c.name = kept.name AND c.gkey = kept.gkey "
            f"AND c.part = kept.part) AS geom FROM kept ORDER BY kind, rn")


async def _postpass(client, sql):
    """Rows (GeoJSON features) for one query; answers are cached for an hour."""
    now = time.monotonic()
    hit = _cache.get(sql)
    if hit and now - hit[0] < CACHE_SECONDS:
        return hit[1]
    async with _gate:
        response = await client.post(POSTPASS, data={"data": sql}, headers={"User-Agent": USER_AGENT}, timeout=POSTPASS_TIMEOUT)
    response.raise_for_status()
    body = response.json()
    rows = body.get("features") if isinstance(body, dict) else None
    if not isinstance(rows, list):
        raise ValueError("Postpass did not return features")
    if len(_cache) >= CACHE_SIZE:
        _cache.pop(min(_cache, key=lambda k: _cache[k][0]))
    _cache[sql] = (now, rows)
    return rows


# ------------------------------------------------------------------------ results
def _number(text):
    match = re.match(r"^\s*([\d.,]+)\s*(GW|MW|kW)?", str(text or ""), re.I)
    if not match:
        return None
    try:
        value = float(match.group(1).replace(",", ""))
    except ValueError:
        return None
    unit = (match.group(2) or "").upper()
    return value * 1000 if unit == "GW" else value / 1000 if unit == "KW" else value


def _outline(text):
    """An icon's own outline from the points query (GeoJSON text), or None."""
    try:
        g = json.loads(text) if isinstance(text, str) else None
    except ValueError:
        return None
    return g if isinstance(g, dict) and g.get("type") in ("Polygon", "MultiPolygon") and g.get("coordinates") else None


def _round(geometry):
    def walk(c):
        return [round(float(c[0]), 5), round(float(c[1]), 5)] if c and not isinstance(c[0], list) else [walk(x) for x in c]
    return {"type": geometry["type"], "coordinates": walk(geometry["coordinates"])}


def _plant_category(tags):
    source = str(tags.get("plant:source") or tags.get("generator:source") or "").split(";")[0]
    return {"coal": "coal", "gas": "gas", "oil": "gas", "diesel": "gas", "hydro": "hydro", "nuclear": "nuclear", "solar": "solar",
            "wind": "wind"}.get(source, "power")


def _look(kind, status, tags, klass=""):
    spec = KINDS[kind]
    width = spec["width"]
    if kind == "power-line":
        kv = _number(str(klass).replace("kV", ""))
        width = 3.2 if kv and kv >= 400 else 2.6 if kv and kv >= 220 else 2.0 if kv and kv >= 100 else 1.4
    elif kind == "road":
        width = {"motorway": 3.0, "trunk": 2.4}.get(str(klass), 1.8)
    label = spec["label"] + (f" ({klass})" if kind == "power-line" and klass else "")
    return {"kind": label[:60], "status": status, "color": spec["color"], "width": width,
            "dash": spec["dash"], "ticks": kind == "railway"}


def _record(kind, status, tags, url, retrieved, extra=(), label=""):
    fields = [{"label": "Kind", "value": KINDS[kind]["label"]}]
    if status != "existing":
        fields.append({"label": "Status", "value": STATUS_TEXT[status].capitalize() + " (as mapped)"})
    fields += [{"label": name, "value": _cut(tags[key], 500)} for key, name in FIELDS.items()
               if key in tags and str(tags[key]).strip()]
    fields += [{"label": name, "value": value} for name, value in extra]
    return {"kind": KINDS[kind]["label"][:80],
            "source": {"title": ("OpenStreetMap · " + (label or KINDS[kind]["label"]))[:240], "url": url, "date": None},
            "retrievedAt": retrieved, "fields": fields[:24], "missing": []}


def _slug(text):
    return re.sub(r"[^a-z0-9]+", "-", str(text).lower()).strip("-")[:56] or "feature"


def _named(tags):
    return _cut(tags.get("name:en") or tags.get("name") or "", 160)


def _with_status(label, status):
    """A feature's label with its status: "New Dam (planned)", "SGR Naivasha-Kisumu (Phase 2B, planned)"."""
    if status not in STATUS_TEXT:
        return label
    return f"{label[:-1]}, {STATUS_TEXT[status]})" if label.endswith(")") else f"{label} ({STATUS_TEXT[status]})"


def _rank(f):
    """Within a kind: named first; then, for icons, those with a Wikidata entry, then the largest (output, population, area);
    for outlines and lines, the largest (area, length in the search area), then the best known."""
    if KINDS[f["kind"]]["drawn"] == "point":
        return (not f["named"], not f["notable"], -f["size"])
    return (not f["named"], -f["size"], not f["notable"])


def _dam_named(dam):
    """The name of a water body known by its dam wall: 'Vaal Dam reservoir' (the wall keeps 'Vaal Dam')."""
    dam = _cut(dam, 140)
    return dam if re.search(r"\b(reservoir|lake|lac|lago|meer)\b", dam, re.I) else f"{dam} reservoir"


def build(rows_points, rows_areas, rows_lines, kinds, status, name, limit, retrieved, span=1.0):
    """Features from Postpass rows: points (icons), areas and lines, each with its kind, status, look and record.

    span: the search area's width in degrees. An outline too small to see at that scale (a small quarry in a
    country-wide view) is shown as an icon at its centre instead."""
    found, taken = [], set()
    visible_km2 = (span * 111 / 250) ** 2

    def ident(label, kind):
        base = _slug(label)
        out, n = base, 2
        if out in taken and not base.endswith(_slug(kind)):
            out = f"{base}-{_slug(kind)}"[:60]
        while out in taken:
            out, n = f"{base[:55]}-{n}", n + 1
        taken.add(out)
        return out

    def osm_url(p):
        kind = {"N": "node", "W": "way", "R": "relation"}.get(str(p.get("osm_type")), "way")
        return f"https://www.openstreetmap.org/{kind}/{p.get('osm_id')}"

    wanted = _name_sql(name) and re.sub(r"[^\w\s'.\-]", "", name, flags=re.U).strip().lower()
    for drawn, rows in (("area", rows_areas), ("point", rows_points)):
        for row in rows or []:
            p, g = row.get("properties") or {}, row.get("geometry") or {}
            tags = p.get("tags") or {}
            kind = kind_of(tags, kinds, status)
            if not kind or (drawn == "point") != (KINDS[kind]["drawn"] == "point"):
                continue
            st = status_of(tags)
            if status not in ("any", st):
                continue
            own = _named(tags)
            label = own or (_dam_named(p["dam"]) if p.get("dam") else "")
            if wanted and wanted not in label.lower():
                continue
            operator = _cut(tags.get("operator") or "", 60)
            plain = label or (f"{KINDS[kind]['label']} ({operator})" if operator else KINDS[kind]["label"])
            area_km2 = (p.get("area_m2") or 0) / 1e6
            extra = [("Area", f"{area_km2:,.1f} km²" if area_km2 >= 0.1 else f"{area_km2 * 100:,.1f} ha")] if area_km2 else []
            if p.get("dam") and not own:
                extra.append(("Named after", f"{_cut(p['dam'], 140)}, the dam wall at its edge (the water body has no name of its own in OpenStreetMap)"))
            size = area_km2
            if kind in ("city", "suburb"):
                size = (_number(tags.get("population")) or 0) / 1e6 or area_km2
            elif kind == "power-station":   # recorded output in MW; else its footprint (about 100 MW a square kilometre)
                size = _number(tags.get("plant:output:electricity")) or area_km2 * 100
            feature = {"kind": kind, "status": st, "label": plain, "url": osm_url(p), "tags": tags, "named": bool(label),
                       "notable": "wikidata" in tags, "size": size, "extra": extra}
            centre = [p.get("x"), p.get("y")]
            if g.get("type") in ("Polygon", "MultiPolygon") and KINDS[kind]["drawn"] == "area" and (
                    area_km2 >= visible_km2 or not all(isinstance(c, (int, float)) for c in centre)):
                feature["geometry"] = g
            elif g.get("type") in ("Polygon", "MultiPolygon") and all(isinstance(c, (int, float)) for c in centre):
                feature["point"] = centre
                if area_km2 * 1e6 <= SITE_M2:
                    feature["footprint"] = g   # too small to see at the search's scale, but the real thing up close
            elif g.get("type") == "Point" and len(g.get("coordinates") or []) >= 2:
                feature["point"] = g["coordinates"][:2]
                outline = _outline(p.get("outline"))
                if outline:
                    feature["footprint"] = outline
            else:
                continue
            found.append(feature)
    for row in rows_lines or []:
        p, g = row.get("properties") or {}, row.get("geometry") or {}
        kind = p.get("kind")
        if kind not in kinds or g.get("type") not in ("LineString", "MultiLineString"):
            continue
        tags, st, klass = p.get("tags") or {}, p.get("status") or "existing", str(p.get("class") or "")
        operator = _cut(tags.get("operator") or "", 60)
        own = _cut(p.get("name") or "", 150)
        if kind == "power-line" and not own:
            label = f"{KINDS[kind]['plural']} ({klass or 'voltage not recorded'})"
        else:
            label = own or (f"{KINDS[kind]['plural']} ({operator})" if operator else KINDS[kind]["plural"])
        km = (p.get("length_m") or 0) / 1000
        found.append({"kind": kind, "status": st, "label": label, "url": osm_url(p), "tags": tags, "named": bool(own),
                      "notable": "wikidata" in tags, "size": km, "geometry": g, "klass": klass,
                      "extra": [("Length in this area", f"{km:,.0f} km" if km >= 10 else f"{km:,.1f} km"),
                                ("Mapped segments", str(p.get("ways") or 1))]})
    # Two records of one thing (a works mapped as an area and as a point, the arms of a lake named after one dam):
    # the best ranked, the largest, stays.
    found.sort(key=lambda f: (f["kind"], _rank(f)))
    groups, seen = {}, set()
    for f in found:
        key = (f["kind"], f["status"], f["label"].lower()) if f["named"] else None
        if key and key in seen:
            continue
        if key:
            seen.add(key)
        groups.setdefault(f["kind"], []).append(f)
    total = sum(len(g) for g in groups.values())
    # Every kind asked for takes its turn, its best first, until the limit: power lines do not crowd out substations.
    order = [k for k in kinds if k in groups]
    kept = []
    while len(kept) < limit and any(groups[k] for k in order):
        for k in order:
            if groups[k] and len(kept) < limit:
                kept.append(groups[k].pop(0))
    kept.sort(key=lambda f: (order.index(f["kind"]), _rank(f)))
    # The point budget is shared by need: a detailed shoreline gets more points than a small square pond.
    need = {id(f): max(1, _count_points(f["geometry"])) for f in kept if "geometry" in f}
    needed = sum(need.values()) or 1
    items, shapes = [], []
    for f in kept:
        text = _with_status(f["label"], f["status"])
        fid = ident(f["label"], f["kind"])
        record = _record(f["kind"], f["status"], f["tags"], f["url"], retrieved, f["extra"], f["label"])
        detail = (KINDS[f["kind"]]["label"] + (f", {STATUS_TEXT[f['status']]}" if f["status"] != "existing" else "")
                  + ". Mapped in OpenStreetMap.")[:200]
        if "point" in f:
            category = _plant_category(f["tags"]) if f["kind"] == "power-station" else KINDS[f["kind"]]["category"]
            if f["kind"] == "city":
                category = "capital" if f["tags"].get("capital") in ("yes", "2") else "city" if f["tags"].get("place") == "city" else "town"
            items.append({"id": fid, "label": text[:120], "longitude": round(float(f["point"][0]), 5),
                          "latitude": round(float(f["point"][1]), 5), "value": None, "category": category, "detail": detail,
                          "sourceUrl": f["url"], "precision": "exact" if f["url"].split("/")[-2] == "node" else "approximate",
                          "asset": record, "feature": KINDS[f["kind"]]["label"], "status": f["status"]})
            outline = simplify(_round(f["footprint"]), max_points=SITE_POINTS) if f.get("footprint") else None
            if outline and outline["type"] in ("Polygon", "MultiPolygon"):
                items[-1]["footprint"] = outline
        else:
            geometry = simplify(_round(f["geometry"]), max_points=max(60, min(1500, GEOMETRY_POINTS * need[id(f)] // needed)))
            if not geometry:
                continue
            shapes.append({"id": fid, "label": text[:120], "kind": "line" if "Line" in geometry["type"] else "area",
                           "feature": KINDS[f["kind"]]["label"], "status": f["status"], "detail": detail, "asset": record,
                           "look": _look(f["kind"], f["status"], f["tags"], f.get("klass", "")), "geometry": geometry})
    return items, shapes, total


def _title(kinds, area_label):
    names = [KINDS[k]["plural"] for k in kinds[:1]] + [KINDS[k]["plural"].lower() for k in kinds[1:]]
    joined = names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]
    return f"{joined} {area_label}"[:170]


async def find_features(args, client, store=None, shapes=None, default_country=None):
    """The find_features research tool: real features of up to four kinds in one area, as one dataset."""
    kinds = [k for k in dict.fromkeys(args.get("kinds") or []) if k in KINDS][:4]
    if not kinds:
        return {"error": "Choose 1-4 kinds from: " + ", ".join(KIND_NAMES)}
    status = args.get("status") if args.get("status") in ("any", *STATUSES) else "any"
    limit = args.get("limit")
    limit = max(1, min(MAX_FEATURES, int(limit))) if isinstance(limit, (int, float)) and not isinstance(limit, bool) else 30
    name = _cut(args.get("name") or "", 60)
    area, problem = resolve_area(args, store, shapes, default_country)
    if problem:
        return {"error": problem}
    drawn = {KINDS[k]["drawn"] for k in kinds}
    point_kinds = [k for k in kinds if KINDS[k]["drawn"] == "point"]
    area_kinds = [k for k in kinds if KINDS[k]["drawn"] == "area"]
    line_kinds = [k for k in kinds if KINDS[k]["drawn"] == "line"]
    # Points of an area kind (a mine or a harbour mapped as a point) come with the outlines, and stay icons.
    # Each query keeps the best of each kind (a few more than the limit, for duplicates); build takes turns across kinds.
    queries = {
        "points": points_sql(point_kinds, status, area, name, limit + 10) if point_kinds else None,
        "areas": areas_sql(area_kinds, status, area, name, limit + 5) if area_kinds else None,
        "lines": lines_sql(line_kinds, status, area, name, limit + 5) if line_kinds else None,
    }
    asked = {k: q for k, q in queries.items() if q}
    answers = await asyncio.gather(*(_postpass(client, q) for q in asked.values()), return_exceptions=True)
    rows = dict(zip(asked, answers))
    failed = [k for k, r in rows.items() if isinstance(r, Exception)]
    if failed and len(failed) == len(rows):
        return {"error": "OpenStreetMap's feature database did not answer. Continue without these features (never draw a guess), "
                         "or try a smaller area."}
    ok = {k: (r if not isinstance(r, Exception) else []) for k, r in rows.items()}
    retrieved = datetime.now(timezone.utc).isoformat()
    items, found_shapes, total = build(ok.get("points"), ok.get("areas"), ok.get("lines"), kinds, status, name, limit, retrieved,
                                       area["span"])
    shown = len(items) + len(found_shapes)
    by_kind = {}
    for f in items + found_shapes:
        by_kind[f["feature"]] = by_kind.get(f["feature"], 0) + 1
    title = _title(kinds, area["label"])
    source = {"title": "OpenStreetMap contributors (ODbL), via Postpass", "url": OSM_COPYRIGHT, "date": retrieved[:10]}
    result = {
        "kinds": kinds, "where": area["label"], "found": total, "shown": shown, "leftOut": max(0, total - shown),
        "byKind": by_kind, "sources": [source],
        "_citable": [{"title": "OpenStreetMap · " + f["label"][:180], "url": f["sourceUrl"] if "sourceUrl" in f else f["asset"]["source"]["url"],
                      "date": None} for f in items + found_shapes],
    }
    if failed:
        result["warning"] = "Part of the search did not answer (" + ", ".join(failed) + "); what is listed is incomplete."
    if not shown:
        result["note"] = ("Nothing of these kinds is mapped in OpenStreetMap here. Nothing found means nothing drawn: choose another "
                          "shot, or say plainly that the map does not show it.")
        return result
    result["note"] = ("These are mapped features, drawn in the look of their kind and status (planned dashed, under construction "
                      "hatched, disused grey); OpenStreetMap coverage varies, so do not call the list complete. Use the dataset ID "
                      "in a bit's data, and point moves, cards and focus at the feature IDs.")
    if result["leftOut"]:
        result["note"] += f" {result['leftOut']} smaller or less-known ones were left out; narrow the area or the kinds for them."
    outlined = sum(1 for i in items if i.get("footprint"))
    if outlined:
        result["note"] += (f" {outlined} of the icons have their real outline mapped (the site of a power station, a "
                           "hospital's grounds): a close or detail shot of one shows the thing itself.")
    elif drawn == {"point"} and len(kinds) == 1:
        result["note"] += " Points only: none of these has an outline mapped."
    words = ""
    for word in dict.fromkeys(k.split("-")[0] for k in kinds):
        if words and len(words) + len(word) >= 30:
            break
        words += ("-" if words else "") + word
    dataset_id = f"osm-{words}-{area['key']}"
    # Outlines and lines go to the lesson's shape store, by a ref that the same search always gives the same (and another
    # search of the same kinds and place, such as a wider one, never overwrites).
    search = json.dumps([kinds, status, name, area["label"], area["box"], limit], ensure_ascii=False)
    if shapes is not None:
        for s in found_shapes:
            ref = "feature-" + hashlib.sha1(f"{search}|{s['id']}".encode()).hexdigest()[:12]
            shapes[ref] = {"geometry": s.pop("geometry"), "asset": s["asset"]}
            s["ref"] = ref
    # An icon's own outline (a power station's site) goes to the store too: a close shot of it shows the real thing.
    for i in items:
        outline = i.pop("footprint", None)
        if outline and shapes is not None:
            ref = "site-" + hashlib.sha1(f"{search}|{i['id']}".encode()).hexdigest()[:12]
            shapes[ref] = {"geometry": outline}
            i["footprint"] = {"ref": ref, "shape": "outline"}
    point_kinds_found = [k for k in kinds if any(i["feature"] == KINDS[k]["label"] for i in items)]
    shape_kinds_found = [k for k in kinds if any(x["feature"] == KINDS[k]["label"] for x in found_shapes)]
    result["_store"] = {"id": dataset_id,
                        "title": title, "items": items, "shapes": found_shapes, "sources": [source],
                        "pointsTitle": _title(point_kinds_found, area["label"]) if point_kinds_found else title,
                        "shapesTitle": _title(shape_kinds_found, area["label"]) if shape_kinds_found else title,
                        "period": "OpenStreetMap, " + retrieved[:10],
                        "note": "Mapped in OpenStreetMap: coverage varies, and the status is as mapped."}
    return result


FIND_FEATURES_TOOL = {
    "type": "function", "name": "find_features", "strict": True,
    "description": ("Real features from OpenStreetMap, up to 4 kinds per call, with their real outlines, lines or points and recorded "
                    "attributes: reservoirs and lakes as water bodies, rivers, canals, water tunnels and pipelines, dams, treatment and "
                    "wastewater works, pump stations, power stations, power lines (by voltage), substations, pipelines, railways, roads, "
                    "ports, airports, mines, protected areas, hospitals, schools, heritage sites and more. Search near a place, line or "
                    "outline research found (near = its ID, with km), in a box, or across a country (the largest and best-known "
                    "first). Returns one dataset ID for a bit's data; every feature has an ID for moves, cards and focus. Drawn in the "
                    "look of its kind and status: planned dashed, under construction hatched, disused grey. Icons bring their mapped "
                    "outline (a plant's site) for close and detail shots; name 'N3' finds a numbered road whole."),
    "parameters": {"type": "object", "additionalProperties": False,
                   "required": ["kinds", "near", "km", "bounds", "country", "name", "status", "limit"], "properties": {
                       "kinds": {"type": "array", "minItems": 1, "maxItems": 4, "items": {"type": "string", "enum": KIND_NAMES}},
                       "near": {"type": "string", "description": "A place, shape or feature ID research returned: search within km of it; or empty"},
                       "km": {"anyOf": [{"type": "number"}, {"type": "null"}], "description": "Distance around near, 1-150 km (null: 25)"},
                       "bounds": {"type": "array", "maxItems": 4, "items": {"type": "number"},
                                  "description": "[west, south, east, north], at most 5 degrees a side; or empty"},
                       "country": {"type": "string", "description": "ISO code to search a whole country; or empty (the learner's country when nothing else is given)"},
                       "name": {"type": "string", "description": "Part of a name to match ('Vaal', 'Rand Water'), or a road's number ('N3', 'M1'); or empty"},
                       "status": {"type": "string", "enum": ["any", *STATUSES],
                                  "description": "any (default), or only existing, construction (being built), planned or disused"},
                       "limit": {"type": "integer", "description": "At most this many features, 1-60"},
                   }},
}
