"""Write scripts/fixtures/storyboard-lesson.ndjson: a compiled three-scene lesson for the browser test.

The scenes come from the real scene compiler and the bundled Kenya data, and
are sent as separate "lesson" parts, like a streamed answer. No AI is called.
Run from the project root:  backend/.venv/Scripts/python.exe scripts/make-storyboard-fixture.py
"""
import copy
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.datasets import DatasetStore, data_pack  # noqa: E402
from backend.patterns import LessonCompiler  # noqa: E402
from backend.scene_checks import lesson_report  # noqa: E402
from backend.teacher import apply_command  # noqa: E402

EMPTY = {"layers": [], "components": [], "tour": {"steps": [], "current": -1}, "hidden": [], "categoryFilters": [],
         "selection": {"source": None, "element": None}, "focus": {"ids": [], "version": 0}, "mapView": None}


def scene(ident, title, pattern, data, beats, focus=()):
    return {"id": ident, "title": title, "chapter": "", "pattern": pattern, "claim": title, "data": data, "focus": list(focus),
            "beats": [{"text": t, "cue": c, "targets": list(g)} for t, c, g in beats], "detail": "", "sources": [], "check": "",
            "palette": "auto", "basemap": "auto", "years": [], "number": None}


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
]


def main():
    store = DatasetStore()
    data_pack("KE", store)
    known = {s["url"] for d in store.items.values() for s in d.get("sources", [])}
    known |= {i["sourceUrl"] for d in store.items.values() for i in d.get("items", [])}
    compiler = LessonCompiler(store, {}, "KE", known)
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
