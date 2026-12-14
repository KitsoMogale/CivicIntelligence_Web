"""Benchmark: run real questions through the AI teacher and measure what the learner sees.

Uses the live AI (your OpenAI key from .env.local; each lesson costs real tokens).
For every question it records the answer (NDJSON), then reports per lesson:
scenes, scenes with data on the map, empty-map scenes, scenes with motion,
effects used, distinct camera views, time to the first scene and in total.
With --screens BASE_URL it also replays the lessons in the app and writes a
contact sheet of every scene (scripts/lesson-replay.mjs).

Run from the project root:
  backend/.venv/Scripts/python.exe scripts/lesson-benchmark.py OUT_DIR [--limit N] [--only SLUG]
      [--depth DEPTH] [--pipeline storyboard|legacy] [--screens http://127.0.0.1:3100]
"""
import argparse
import asyncio
import json
import os
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
QUESTIONS = [
    ("kenya-gdp", "KE", "Kenya", "deep", "Explain Kenya's GDP"),
    ("joburg-water", "ZA", "South Africa", "deep", "Explain Johannesburg's water system: where supply comes from, where the pipes run, who is responsible, and the technical and financial picture."),
    ("nigeria-oil", "NG", "Nigeria", "standard", "How important is oil to Nigeria's economy, and where is it produced?"),
    ("brazil-amazon", "BR", "Brazil", "standard", "Explain deforestation in Brazil's Amazon"),
    ("india-monsoon", "IN", "India", "standard", "How does the monsoon shape farming in India?"),
    ("japan-ageing", "JP", "Japan", "standard", "Where is Japan's population ageing fastest, and why does it matter?"),
    ("germany-states", "DE", "Germany", "standard", "How do Germany's federal states differ economically?"),
    ("egypt-nile", "EG", "Egypt", "standard", "Why does almost everyone in Egypt live along the Nile?"),
    ("chile-copper", "CL", "Chile", "standard", "Explain copper mining in Chile"),
    ("indonesia-islands", "ID", "Indonesia", "standard", "How is Indonesia's population spread across its islands?"),
    ("south-africa-power", "ZA", "South Africa", "standard", "Where does South Africa's electricity come from?"),
    ("bangladesh-garments", "BD", "Bangladesh", "standard", "How did garments become Bangladesh's main export?"),
    ("usa-regions", "US", "United States", "standard", "How do incomes differ across US states?"),
]
EMPTY = {"layers": [], "components": [], "tour": {"steps": [], "current": -1}, "hidden": [], "categoryFilters": [],
         "selection": {"source": None, "element": None}, "focus": {"ids": [], "version": 0}, "mapView": None}


def load_env():
    env = ROOT / ".env.local"
    if env.exists():
        for line in env.read_text().splitlines():
            if "=" in line and not line.startswith("#"):
                key, value = line.split("=", 1)
                os.environ.setdefault(key.strip(), value.strip().strip('"'))


def measure(events):
    """Measures from a recorded answer, for either pipeline."""
    from backend.scene_checks import lesson_report
    done = events[-1]
    if done.get("type") != "done":
        return {"error": done.get("message", "no answer")}
    layers = {}
    for c in done.get("commands", []):
        if c["type"] == "set_layer":
            layers[c["layer"]["id"]] = c["layer"]
        if c["type"] == "clear_board":
            layers = {}
    intel = [c for c in done.get("commands", []) if c["type"] == "set_intelligence"]
    sections = intel[-1]["intelligence"]["tour"]["sections"] if intel and intel[-1]["intelligence"].get("tour") else []
    patterns = dict(zip([x["id"] for x in sections], done.get("stats", {}).get("patterns") or []))
    report = lesson_report({"layers": list(layers.values())}, sections, patterns)
    first = next((e["_t"] for e in events if e["type"] == "lesson"), None)
    return {**report["metrics"], "firstScene": first, "total": events[-1].get("_t"), "issues": report["issues"][:6],
            "stats": done.get("stats", {})}


async def run(question, depth, out):
    from backend.teacher import teach
    slug, code, name, default_depth, message = question
    payload = {"message": message, "history": [], "context": {"country": code, "countryName": name, "depth": depth or default_depth},
               "canvas": json.loads(json.dumps(EMPTY)), "canvasActive": True, "revision": 0}
    started, events = time.monotonic(), []
    async for event in teach(payload):
        events.append({**event, "_t": round(time.monotonic() - started, 1)})
    path = out / f"{slug}.ndjson"
    path.write_text("\n".join(json.dumps(e, ensure_ascii=False) for e in events) + "\n", encoding="utf-8")
    return path, measure(events)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("out")
    parser.add_argument("--limit", type=int, default=len(QUESTIONS))
    parser.add_argument("--only")
    parser.add_argument("--depth")
    parser.add_argument("--pipeline", choices=["storyboard", "legacy"], default="storyboard")
    parser.add_argument("--screens")
    args = parser.parse_args()
    load_env()
    os.environ["LESSON_PIPELINE"] = args.pipeline
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    chosen = [q for q in QUESTIONS if not args.only or q[0] == args.only][:args.limit]
    results, files = {}, []
    for question in chosen:
        print(f"{question[0]}: {question[4]}", flush=True)
        try:
            # A stalled question must not hold up the rest (lessons themselves stop at 230 s).
            path, metrics = asyncio.run(asyncio.wait_for(run(question, args.depth, out), 1400))
        except TimeoutError:
            print("    stalled: no answer after 330 s", flush=True)
            results[question[0]] = {"error": "stalled: no answer after 330 s"}
            continue
        files.append(str(path))
        results[question[0]] = metrics
        print("   ", json.dumps({k: metrics.get(k) for k in ("scenes", "mapDataShare", "emptyMapScenes", "animatedScenes", "views",
                                                           "firstScene", "total", "error")}), flush=True)
    (out / "summary.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    # Animated: scenes where the data itself moves (time-lapse, flows, traced route, journey).
    # Views: distinct camera positions across all parts. Patterns: distinct scene patterns used.
    lines = ["| Lesson | Scenes | Patterns | Map data | Empty maps | Animated | Effects | Views | First scene (s) | Total (s) |",
             "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
    for slug, m in results.items():
        if "error" in m:
            lines.append(f"| {slug} | error: {m['error'][:60]} | | | | | | | | |")
        else:
            patterns = len({x for x in m["stats"].get("patterns") or [] if x}) or "-"
            lines.append(f"| {slug} | {m['scenes']} | {patterns} | {m['mapDataShare']:.0%} | {m['emptyMapScenes']} | {m['animatedScenes']} | "
                         f"{', '.join(e.split('.')[-1] for e in m['effects']) or '-'} | {m['views']} | {m['firstScene']} | {m['total']} |")
    (out / "summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))
    if args.screens:
        subprocess.run(["node", "scripts/lesson-replay.mjs", args.screens, str(out / "screens"), *files], cwd=ROOT, check=False)


if __name__ == "__main__":
    main()
