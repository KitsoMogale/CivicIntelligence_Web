"""Build data/trade-reference.json: names and codes for live UN Comtrade lookups.

The trade tool asks the UN Comtrade public API for a country's exports at lesson
time (by partner and by product chapter). This file maps Comtrade's numeric
area codes to the app's ISO country codes and names the 2-digit HS chapters,
so results can be drawn on the map and labelled without another request.

Comtrade keeps historic and alternative areas (Germany before 1991 is 280,
today 276; the USA reports as 842 but also appears as 840). Reporters are the
current entry for each country; partners map every code of a country, so
trade with either code lands on the same map area.

Run from the project root:  backend/.venv/Scripts/python.exe scripts/build-trade-reference.py
"""
import json
import subprocess
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.reference import _COUNTRY  # noqa: E402

USER_AGENT = "CivicIntelligence-learning-app/0.2 (educational map; low volume)"
BASE = "https://comtradeapi.un.org/files/v1/app/reference/"


def get(name):
    result = subprocess.run(["curl", "-s", "-L", "--max-time", "300", "-A", USER_AGENT, BASE + name], capture_output=True)
    if result.returncode or not result.stdout:
        raise SystemExit("Could not download " + name)
    return json.loads(result.stdout.decode("utf-8-sig"))


def current(item):
    return not item.get("isGroup") and not item.get("entryExpiredDate")


def main():
    reporters = {}
    for item in get("Reporters.json").get("results", []):
        iso2 = item.get("reporterCodeIsoAlpha2")
        if iso2 in _COUNTRY and item.get("reporterCode") and current(item):
            reporters.setdefault(iso2, int(item["reporterCode"]))
    partners = {}
    for item in get("partnerAreas.json").get("results", []):
        iso2 = item.get("PartnerCodeIsoAlpha2")
        if iso2 in _COUNTRY and item.get("PartnerCode") and not item.get("isGroup"):
            partners[str(int(item["PartnerCode"]))] = iso2
    chapters = {}
    for item in get("HS.json").get("results", []):
        code = str(item.get("id", ""))
        if len(code) == 2 and code.isdigit():
            text = str(item.get("text", ""))
            # "09 - Coffee, tea, mate and spices" -> "Coffee, tea, mate and spices"
            chapters[code] = text.split(" - ", 1)[-1].strip()[:120]
    result = {
        "generatedAt": date.today().isoformat(),
        "source": {"title": "UN Comtrade reference tables", "url": "https://comtradeplus.un.org/"},
        "reporters": dict(sorted(reporters.items())),
        "partners": dict(sorted(partners.items(), key=lambda kv: int(kv[0]))),
        "hs2": dict(sorted(chapters.items())),
    }
    target = ROOT / "data" / "trade-reference.json"
    target.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(reporters)} reporters, {len(partners)} partner codes, {len(chapters)} HS chapters -> {target.name} ({target.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
