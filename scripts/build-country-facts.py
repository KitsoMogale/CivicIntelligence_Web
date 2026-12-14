"""Build data/country-facts.json: national figures and the biggest cities of every country.

Bundled so a lesson starts with them in its context and never waits on a
lookup for the basics:
  - figures: the latest published value of each indicator in the app's World
    Bank catalogue (backend/reference.py WORLD_BANK), with its year. CC BY 4.0.
  - cities: the country's biggest cities with coordinates and population, plus
    the capital, from GeoNames cities15000. CC BY 4.0.

Run from the project root:  backend/.venv/Scripts/python.exe scripts/build-country-facts.py
It makes one World Bank request per indicator and one GeoNames download.
"""
import csv
import io
import json
import subprocess
import sys
import tempfile
import time
import zipfile
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.reference import _COUNTRY, _ISO3, WORLD_BANK  # noqa: E402

USER_AGENT = "CivicIntelligence-learning-app/0.2 (educational map; low volume)"
GEONAMES = "https://download.geonames.org/export/dump/cities15000.zip"
CITIES_PER_COUNTRY = 25
MIN_POPULATION = 50000  # below this only while a country has fewer than 5 cities


def curl(url, binary=False):
    for attempt in range(4):
        result = subprocess.run(["curl", "-s", "-L", "--max-time", "180", "-A", USER_AGENT, url], capture_output=True)
        if result.returncode == 0 and result.stdout:
            return result.stdout if binary else result.stdout.decode("utf-8")
        print(f"  no answer from {url[:80]}; retrying")
        time.sleep(10 * (attempt + 1))
    raise SystemExit("No answer from " + url)


def world_bank():
    figures = {}
    for code, (name, unit) in WORLD_BANK.items():
        body = json.loads(curl(f"https://api.worldbank.org/v2/country/all/indicator/{code}?format=json&date=2010:2025&per_page=20000"))
        rows = body[1] if isinstance(body, list) and len(body) > 1 and isinstance(body[1], list) else []
        latest = {}
        for row in rows:
            country = _ISO3.get(row.get("countryiso3code"))
            if country and row.get("value") is not None:
                year = int(row["date"])
                if year > latest.get(country, (0, None))[0]:
                    latest[country] = (year, row["value"])
        for country, (year, value) in latest.items():
            figures.setdefault(country, {})[code] = [round(value, 4 if abs(value) < 100 else 1), year]
        print(f"  {code}: {len(latest)} countries")
        time.sleep(0.5)
    return figures


def cities():
    raw = curl(GEONAMES, binary=True)
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        text = archive.read("cities15000.txt").decode("utf-8")
    by_country, dropped = {}, {"district": 0, "doubtful": 0}
    for row in csv.reader(io.StringIO(text), delimiter="\t", quoting=csv.QUOTE_NONE):
        geoname_id, name, _ascii, alternates, lat, lon, _cls, feature, country = row[:9]
        population = int(row[14] or 0)
        if country not in _COUNTRY or not population or feature == "PPLX":  # PPLX: a section of a city
            continue
        seat = feature in ("PPLC", "PPLA")  # the capital, or the seat of a first-level region
        # A large place that is not a seat and has almost no other names is usually a bad entry.
        if not seat and population >= 300000 and len([a for a in alternates.split(",") if a]) < 3:
            dropped["doubtful"] += 1
            continue
        by_country.setdefault(country, []).append({
            "name": name, "longitude": round(float(lon), 4), "latitude": round(float(lat), 4),
            "population": population, "id": int(geoname_id), **({"capital": True} if feature == "PPLC" else {}),
            "_seat": seat,
        })
    out = {}
    for country, rows in by_country.items():
        rows.sort(key=lambda r: -r["population"])
        keep = []
        for r in rows:
            if len(keep) >= CITIES_PER_COUNTRY or (len(keep) >= 5 and r["population"] < MIN_POPULATION):
                break
            # A district or suburb of a bigger city that is already listed (Soweto, Gulshan...).
            if any(k["name"] == r["name"] for k in keep) or (not r["_seat"] and any(distance_km(r, k) < 10 for k in keep)):
                dropped["district"] += 1
                continue
            keep.append(r)
        keep += [r for r in rows if r.get("capital") and r not in keep]
        out[country] = [{k: v for k, v in r.items() if k != "_seat"} for r in keep]
    print(f"  cities: {sum(len(v) for v in out.values())} in {len(out)} countries; left out {dropped}")
    return out


def distance_km(a, b):
    import math
    p1, p2 = math.radians(a["latitude"]), math.radians(b["latitude"])
    dp, dl = p2 - p1, math.radians(b["longitude"] - a["longitude"])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


def main():
    print("World Bank")
    figures = world_bank()
    print("GeoNames")
    places = cities()
    result = {
        "generatedAt": date.today().isoformat(),
        "sources": {
            "worldBank": {"title": "World Bank · World Development Indicators", "url": "https://databank.worldbank.org/source/world-development-indicators", "licence": "CC BY 4.0"},
            "geonames": {"title": "GeoNames · cities with at least 15,000 people", "url": "https://www.geonames.org/", "licence": "CC BY 4.0"},
        },
        "indicators": {code: {"name": name, "unit": unit} for code, (name, unit) in WORLD_BANK.items()},
        "countries": {code: {"figures": figures.get(code, {}), "cities": places.get(code, [])}
                      for code in sorted(_COUNTRY) if figures.get(code) or places.get(code)},
    }
    target = ROOT / "data" / "country-facts.json"
    target.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(result['countries'])} countries -> {target.name} ({target.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
