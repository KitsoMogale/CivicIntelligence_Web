"""Write scripts/fixtures/storyboard-lesson.ndjson: a compiled five-scene lesson for the browser test.

The scenes come from the real scene compiler and the bundled Kenya data, and
are sent as separate "lesson" parts, like a streamed answer. No AI is called.
Kenya's railways and stations go through the real find_features with rows saved
from OpenStreetMap (scripts/fixtures/kenya-railways-osm.json), so nothing is fetched.
Run from the project root:  backend/.venv/Scripts/python.exe scripts/make-storyboard-fixture.py
"""
import asyncio
import copy
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend import features  # noqa: E402
from backend.datasets import DatasetStore, data_pack, register_tool_result  # noqa: E402
from backend.patterns import LessonCompiler  # noqa: E402
from backend.scene_checks import lesson_report  # noqa: E402
from backend.teacher import apply_command  # noqa: E402

EMPTY = {"layers": [], "components": [], "tour": {"steps": [], "current": -1}, "hidden": [], "categoryFilters": [],
         "selection": {"source": None, "element": None}, "focus": {"ids": [], "version": 0}, "mapView": None}


def scene(ident, title, pattern, data, beats, focus=(), drawings=()):
    """beats: (text, cue, targets) or (text, cue, targets, moves)."""
    return {"id": ident, "title": title, "chapter": "", "pattern": pattern, "claim": title, "data": data, "focus": list(focus),
            "beats": [{"text": b[0], "cue": b[1], "targets": list(b[2]), "moves": list(b[3]) if len(b) > 3 else []} for b in beats],
            "drawings": list(drawings), "detail": "", "sources": [], "check": "", "palette": "auto", "basemap": "auto", "years": [],
            "number": None}


def move(do, targets=(), to="", text="", km=None):
    return {"do": do, "targets": list(targets), "to": to, "text": text, "km": km}


SCENES = [
    scene("where-output", "Where output is produced", "concentration", ["ke-gdp"], [
        ("Counties are shaded by their economic output.", "overview", []),
        ("Nairobi alone produces about a fifth of it.", "number", ["ke-nairobi"]),
        ("Nakuru and Kiambu come next.", "top", [])], ["ke-nairobi"]),
    scene("output-over-time", "Output per person over time", "change", ["ke-gdp-per-person-trend"], [
        ("Watch output per person change from 2013 to 2017.", "change", [])]),
    scene("from-farm-to-port", "From the highlands to the port", "value_chain", ["ke-cities"], [
        ("Goods travel from Nakuru through Nairobi to the port of Mombasa.", "travel", ["nakuru", "nairobi", "mombasa"])],
          ["nakuru", "nairobi", "mombasa"]),
    # The teacher's pen: a region's name, a drawn arrow that traces itself, distance rings, a measured line, and
    # what lies within reach.
    scene("drawn-on-the-map", "Drawn on the map", "places", ["ke-cities"], [
        ("The Rift Valley runs through the west of the country.", "overview", [],
         [move("wide", ["nairobi"]), move("region", ["ke-nakuru"], text="Rift Valley")]),
        ("Goods go by rail from Nakuru through Nairobi to the port.", "pause", [],
         [move("trace", ["to-the-port"]), move("measure", ["nairobi"], "mombasa", "Nairobi to the port")]),
        ("Several large towns lie within 150 km of Nairobi.", "pause", [],
         [move("within", ["nairobi"], km=150), move("nearest", ["mombasa"])])],
          ["nakuru", "nairobi", "mombasa"], drawings=[
              {"id": "to-the-port", "kind": "arrow", "through": ["nakuru", "nairobi", "mombasa"], "km": None,
               "label": "Goods by rail to the port", "style": "solid", "color": "orange"},
              {"id": "around-nairobi", "kind": "rings", "through": ["nairobi"], "km": 150, "label": "From Nairobi",
               "style": "solid", "color": "auto"}]),
    # Real things found by kind: railways in the look of their status (planned dashed, disused grey) and stations.
    scene("kenya-railways", "Kenya's railways", "route", ["osm-railway-rail-ke"], [
        ("The standard gauge railway runs from Mombasa to Nairobi.", "trace", ["mombasa-nairobi-standard-gauge-railway"]),
        ("Beyond Naivasha, its extension towards Kisumu is only planned.", "focus", ["sgr-naivasha-kisumu-phase-2b"]),
        ("The old branch to Nyahururu is disused.", "focus", ["gilgil-nyahururu-mgr"])],
          ["mombasa-nairobi-standard-gauge-railway"]),
]
RAILWAYS = {"kinds": ["railway", "rail-station"], "near": "", "km": None, "bounds": [], "country": "KE", "name": "",
            "status": "any", "limit": 16}


def railways(store, shapes):
    """Kenya's railways and stations through the real find_features, answered from saved OpenStreetMap rows."""
    saved = json.loads((ROOT / "scripts" / "fixtures" / "kenya-railways-osm.json").read_text(encoding="utf-8"))

    async def answer(client, sql):
        return saved["lines"] if "FROM postpass_line" in sql else saved["points"]
    features._postpass = answer
    result = asyncio.run(features.find_features(RAILWAYS, None, store, shapes, "KE"))
    return register_tool_result("find_features", RAILWAYS, result, store, "KE")[0]["id"]


def main():
    store, shapes = DatasetStore(), {}
    data_pack("KE", store)
    assert railways(store, shapes) == "osm-railway-rail-ke"
    known = {s["url"] for d in store.items.values() for s in d.get("sources", [])}
    known |= {i["sourceUrl"] for d in store.items.values() for i in d.get("items", [])}
    compiler = LessonCompiler(store, shapes, "KE", known)
    doc, events, everything = copy.deepcopy(EMPTY), [{"type": "delta", "text": "Kenya's output is concentrated in a few counties."}], []
    for s in SCENES:
        commands, _ = compiler.compile(s)
        batch = commands + compiler.finish("Kenya's economy")
        for command in batch:
            doc = apply_command(doc, command, known, [])
        events.append({"type": "lesson", "commands": batch})
        everything += batch
    events.append({"type": "done", "commands": everything, "actions": [], "sourceIds": [], "sources": [], "citations": [],
                   "revision": 0, "engine": "fixture", "quality": lesson_report(doc, compiler.sections)})
    target = ROOT / "scripts" / "fixtures" / "storyboard-lesson.ndjson"
    target.parent.mkdir(exist_ok=True)
    target.write_text("\n".join(json.dumps(e, ensure_ascii=False) for e in events) + "\n", encoding="utf-8")
    print(f"{len(SCENES)} scenes -> {target.relative_to(ROOT)} ({target.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
