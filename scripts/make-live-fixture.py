"""Write scripts/fixtures/live-session.ndjson: the events of a live lesson for the browser test.

The real live session (backend/live_agent.py) runs with a scripted model instead of OpenAI. Like the real agent it is
given no data: it adds its own figures (output by province) and shows them in one step, answers the learner in one
sentence, finds two power stations (OpenStreetMap's answers are stood in for here), shows them, and asks where next.
The scenes go through the real scene compiler and canvas checks. No AI is called and nothing is fetched.
Run from the project root:  backend/.venv/Scripts/python.exe scripts/make-live-fixture.py
"""
import asyncio
import copy
import json
import os
import sys
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend import live_agent as L  # noqa: E402

EMPTY = {"layers": [], "components": [], "tour": {"steps": [], "current": -1}, "hidden": [], "categoryFilters": [],
         "selection": {"source": None, "element": None}, "focus": {"ids": [], "version": 0}, "mapView": None}


def scene(ident, chapter, title, pattern, data, beats, focus=()):
    return {"id": ident, "chapter": chapter, "title": title, "pattern": pattern, "data": data, "focus": list(focus),
            "beats": [{"text": t, "cue": c, "targets": list(g), "moves": []} for t, c, g in beats],
            "drawings": [], "panel": None, "sources": [], "check": "", "palette": "auto", "basemap": "auto", "years": []}


def step(calls=(), text=""):
    output, events = [], []
    if text:
        events.append({"type": "response.output_text.delta", "delta": text})
        output.append({"type": "message", "id": "msg", "role": "assistant", "status": "completed",
                       "content": [{"type": "output_text", "text": text, "annotations": []}]})
    for n, (name, args) in enumerate(calls):
        item = {"type": "function_call", "id": f"fc_{n}", "call_id": f"call_{name}_{n}", "name": name,
                "arguments": json.dumps(args), "status": "completed"}
        events += [{"type": "response.output_item.added", "item": {**item, "arguments": ""}},
                   {"type": "response.output_item.done", "item": item}]
        output.append(item)
    events.append({"type": "response.completed", "response": {"status": "completed", "output": output}})
    return "".join("data: " + json.dumps(e) + "\n\n" for e in events)


SHARES = {"id": "output-share", "kind": "regions", "title": "Share of national output by province", "unit": "%",
          "year": "2023", "earlier": [], "flows": [], "source_urls": [],
          "values": [{"name": n, "value": v} for n, v in (
              ("Gauteng", 33.2), ("KwaZulu-Natal", 16.0), ("Western Cape", 13.9), ("Eastern Cape", 7.6), ("Mpumalanga", 7.4),
              ("Limpopo", 7.2), ("North West", 6.0), ("Free State", 5.0), ("Northern Cape", 2.1))]}
STEPS = [
    step([("add_data", SHARES),
          ("show_scene", scene("where", "Where the money is made", "Gauteng's outsized share", "concentration", ["output-share"], [
              ("Most of South Africa's output is made in one small province: Gauteng, home to Johannesburg and Pretoria.",
               "top", []),
              ("KwaZulu-Natal and the Western Cape follow, each with a port city: Durban and Cape Town.", "focus",
               ["za-kwazulu-natal", "za-western-cape"])], ["za-gauteng"]))]),
    step([("find_places", {"queries": [{"query": "Kendal Power Station", "country": "ZA"},
                                       {"query": "Majuba Power Station", "country": "ZA"}]})],
         text="Good question: Johannesburg grew on gold, and the money stayed. First, what keeps it running."),
    step([("show_scene", scene("power", "What powers it", "Coal power on the Highveld", "places", ["places"], [
        ("Most of the country's electricity comes from large coal power stations east of Johannesburg.", "overview", []),
        ("Kendal and Majuba are among the biggest, each above 4,000 megawatts.", "focus",
         ["kendal-power-station", "majuba-power-station"])], ["kendal-power-station"]))]),
    step([("ask_user", {"question": "Where next?", "options": ["Why Gauteng is so rich", "Load-shedding and growth",
                                                                "That's enough"]})]),
]
# OpenStreetMap's answers for the two power stations: their points, and their sites' outlines.
PLANTS = {"Kendal Power Station": (1001, 28.9695, -26.0890), "Majuba Power Station": (1002, 29.7710, -27.1000)}


def nominatim(request):
    if request.url.path.endswith("/lookup"):
        return httpx.Response(200, json=[
            {"osm_type": "way", "osm_id": osm, "geojson": {"type": "Polygon", "coordinates": [[
                [lon - 0.01, lat - 0.007], [lon + 0.01, lat - 0.007], [lon + 0.01, lat + 0.007], [lon - 0.01, lat + 0.007],
                [lon - 0.01, lat - 0.007]]]}} for osm, lon, lat in PLANTS.values()])
    name = request.url.params["q"]
    osm, lon, lat = PLANTS[name]
    return httpx.Response(200, json=[{"osm_type": "way", "osm_id": osm, "lon": str(lon), "lat": str(lat),
                                      "display_name": name + ", Mpumalanga, South Africa", "category": "power", "type": "plant",
                                      "addresstype": "power", "boundingbox": [str(lat - 0.007), str(lat + 0.007),
                                                                              str(lon - 0.01), str(lon + 0.01)]}])


async def main():
    os.environ.setdefault("OPENAI_API_KEY", "fixture")
    replies = iter(STEPS)
    transport = httpx.MockTransport(lambda request: nominatim(request) if request.url.host.startswith("nominatim")
                                    else httpx.Response(200, content=next(replies)))
    payload = {"message": "Explain South Africa's GDP", "history": [], "context": {"country": "ZA"},
               "canvas": copy.deepcopy(EMPTY)}
    async with httpx.AsyncClient(transport=transport) as client:
        session = L.LiveSession(payload, client, client)
        runner = asyncio.create_task(session.run())
        events = []
        while True:
            event = await asyncio.wait_for(session.out.get(), 30)
            events.append(event)
            if event["type"] == "waiting":
                break
        runner.cancel()
        await asyncio.gather(runner, return_exceptions=True)
    scenes = [e for e in events if e["type"] == "lesson"]
    assert len(scenes) == 2 and any(e["type"] == "ask" for e in events), [e["type"] for e in events]
    out = ROOT / "scripts" / "fixtures" / "live-session.ndjson"
    out.write_text("".join(json.dumps(e, ensure_ascii=False) + "\n" for e in events), encoding="utf-8")
    print(f"wrote {out.relative_to(ROOT)}: {len(events)} events, {len(scenes)} scenes")


asyncio.run(main())
