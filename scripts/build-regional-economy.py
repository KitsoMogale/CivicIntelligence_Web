"""Build data/regional-economy.json: the economy of every country's regions.

Bundled so a lesson can map where output is produced, per person and by sector,
without the AI typing numbers:
  - DOSE V2.11 (Wenz et al. 2023, Scientific Data; CC BY 4.0; Zenodo 16313760):
    reported gross regional product (GRP) for about 1,660 regions in 83
    countries, with population, GRP per person in US dollars, the split into
    agriculture, manufacturing and services, and constant-2015-dollar series.
  - Kummu et al. 2025 (Scientific Data 12:178; CC BY 4.0; Zenodo 18429133):
    GDP per person (PPP) for the regions of 89 countries. Only the years the
    country's statistics office reported are kept; extrapolated years are not.

Regions are matched to the app's reference boundaries by name. Values are keyed
by the readable area IDs the AI uses (such as "ke-nairobi").

Run from the project root:  backend/.venv/Scripts/python.exe scripts/build-regional-economy.py
Optional: --dose FILE --kummu FILE --kummu-meta FILE to use local copies.
"""
import argparse
import csv
import difflib
import io
import json
import subprocess
import sys
import unicodedata
from collections import defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.catalog import REGIONS  # noqa: E402
from backend.reference import READABLE, _ISO3  # noqa: E402

USER_AGENT = "CivicIntelligence-learning-app/0.2 (educational map; low volume)"
DOSE_URL = "https://zenodo.org/api/records/16313760/files/DOSE_V2.11.csv/content"
KUMMU_URL = "https://zenodo.org/api/records/18429133/files/tabulated_adm1_gdp_perCapita.csv/content"
KUMMU_META_URL = "https://zenodo.org/api/records/18429133/files/adm1_metaData.csv/content"
GENERIC = {
    "county", "province", "provincia", "region", "regional", "state", "estado", "governorate", "department",
    "departement", "district", "prefecture", "oblast", "krai", "voivodeship", "canton", "municipality",
    "division", "territory", "republic", "autonomous", "special", "capital", "federal", "of", "the", "de",
    "del", "la", "le", "do", "da", "city", "parish", "island", "islands", "emirate", "zone", "area", "and",
    "metropolitan", "metro", "national", "region", "community", "comunidad", "land", "lander",
}
MAX_FRAMES = 6


def plain(name):
    """A comparable key: no accents, case, punctuation, spaces or generic words."""
    text = unicodedata.normalize("NFKD", str(name)).encode("ascii", "ignore").decode().casefold()
    words = "".join(ch if ch.isalnum() else " " for ch in text).split()
    kept = [w for w in words if w not in GENERIC]
    return "".join(kept or words)


def number(value):
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    return v if v == v and v not in (float("inf"), float("-inf")) else None


def download(url):
    result = subprocess.run(["curl", "-s", "-L", "--max-time", "600", "-A", USER_AGENT, url], capture_output=True)
    if result.returncode or not result.stdout:
        raise SystemExit("Could not download " + url)
    return result.stdout.decode("utf-8", errors="replace")


def read(path, url):
    return Path(path).read_text(encoding="utf-8", errors="replace") if path else download(url)


class Matcher:
    """Region names to the app's boundary IDs, one country at a time."""

    def __init__(self):
        self.by_country = defaultdict(dict)
        self.keys = defaultdict(list)
        for r in REGIONS:
            key = plain(r["name"])
            self.by_country[r["country"]].setdefault(key, []).append(r["entityId"])
            self.keys[r["country"]].append((key, r["entityId"]))

    def find(self, country, name):
        key = plain(name)
        if not key:
            return None
        exact = self.by_country[country].get(key, [])
        if len(exact) == 1:
            return exact[0]
        # "Nairobi City" vs "Nairobi", "Tharaka-Nithi" vs "Tharaka": one name inside the other, if unique.
        near = {entity for k, entity in self.keys[country]
                if len(k) >= 4 and len(key) >= 4 and (k in key or key in k)}
        if len(near) == 1:
            return next(iter(near))
        # Spelling variants ("Addis Abeba" / "Addis Ababa"): only a clear single winner.
        scored = sorted(((difflib.SequenceMatcher(None, key, k).ratio(), entity) for k, entity in self.keys[country]),
                        reverse=True)
        if scored and scored[0][0] >= 0.84 and (len(scored) == 1 or scored[1][0] <= scored[0][0] - 0.08):
            return scored[0][1]
        return None


def readable(entity):
    return READABLE.get(entity, entity)


def pick_frames(years, latest):
    """Up to MAX_FRAMES years from the last 30, evenly spread, always ending with the latest."""
    years = sorted(y for y in years if latest - 30 <= y <= latest)
    if len(years) <= MAX_FRAMES:
        return years
    step = (len(years) - 1) / (MAX_FRAMES - 1)
    return sorted({years[round(i * step)] for i in range(MAX_FRAMES)} | {latest})


def build_dose(text, matcher):
    rows = list(csv.DictReader(io.StringIO(text)))
    by_country = defaultdict(lambda: defaultdict(dict))  # code -> region -> year -> row
    names = {}
    for r in rows:
        code = _ISO3.get(r["GID_0"])
        if not code:
            continue
        year = int(float(r["year"]))
        by_country[code][r["GID_1"] or r["region"]][year] = r
        names[(code, r["GID_1"] or r["region"])] = r["region"]
    out, stats = {}, {"countries": 0, "regions": 0, "unmatched": 0}
    for code, regions in by_country.items():
        ids = {}
        for key in regions:
            entity = matcher.find(code, names[(code, key)])
            if entity:
                ids[key] = readable(entity)
            else:
                stats["unmatched"] += 1
        if len(set(ids.values())) != len(ids):  # two source regions on one boundary: keep neither
            counts = defaultdict(int)
            for v in ids.values():
                counts[v] += 1
            ids = {k: v for k, v in ids.items() if counts[v] == 1}
        if len(ids) < 3:
            continue
        # The latest year that most matched regions report.
        coverage = defaultdict(int)
        for key in ids:
            for year, r in regions[key].items():
                if number(r["grp_pc_usd"]) is not None:
                    coverage[year] += 1
        good = [y for y, n in coverage.items() if n >= max(3, 0.6 * len(ids))]
        if not good:
            continue
        latest = max(good)
        # A series can change source or definition ("StructChange", a new DOSE version): years
        # before the last break are not comparable with the latest, so frames start there.
        version = next((regions[k][latest]["version"] for k in ids if latest in regions[k]), None)
        breaks = [y for k in ids for y, r in regions[k].items()
                  if y <= latest and (number(r.get("StructChange")) or 0) > 0]
        start = max(breaks) if breaks else min(good)
        good = [y for y in good if y >= start and all(regions[k][y]["version"] == version
                                                      for k in ids if y in regions[k])]
        current = {}
        for key, area in ids.items():
            r = regions[key].get(latest)
            if not r:
                continue
            pc, pop = number(r["grp_pc_usd"]), number(r["pop"])
            if pc is None:
                continue
            entry = {"grpPc": round(pc, 1)}
            if pop:
                entry["pop"] = round(pop)
                entry["grp"] = round(pc * pop)
            shares = {s: number(r[s + "_grp_pc_usd"]) for s in ("ag", "man", "serv")}
            total = sum(v for v in shares.values() if v is not None)
            # Reported sectors do not always add up to the total: give each as a share of the three.
            if all(v is not None and v >= 0 for v in shares.values()) and total > 0:
                for s, v in shares.items():
                    entry[s] = round(100 * v / total, 1)
            current[area] = entry
        frames = {}
        for year in pick_frames(good, latest):
            values = {area: round(number(regions[key][year]["grp_pc_usd_2015"]), 1)
                      for key, area in ids.items()
                      if year in regions[key] and number(regions[key][year]["grp_pc_usd_2015"]) is not None}
            if len(values) >= 3:
                frames[str(year)] = values
        out[code] = {"year": latest, "regions": current, "frames": frames if len(frames) >= 2 else {},
                     "matched": len(ids), "of": len(regions)}
        stats["countries"] += 1
        stats["regions"] += len(current)
    return out, stats


def reported_years(text):
    """'2013-2017' or '1990, 2001, 2009-2018' -> set of years; NA -> empty."""
    years = set()
    for part in str(text or "").split(","):
        part = part.strip()
        if "-" in part:
            a, b = part.split("-", 1)
            if a.strip().isdigit() and b.strip().isdigit():
                years.update(range(int(a), int(b) + 1))
        elif part.isdigit():
            years.add(int(part))
    return years


def build_kummu(text, meta_text, matcher):
    rows = list(csv.DictReader(io.StringIO(text)))
    meta = {r["iso3"]: r for r in csv.DictReader(io.StringIO(meta_text))}
    by_country = defaultdict(list)
    for r in rows:
        by_country[r["iso3"]].append(r)
    out, stats = {}, {"countries": 0, "regions": 0, "unmatched": 0}
    for iso3, items in by_country.items():
        code = _ISO3.get(iso3)
        if not code or len(items) < 3:
            continue
        reported = reported_years((meta.get(iso3) or {}).get("YearRanges"))
        years = sorted(y for y in reported if str(y) in items[0])
        if not years:
            continue
        ids = {}
        for r in items:
            entity = matcher.find(code, r["Subnat"])
            if entity:
                ids[r["Subnat"]] = readable(entity)
            else:
                stats["unmatched"] += 1
        counts = defaultdict(int)
        for v in ids.values():
            counts[v] += 1
        ids = {k: v for k, v in ids.items() if counts[v] == 1}
        if len(ids) < 3:
            continue
        latest = years[-1]
        values = {ids[r["Subnat"]]: round(number(r[str(latest)])) for r in items
                  if r["Subnat"] in ids and number(r[str(latest)]) is not None}
        frames = {}
        for year in pick_frames(years, latest):
            frame = {ids[r["Subnat"]]: round(number(r[str(year)])) for r in items
                     if r["Subnat"] in ids and number(r[str(year)]) is not None}
            if len(frame) >= 3:
                frames[str(year)] = frame
        source = (meta.get(iso3) or {})
        official = next((source.get(k) for k in ("Source_3", "Source_2", "Source_1")
                         if source.get(k) not in (None, "", "NA", "historical")), "")
        out[code] = {"year": latest, "regions": values, "frames": frames if len(frames) >= 2 else {},
                     "reportedBy": official[:120], "matched": len(ids), "of": len(items)}
        stats["countries"] += 1
        stats["regions"] += len(values)
    return out, stats


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dose")
    parser.add_argument("--kummu")
    parser.add_argument("--kummu-meta")
    args = parser.parse_args()
    matcher = Matcher()
    print("DOSE")
    dose, dose_stats = build_dose(read(args.dose, DOSE_URL), matcher)
    print("  ", dose_stats)
    print("Kummu et al.")
    kummu, kummu_stats = build_kummu(read(args.kummu, KUMMU_URL), read(args.kummu_meta, KUMMU_META_URL), matcher)
    print("  ", kummu_stats)
    countries = {}
    for code in sorted(set(dose) | set(kummu)):
        countries[code] = {**({"dose": dose[code]} if code in dose else {}),
                           **({"kummu": kummu[code]} if code in kummu else {})}
    result = {
        "generatedAt": date.today().isoformat(),
        "sources": {
            "dose": {"title": "DOSE V2.11 · Global dataset of reported sub-national economic output (Wenz et al. 2023)",
                     "url": "https://zenodo.org/records/16313760", "licence": "CC BY 4.0"},
            "kummu": {"title": "Kummu et al. 2025 · GDP per capita (PPP) for sub-national regions",
                      "url": "https://zenodo.org/records/18429133", "licence": "CC BY 4.0"},
        },
        "countries": countries,
    }
    target = ROOT / "data" / "regional-economy.json"
    target.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(countries)} countries -> {target.name} ({target.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
