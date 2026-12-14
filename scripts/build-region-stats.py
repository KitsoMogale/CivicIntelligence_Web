"""Build data/region-stats.json: figures for every country's first-level regions.

Source: Wikidata (CC0). Subdivisions are found by their ISO 3166-2 code and
matched to the app's reference boundaries by that code, or by name where a
boundary has no code. For each figure the most recent dated value is kept,
with its year, so lessons can say how old each number is.

Run from the project root:  backend/.venv/Scripts/python.exe scripts/build-region-stats.py
It makes a handful of requests to the Wikidata Query Service, a few seconds apart.
"""
import json
import subprocess
import sys
import time
import unicodedata
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ENDPOINT = "https://query.wikidata.org/sparql"
USER_AGENT = "CivicIntelligence-learning-app/0.2 (educational map; low volume)"

# One query per figure keeps each result small; only best-ranked statements
# (the ones Wikidata marks as current). ?when is the statement's date, if any.
QUERIES = {
    "items": """SELECT ?item ?iso ?label ?capitalLabel WHERE {
        ?item wdt:P300 ?iso . VALUES ?prefix { %s } FILTER(STRSTARTS(?iso, ?prefix))
        OPTIONAL { ?item rdfs:label ?label FILTER(LANG(?label) = "en") }
        OPTIONAL { ?item wdt:P36 ?capital . ?capital rdfs:label ?capitalLabel FILTER(LANG(?capitalLabel) = "en") }
    }""",
    # Local-language names help match boundaries named in Spanish, Dutch, French...
    "labels": """SELECT ?item ?label WHERE {
        ?item wdt:P300 ?iso . VALUES ?prefix { %s } FILTER(STRSTARTS(?iso, ?prefix))
        { ?item rdfs:label ?label } UNION { ?item skos:altLabel ?label }
        FILTER(LANG(?label) IN ("en", "es", "fr", "pt", "de", "nl", "it", "ar", "ru"))
    }""",
    "population": """SELECT ?item ?value ?when WHERE {
        ?item wdt:P300 ?iso ; p:P1082 ?s . VALUES ?prefix { %s } FILTER(STRSTARTS(?iso, ?prefix)) ?s ps:P1082 ?value ; a wikibase:BestRank .
        OPTIONAL { ?s pq:P585 ?when }
    }""",
    "area": """SELECT ?item ?value WHERE {
        ?item wdt:P300 ?iso ; p:P2046/psn:P2046/wikibase:quantityAmount ?value . VALUES ?prefix { %s } FILTER(STRSTARTS(?iso, ?prefix))
    }""",
    "hdi": """SELECT ?item ?value ?when WHERE {
        ?item wdt:P300 ?iso ; p:P1081 ?s . VALUES ?prefix { %s } FILTER(STRSTARTS(?iso, ?prefix)) ?s ps:P1081 ?value ; a wikibase:BestRank .
        OPTIONAL { ?s pq:P585 ?when }
    }""",
    "life": """SELECT ?item ?value ?when WHERE {
        ?item wdt:P300 ?iso ; p:P2250 ?s . VALUES ?prefix { %s } FILTER(STRSTARTS(?iso, ?prefix)) ?s ps:P2250 ?value ; a wikibase:BestRank .
        OPTIONAL { ?s pq:P585 ?when }
    }""",
}
# Words that name the kind of division, not the place ("Nairobi County" = "Nairobi").
GENERIC = {
    "county", "province", "provincia", "region", "regional", "state", "estado", "governorate", "department",
    "departement", "district", "prefecture", "oblast", "krai", "voivodeship", "canton", "municipality",
    "division", "territory", "republic", "autonomous", "special", "capital", "federal", "of", "the", "de",
    "del", "la", "le", "do", "da", "city", "parish", "island", "islands", "emirate", "zone", "area",
}


def plain(name):
    """A comparable key: no accents, case, punctuation, spaces or generic words."""
    text = unicodedata.normalize("NFKD", str(name)).encode("ascii", "ignore").decode().casefold()
    words = "".join(ch if ch.isalnum() else " " for ch in text).split()
    kept = [w for w in words if w not in GENERIC]
    return "".join(kept or words)


def fetch(name, query):
    """curl keeps to the service's usage policy (identified client, one request at a time)."""
    for attempt in range(4):
        result = subprocess.run(
            ["curl", "-s", "--get", "--max-time", "120", "-A", USER_AGENT,
             "-H", "Accept: application/sparql-results+json", "--data-urlencode", "query=" + query, ENDPOINT],
            capture_output=True, text=True, encoding="utf-8",
        )
        try:
            rows = json.loads(result.stdout)["results"]["bindings"]
            print(f"  {name}: {len(rows)} rows")
            return rows
        except (ValueError, KeyError):
            # A timed-out query streams a partial answer followed by an error.
            print(f"  {name}: incomplete answer ({len(result.stdout)} bytes); waiting")
        time.sleep(30 * (attempt + 1))
    raise SystemExit("Wikidata did not answer " + name)


def qid(uri):
    return uri.rsplit("/", 1)[-1]


def latest(rows):
    """Most recent dated value per item; undated values only when nothing is dated."""
    best = {}
    for r in rows:
        item, value = qid(r["item"]["value"]), float(r["value"]["value"])
        when = r.get("when", {}).get("value", "")[:10]
        current = best.get(item)
        if current is None or (when, value) > (current[1], current[0]):
            best[item] = (value, when)
    return best


def dedupe(countries):
    """A Wikidata item describes one region. When it matched several, keep only an ISO-code
    match; drop name matches (two similar names, like Shanxi and Shaanxi, are ambiguous)."""
    dropped = 0
    for regions in countries.values():
        by_item = {}
        for entity, record in regions.items():
            by_item.setdefault(record["wikidata"], []).append(entity)
        for entities in by_item.values():
            if len(entities) < 2:
                continue
            keep = [e for e in entities if regions[e]["match"] == "iso"][:1]
            for e in entities:
                if e not in keep:
                    del regions[e]
                    dropped += 1
    return dropped


def main():
    if "--dedupe-only" in sys.argv:
        target = ROOT / "data/region-stats.json"
        result = json.loads(target.read_text(encoding="utf-8"))
        dropped = dedupe(result["countries"])
        result["matched"]["ambiguousDropped"] = result["matched"].get("ambiguousDropped", 0) + dropped
        target.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"Dropped {dropped} ambiguous matches")
        return
    print("Querying Wikidata …")
    regions_all = json.loads((ROOT / "data/world-regions.json").read_text(encoding="utf-8")) +         json.loads((ROOT / "data/regions.json").read_text(encoding="utf-8-sig"))
    codes = sorted({r["country"] for r in regions_all})
    chunks = [codes[i:i + 20] for i in range(0, len(codes), 20)]
    data = {name: [] for name in QUERIES}
    for name, query in QUERIES.items():
        for n, chunk in enumerate(chunks, 1):
            prefixes = " ".join('"' + c + '-"' for c in chunk)
            data[name] += fetch(f"{name} {n}/{len(chunks)}", query % prefixes)
            time.sleep(3)
    items = {}
    for r in data["items"]:
        q = qid(r["item"]["value"])
        entry = items.setdefault(q, {"iso": set(), "label": r.get("label", {}).get("value", ""), "capital": ""})
        entry["iso"].add(r["iso"]["value"].upper())
        if r.get("capitalLabel"):
            entry["capital"] = r["capitalLabel"]["value"]
    names = {}
    for r in data["labels"]:
        names.setdefault(qid(r["item"]["value"]), set()).add(r["label"]["value"])
    population, area = latest(data["population"]), latest(data["area"])
    hdi, life = latest(data["hdi"]), latest(data["life"])

    by_iso, by_name, keys = {}, {}, {}
    for q, e in items.items():
        for iso in e["iso"]:
            country = iso.split("-")[0]
            by_iso.setdefault(iso, q)
            for label in {e["label"], *names.get(q, ())}:
                key = plain(label)
                if key:
                    by_name.setdefault((country, key), q)
                    keys.setdefault(country, {}).setdefault(key, set()).add(q)

    def by_containment(country, name):
        """One unambiguous item whose name contains the boundary's name, or the reverse."""
        key = plain(name)
        if len(key) < 5:
            return None
        found = {q for k, qs in keys.get(country, {}).items() if len(k) >= 5 and (key in k or k in key) for q in qs}
        return found.pop() if len(found) == 1 else None

    regions = json.loads((ROOT / "data/world-regions.json").read_text(encoding="utf-8")) + \
        json.loads((ROOT / "data/regions.json").read_text(encoding="utf-8-sig"))
    profiles = {p["code"]: p for p in json.loads((ROOT / "data/country-profiles.json").read_text(encoding="utf-8-sig"))}
    # ISO codes from the boundary shapes, where the publisher included them.
    shape_iso = {}
    for code, profile in profiles.items():
        boundary = profile.get("boundary") or {}
        for file in boundary.get("files") or ([boundary["file"]] if boundary.get("file") else []):
            for f in json.loads((ROOT / "public" / file.lstrip("/")).read_text(encoding="utf-8"))["features"]:
                props = f["properties"]
                iso = (props.get("shapeISO") or props.get("code") or "").upper()
                if props.get("entityId") and "-" in iso:
                    shape_iso[props["entityId"]] = iso

    out, matched_by = {}, {"iso": 0, "name": 0, "none": 0}
    for r in regions:
        entity, country = r["entityId"], r["country"]
        q = by_iso.get(shape_iso.get(entity, "")) if entity in shape_iso else None
        how = "iso" if q else None
        if not q:
            q = by_name.get((country, plain(r["name"]))) or by_containment(country, r["name"])
            how = "name" if q else None
        if not q:
            matched_by["none"] += 1
            continue
        matched_by[how] += 1
        e = items[q]
        record = {"wikidata": q, "iso": sorted(e["iso"])[0], "label": e["label"], "match": how}
        if e["capital"]:
            record["capital"] = e["capital"]
        for key, table, rounding in (("population", population, 0), ("hdi", hdi, 3), ("lifeExpectancy", life, 1)):
            if q in table:
                value, when = table[q]
                record[key] = int(value) if rounding == 0 else round(value, rounding)
                if when:
                    record[key + "Year"] = int(when[:4])
        if q in area:
            record["areaKm2"] = round(area[q][0] / 1e6)
        out.setdefault(country, {})[entity] = record

    matched_by["ambiguousDropped"] = dedupe(out)
    result = {
        "generatedAt": date.today().isoformat(),
        "source": {
            "title": "Wikidata: first-level subdivisions (ISO 3166-2) with population, HDI and life expectancy",
            "url": "https://www.wikidata.org/wiki/Property:P300",
            "license": "CC0 1.0",
            "note": "Community-maintained; each figure keeps the year of its latest dated statement. Years can differ between regions.",
        },
        "matched": matched_by,
        "countries": out,
    }
    target = ROOT / "data/region-stats.json"
    target.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    covered = sum(1 for c in out.values() for v in c.values() if "population" in v)
    print(f"Matched {matched_by}; {covered} regions with population in {len(out)} countries -> {target.name} ({target.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    sys.exit(main())
