"""Figures for a country's first-level regions, ready for heatmaps.

Every country is treated the same way, using its own divisions: land area
computed from the boundary shapes, plus population (with its year), density,
HDI and life expectancy from the bundled Wikidata extract (data/region-stats.json,
rebuilt with scripts/build-region-stats.py). South Africa also gets the app's
checked official statistics, which take precedence.
"""
import json
import math
from functools import lru_cache

from backend.catalog import COUNTRY_PROFILES, PROVINCIAL_METRICS, REGIONS, ROOT, SEED, read_data
from backend.reference import READABLE, _COUNTRY, _source, find_country

EARTH_RADIUS_KM = 6371.0088
_COUNTRY_NAME = {code: c["name"] for code, c in _COUNTRY.items()}
_PROFILE = {p["code"]: p for p in COUNTRY_PROFILES}
_SEED_SOURCES = {s["id"]: s for s in SEED["sources"]}
_METRIC_SOURCES = {s["id"]: s for s in read_data("provincial-indicators.json")["sources"]}
try:
    WIKIDATA = read_data("region-stats.json")
except FileNotFoundError:
    WIKIDATA = {"countries": {}, "source": {}}


def ring_area_km2(ring):
    """Area of a lon/lat ring on a sphere (Chamberlain and Duquette)."""
    total = 0.0
    for i in range(len(ring)):
        lon1, lat1 = ring[i][:2]
        lon2, lat2 = ring[(i + 1) % len(ring)][:2]
        total += math.radians(lon2 - lon1) * (2 + math.sin(math.radians(lat1)) + math.sin(math.radians(lat2)))
    return abs(total) * EARTH_RADIUS_KM ** 2 / 2


def geometry_area_km2(geometry):
    polygons = [geometry["coordinates"]] if geometry["type"] == "Polygon" else geometry["coordinates"] if geometry["type"] == "MultiPolygon" else []
    return sum(ring_area_km2(p[0]) - sum(ring_area_km2(h) for h in p[1:]) for p in polygons)


@lru_cache(maxsize=64)
def region_areas(code):
    boundary = (_PROFILE.get(code) or {}).get("boundary") or {}
    files = boundary.get("files") or ([boundary["file"]] if boundary.get("file") else [])
    areas = {}
    for file in files:
        data = json.loads((ROOT / "public" / file.lstrip("/")).read_text(encoding="utf-8"))
        for feature in data["features"]:
            entity = feature["properties"].get("entityId")
            if entity and feature.get("geometry"):
                areas[entity] = areas.get(entity, 0) + geometry_area_km2(feature["geometry"])
    return areas


def _cite(source):
    if not source or not source.get("url"):
        return None
    return {"title": source["title"][:240], "url": source["url"], "date": source.get("publishedAt") or source.get("retrievedAt")}


def _south_africa(regions):
    """Census population and the checked provincial statistics, keyed by readable region id."""
    by_slug = {r["id"]: r["entityId"] for r in regions}  # "western-cape" -> "za-western-cape"
    indicators = []
    shapes = json.loads((ROOT / "public/data/za-provinces.geojson").read_text(encoding="utf-8"))["features"]
    census = _cite(_SEED_SOURCES.get("census"))
    props = {f["properties"]["entityId"]: f["properties"] for f in shapes}
    areas = region_areas("ZA")
    for key, name, unit, period, note in (
        ("population2022", "Population, Census 2022", "people", "2022", "Census count"),
        ("population2011", "Population, Census 2011", "people", "2011", "Census count"),
        ("changePercent", "Population change 2011-2022", "%", "2011-2022", "Calculated by the app from the two censuses; use style diverging"),
    ):
        indicators.append({
            "id": "za-" + key.lower(), "name": name, "unit": unit, "period": period, "note": note,
            "values": {READABLE[e]: round(p[key], 1) if key == "changePercent" else p[key] for e, p in props.items() if p.get(key) is not None},
            "sources": [census] if census else [],
        })
    indicators.append({
        "id": "za-density-2022", "name": "People per km², 2022", "unit": "people per km²", "period": "2022",
        "note": "Calculated by the app: Census 2022 population / land area from the reference boundaries",
        "values": {READABLE[e]: round(p["population2022"] / areas[e], 1) for e, p in props.items() if p.get("population2022") and areas.get(e)},
        "sources": [census] if census else [],
    })
    for metric in PROVINCIAL_METRICS:
        values = {READABLE[by_slug[o["regionId"]]]: o["value"] for o in metric["observations"]
                  if o["regionId"] in by_slug and o.get("value") is not None}
        indicators.append({
            "id": metric["id"], "name": metric["name"], "unit": metric["unit"], "period": metric.get("periodLabel") or metric.get("period"),
            "note": (metric.get("definition") or "")[:300],
            "values": values,
            "sources": [s for s in (_cite(_METRIC_SOURCES.get(i)) for i in metric.get("sourceIds", [])) if s],
        })
    return indicators


def _wikidata(code, regions, areas, skip_population=False):
    """Population, density, HDI and life expectancy for any country, with the year of each value."""
    records = WIKIDATA["countries"].get(code, {})
    if not records:
        return []
    source = {"title": "Wikidata · " + _COUNTRY_NAME.get(code, code) + " subdivisions (ISO 3166-2), latest dated statements",
              "url": WIKIDATA["source"].get("url", "https://www.wikidata.org/"), "date": WIKIDATA.get("generatedAt")}
    out = []

    def indicator(key, ident, name, unit, note, transform=lambda e, v: v):
        values, years = {}, set()
        for r in regions:
            rec = records.get(r["entityId"])
            if rec and rec.get(key) is not None:
                value = transform(r["entityId"], rec[key])
                if value is not None:
                    values[READABLE.get(r["entityId"], r["entityId"])] = value
                    years.add(rec.get(key + "Year"))
        if len(values) < 3:
            return
        dated = sorted(y for y in years if y)
        period = (str(dated[0]) if dated[0] == dated[-1] else f"{dated[0]}-{dated[-1]}") if dated else "undated"
        mixed = " Years differ between regions; say so when comparing." if len(dated) > 1 else ""
        out.append({"id": ident, "name": name, "unit": unit, "period": period, "note": note + mixed,
                    "values": values, "sources": [source]})

    if not skip_population:
        indicator("population", "population", "Population", "people",
                  "Latest dated population in Wikidata, usually a census or official estimate.")
        indicator("population", "density", "People per km²", "people per km²",
                  "Calculated by the app: population / land area from the reference boundaries.",
                  lambda e, v: round(v / areas[e], 1) if areas.get(e) else None)
    indicator("hdi", "hdi", "Human Development Index", "0-1", "Subnational HDI (Global Data Lab, via Wikidata).")
    indicator("lifeExpectancy", "life-expectancy", "Life expectancy", "years", "Life expectancy at birth, via Wikidata.")
    return out


def region_stats(query):
    country = find_country(query)
    if not country:
        return {"error": "Unknown country. Use an ISO code such as KE, or the English name."}
    code = country["code"]
    regions = [r for r in REGIONS if r["country"] == code]
    if not regions:
        return {"error": "The app has no first-level regions for this country; use country-level data instead."}
    boundary = (_PROFILE.get(code) or {}).get("boundary") or {}
    areas = region_areas(code)
    boundary_source = _source(boundary.get("sourceId"))
    indicators = [{
        "id": "area", "name": "Land area", "unit": "km²", "period": boundary.get("year") or "",
        "note": "Calculated by the app from the reference boundary shapes; approximate.",
        "values": {READABLE.get(r["entityId"], r["entityId"]): round(areas[r["entityId"]]) for r in regions if areas.get(r["entityId"])},
        "sources": [boundary_source] if boundary_source else [],
    }]
    if code == "ZA":
        indicators += _south_africa(regions)
    indicators += _wikidata(code, regions, areas, skip_population=code == "ZA")
    return {
        "country": code,
        "divisionLabel": boundary.get("divisionLabel"),
        "regions": sorted(({"id": READABLE.get(r["entityId"], r["entityId"]), "name": r["name"],
                            **({"capital": WIKIDATA["countries"].get(code, {}).get(r["entityId"], {}).get("capital")}
                               if WIKIDATA["countries"].get(code, {}).get(r["entityId"], {}).get("capital") else {}),
                            **({"wikidata": "https://www.wikidata.org/wiki/" + WIKIDATA["countries"][code][r["entityId"]]["wikidata"]}
                               if r["entityId"] in WIKIDATA["countries"].get(code, {}) else {})}
                           for r in regions), key=lambda r: r["name"]),
        "indicators": indicators,
        "note": "Values are keyed by area id: use them directly as area values in a heat or diverging layer, with the indicator's unit and sources. "
                "Figures 'calculated by the app' must be described as such. For other regional figures, search national statistics.",
        "sources": [s for i in indicators for s in i["sources"]],
    }
