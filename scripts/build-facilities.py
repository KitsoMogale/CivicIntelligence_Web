"""Build data/facilities.json: power stations and airports for every country.

Bundled so "where are the power stations / airports" lessons are instant and
never wait on a busy map server:
  - power: WRI Global Power Plant Database v1.3 (CC BY 4.0), the 60 largest
    stations per country, with fuel, capacity and first year of operation.
  - airport: OurAirports (public domain), large and medium airports with
    scheduled flights, up to 40 per country.

Run from the project root:  backend/.venv/Scripts/python.exe scripts/build-facilities.py
It downloads the two datasets once (about 17 MB).
"""
import csv
import io
import json
import subprocess
import sys
import zipfile
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.reference import _COUNTRY, _ISO3  # noqa: E402

USER_AGENT = "CivicIntelligence-learning-app/0.2 (educational map; low volume)"
GPPD = "https://wri-dataportal-prod.s3.amazonaws.com/manual/global_power_plant_database_v_1_3.zip"
GPPD_PAGE = "https://datasets.wri.org/dataset/globalpowerplantdatabase"
AIRPORTS = "https://davidmegginson.github.io/ourairports-data/airports.csv"
FUEL = {"Coal": "coal", "Gas": "gas", "Oil": "gas", "Petcoke": "gas", "Hydro": "hydro", "Nuclear": "nuclear",
        "Solar": "solar", "Wind": "wind", "Geothermal": "power", "Biomass": "power", "Waste": "power",
        "Wave and Tidal": "hydro", "Storage": "power", "Cogeneration": "power", "Other": "power"}


def download(url):
    result = subprocess.run(["curl", "-s", "-L", "--max-time", "300", "-A", USER_AGENT, url], capture_output=True)
    if result.returncode or not result.stdout:
        raise SystemExit("Could not download " + url)
    return result.stdout


def power():
    with zipfile.ZipFile(io.BytesIO(download(GPPD))) as archive:
        name = next(n for n in archive.namelist() if n.endswith("global_power_plant_database.csv"))
        rows = list(csv.DictReader(io.StringIO(archive.read(name).decode("utf-8"))))
    by_country = {}
    for r in rows:
        code = _ISO3.get(r["country"])
        try:
            mw = float(r["capacity_mw"] or 0)
            lat, lon = float(r["latitude"]), float(r["longitude"])
        except ValueError:
            continue
        if not code or mw <= 0:
            continue
        year = r.get("commissioning_year") or ""
        by_country.setdefault(code, []).append({
            "name": r["name"][:120], "longitude": round(lon, 4), "latitude": round(lat, 4),
            "category": FUEL.get(r["primary_fuel"], "power"), "fuel": r["primary_fuel"], "valueMW": round(mw, 1),
            **({"since": int(float(year))} if year else {}),
            "owner": (r.get("owner") or "")[:80],
            "sourceUrl": r["url"] if (r.get("url") or "").startswith("http") else GPPD_PAGE,
        })
    out = {}
    for code, plants in by_country.items():
        plants.sort(key=lambda p: -p["valueMW"])
        out[code] = {"total": len(plants), "items": plants[:60]}
    print(f"  power: {sum(len(v['items']) for v in out.values())} stations in {len(out)} countries")
    return out


def airports():
    rows = csv.DictReader(io.StringIO(download(AIRPORTS).decode("utf-8")))
    by_country = {}
    for r in rows:
        if r["type"] not in ("large_airport", "medium_airport") or r["scheduled_service"] != "yes":
            continue
        code = r["iso_country"]
        if code not in _COUNTRY:
            continue
        by_country.setdefault(code, []).append({
            "name": r["name"][:120], "longitude": round(float(r["longitude_deg"]), 4), "latitude": round(float(r["latitude_deg"]), 4),
            "category": "airport", "size": "large" if r["type"] == "large_airport" else "medium",
            "iata": r["iata_code"], "city": r["municipality"][:80],
            "sourceUrl": f"https://ourairports.com/airports/{r['ident']}/",
        })
    out = {}
    for code, items in by_country.items():
        items.sort(key=lambda a: (a["size"] != "large", a["name"]))
        out[code] = {"total": len(items), "items": items[:40]}
    print(f"  airports: {sum(len(v['items']) for v in out.values())} in {len(out)} countries")
    return out


def main():
    result = {
        "generatedAt": date.today().isoformat(),
        "sources": {
            "power": {"title": "WRI Global Power Plant Database v1.3", "url": GPPD_PAGE, "licence": "CC BY 4.0"},
            "airport": {"title": "OurAirports", "url": "https://ourairports.com/data/", "licence": "Public domain"},
        },
        "kinds": {"power": power(), "airport": airports()},
    }
    target = ROOT / "data" / "facilities.json"
    target.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"-> {target.name} ({target.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
