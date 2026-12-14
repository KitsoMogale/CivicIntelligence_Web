"""Dated regional statements, never interpolated or filled from national data."""
import math
import httpx
from backend.reference import find_country, READABLE
from backend.region_stats import WIKIDATA

METRICS = {"population": ("P1082", "Population", "people"), "hdi": ("P1081", "Human Development Index", "0-1"), "life-expectancy": ("P2250", "Life expectancy", "years")}
_CACHE = {}


async def region_history(country, metric="population"):
    found = find_country(country)
    if not found or metric not in METRICS:
        return {"error": "Use a known country and population, hdi or life-expectancy"}
    code = found["code"]
    if (code, metric) in _CACHE:
        return _CACHE[(code, metric)]
    records = WIKIDATA.get("countries", {}).get(code, {})
    by_qid = {r["wikidata"]: READABLE.get(ident, ident) for ident, r in records.items() if str(r.get("wikidata", "")).startswith("Q") and str(r["wikidata"])[1:].isdigit()}
    if not by_qid:
        return {"error": "No verified Wikidata region identifiers for this country"}
    prop, name, unit = METRICS[metric]
    query = "SELECT ?item ?value ?date WHERE { VALUES ?item { " + " ".join("wd:" + q for q in by_qid) + " } ?item p:" + prop + " ?statement . ?statement ps:" + prop + " ?value; pq:P585 ?date; wikibase:rank ?rank . FILTER(?rank != wikibase:DeprecatedRank) } ORDER BY ?date LIMIT 6000"
    try:
        async with httpx.AsyncClient(timeout=22, headers={"User-Agent": "CivicIntelligence/0.2 (regional history)", "Accept": "application/sparql-results+json"}) as client:
            response = await client.get("https://query.wikidata.org/sparql", params={"query": query, "format": "json"})
            response.raise_for_status()
            bindings = response.json()["results"]["bindings"]
    except (httpx.HTTPError, ValueError, KeyError):
        return {"error": "Regional history is unavailable right now. Keep unknown years empty; research the national statistics office if needed."}
    years, conflicts = {}, set()
    for row in bindings:
        try:
            ident = by_qid[row["item"]["value"].rsplit("/", 1)[-1]]
            year = row["date"]["value"][:4]
            value = float(row["value"]["value"])
            if not year.isdigit() or not math.isfinite(value) or value < 0:
                continue
            key = (year, ident)
            previous = years.setdefault(year, {}).get(ident)
            if previous is not None and previous != value:
                conflicts.add(key)
            years[year][ident] = value
        except (ValueError, KeyError, TypeError):
            continue
    for year, ident in conflicts:
        years[year].pop(ident, None)
    frames = [{"label": year, "values": [{"id": ident, "value": v} for ident, v in values.items()]} for year, values in sorted(years.items()) if values][-12:]
    result = {"country": code, "metric": metric, "name": name, "unit": unit, "frames": frames, "sources": [{"title": "Wikidata · dated regional " + name.lower() + " statements", "url": "https://www.wikidata.org/wiki/Property:" + prop, "date": None}], "note": "Only dated published statements are returned. Missing observations remain missing. Conflicting values in the same year are omitted. Reference boundaries may differ from historical boundaries; check comparability before describing change."}
    _CACHE[(code, metric)] = result
    return result
