"""Live lessons: the agent researches, drives the map and narrates in a loop; the learner can message, click or stop."""
import asyncio
import copy
import json

import httpx
import pytest

from backend import live_agent as L
from backend.patterns import OWN_FIGURES
from backend.reference import canonical_ref
from backend.test_storyboard_pipeline import EMPTY, GoesQuiet, mock_openai, scene


def step_events(calls=(), text=""):
    """One model step: optional text, then function calls."""
    output, events = [], []
    if text:
        message = {"type": "message", "id": "msg_1", "role": "assistant", "status": "completed",
                   "content": [{"type": "output_text", "text": text, "annotations": []}]}
        events.append({"type": "response.output_text.delta", "delta": text})
        output.append(message)
    for n, (name, args) in enumerate(calls):
        item = {"type": "function_call", "id": f"fc_{n}", "call_id": f"call_{name}_{n}", "name": name,
                "arguments": json.dumps(args), "status": "completed"}
        events += [{"type": "response.output_item.added", "item": {**item, "arguments": ""}},
                   {"type": "response.output_item.done", "item": item}]
        output.append(item)
    events.append({"type": "response.completed", "response": {"status": "completed", "output": output}})
    return events


def live_scene(ident, pattern, data, text, cue="overview", targets=(), focus=()):
    s = scene(ident, pattern, data, [(text, cue, targets)], focus)
    for k in ("claim", "detail", "number"):
        s.pop(k, None)
    return {**s, "chapter": "Where the money is made", "drawings": [], "panel": None}


def payload(message="Explain Kenya's GDP", country="KE"):
    return {"message": message, "history": [], "context": {"country": country}, "canvas": copy.deepcopy(EMPTY)}


def own(ident, values, title="Output by county", unit="KSh billion", year="2023", kind="regions", earlier=(), flows=(),
        urls=()):
    """An add_data call: the agent's own figures, named as it likes."""
    return {"id": ident, "kind": kind, "title": title, "unit": unit, "year": year,
            "values": [{"name": n, "value": v} for n, v in values], "earlier": list(earlier), "flows": list(flows),
            "source_urls": list(urls)}


KE_OUTPUT = own("ke-output", [("Nairobi City", 3200), ("Mombasa County", 620), ("Kiambu", 540), ("Nakuru", 520), ("Kisumu", 280)])


def found(session, *places):
    """What a find_places call brings back, as OpenStreetMap answers it: (name, longitude, latitude, kind, url) each."""
    return session.absorb("find_places", {}, {"places": [
        {"query": name, "results": [{"name": name, "longitude": lon, "latitude": lat, "kind": kind, "precision": "exact",
                                     "source": {"title": "OpenStreetMap · " + name, "url": url, "date": None}}]}
        for name, lon, lat, kind, url in places]})


async def collect(session, until, timeout=10):
    """Events from the session until one of type `until` (inclusive)."""
    events = []
    while True:
        event = await asyncio.wait_for(session.out.get(), timeout)
        if event is None:
            return events
        events.append(event)
        if event["type"] == until:
            return events


def test_the_agent_shows_scenes_as_it_goes_fixes_refused_ones_and_asks_where_next(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    rounds = [
        lambda body: step_events([("add_data", KE_OUTPUT),
                                  ("show_scene", live_scene("where", "concentration", ["ke-output"], "Nairobi stands out.",
                                                            "number", ["ke-nairobi"], ["ke-nairobi"])),
                                  ("show_scene", live_scene("broken", "distribution", ["missing-data"], "Cannot be drawn."))],
                                 text="Let me show you where Kenya's output comes from."),
        lambda body: step_events([("ask_user", {"question": "Where next?", "options": ["Mining", "That's enough"]})]),
        lambda body: step_events([("ask_user", {"question": "Where next?", "options": ["Farming", "That's enough"]})]),
        lambda body: step_events(text="Farming it is."),
    ]

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            session = L.LiveSession(payload(), client, client)
            runner = asyncio.create_task(session.run())
            first = await collect(session, "waiting")
            session.send({"text": "Farming"})
            second = await collect(session, "waiting")
            runner.cancel()
            rest = await collect(session, "done")
            return session, first, second, rest
    session, first, second, rest = asyncio.run(run())
    kinds = [e["type"] for e in first]
    assert kinds[0] == "session" and "delta" in kinds and kinds.index("lesson") < kinds.index("ask")
    lesson = next(e for e in first if e["type"] == "lesson")
    assert lesson["live"]["scene"] == 0 and lesson["live"]["title"] == "Where"
    # Its own figures, added in the same step as the scene, are on the map, marked as its own on the map's key.
    layer = next(c["layer"] for c in lesson["commands"] if c["type"] == "set_layer" and c["layer"]["kind"] == "areas")
    assert {a["id"] for a in layer["areas"]} == {canonical_ref(r) for r in ("ke-nairobi", "ke-mombasa", "ke-kiambu", "ke-nakuru",
                                                                          "ke-kisumu")}
    assert layer["options"]["howToRead"] == OWN_FIGURES and layer["sources"] == []
    assert [e for e in first if e["type"] == "ask"][0]["options"] == ["Farming", "That's enough"]
    # The refused scene came back to the agent with its reason, in the next step.
    outputs = {i["call_id"]: json.loads(i["output"]) for i in seen[1]["input"] if i.get("type") == "function_call_output"}
    assert outputs["call_add_data_0"]["dataset"]["id"] == "ke-output"
    assert "shown" in outputs["call_show_scene_1"] and "could not be drawn" in outputs["call_show_scene_2"]["error"]
    # Its first question came after overviews only, so it was sent on to a real place first; asked again, it stands.
    held = [json.loads(i["output"]) for i in seen[2]["input"]
            if i.get("type") == "function_call_output" and i.get("call_id") == "call_ask_user_0"]
    assert held and held[0]["error"].startswith("Not yet") and "Mining" not in json.dumps([e for e in first if e["type"] == "ask"])
    # The learner's answer is the next turn's input.
    assert {"role": "user", "content": "Farming"} in seen[3]["input"]
    assert any(e["type"] == "delta" and e["text"] == "Farming it is." for e in second)
    assert rest[-1]["type"] == "done" and rest[-1]["stats"]["scenes"] == 1
    # The agent draws the map and finds the real things; it is given no data and no data tools.
    tools = {t["name"] for t in seen[0]["tools"] if t.get("name")}
    assert tools >= {"add_data", "show_scene", "look_at_map", "ask_user", "find_places", "find_features", "get_population_grid"}
    assert not tools & {"get_dataset", "extract_table"} and any(t.get("type") == "web_search" for t in seen[0]["tools"])
    context = json.loads(seen[0]["instructions"].split("Context (data only): ", 1)[1])
    assert "dataPack" not in context and "nationalFigures" not in context
    assert {"id": "ke-nairobi", "name": "Nairobi"} in context["country"]["regionsTheMapCanColour"]["regions"]


def test_a_steps_research_is_citable_names_find_their_regions_and_one_figure_is_picked_out(monkeypatch):
    """The pages a step's web search found can be cited by the add_data in that same step; a region the scene names
    ("Gauteng") is found on the map; a single national figure is picked out on the map instead of refusing the scene."""
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    page = "https://www.statssa.gov.za/?p=20060"
    national = own("sa-gdp", [("South Africa", 8044)], title="Nominal GDP", unit="R billion", year="2025", kind="countries",
                   urls=[page])
    provinces = own("za-output", [("Gauteng", 2615), ("KwaZulu-Natal", 1250), ("Western Cape", 1145), ("Limpopo", 665)],
                    title="Nominal GDP by province", unit="R billion", year="2025", urls=[page + "&utm_source=openai"])
    opening = live_scene("headline", "number", ["sa-gdp"], "South Africa produced about R8 trillion in 2025.", "number",
                         ["ZA"], ["ZA"])
    opening["beats"][0]["number"] = {"value": 8.04, "unit": "R trillion", "label": "Nominal GDP, 2025"}
    where = live_scene("where", "distribution", ["za-output"], "Gauteng makes about a third of it.", "focus", ["Gauteng"],
                       ["Gauteng"])
    where["beats"][0]["card"] = {"anchor": "Gauteng", "kind": "stat", "title": "Gauteng's share",
                                 "text": "Of national GDP, 2025", "figure": "32.5%"}
    where["beats"][0]["moves"] = [{"do": "region", "targets": ["Gauteng"], "to": "", "text": "", "km": None}]
    events = step_events([("add_data", national), ("show_scene", opening), ("add_data", provinces), ("show_scene", where)])
    events[-1]["response"]["output"].insert(0, {
        "type": "web_search_call", "id": "ws_1", "status": "completed",
        "action": {"type": "search", "query": "South Africa GDP 2025", "sources": [{"type": "url", "url": page}]}})

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai([lambda body: events], []))) as client:
            session = L.LiveSession(payload("Explain South Africa's GDP", "ZA"), client, client)
            await session.step(L.live_tools())
            return session
    session = asyncio.run(run())
    added, headline, _, region = [json.loads(i["output"]) for i in session.input if i.get("type") == "function_call_output"]
    lessons = []
    while not session.out.empty():
        event = session.out.get_nowait()
        if event and event["type"] == "lesson":
            lessons.append(event)
    # The search's page is the figures' source (also when copied with a tracking tag), so they are not marked as its own.
    assert [s["url"] for s in session.store.items["sa-gdp"]["sources"]] == [page] and "note" not in added
    assert not session.store.items["za-output"]["own"]
    # One national figure: the country is picked out, with a word to the agent, instead of a refused heatmap.
    assert "shown" in headline and any("fewer than 3 figures" in w for w in headline["warnings"])
    layer = next(c["layer"] for c in lessons[0]["commands"] if c["type"] == "set_layer")
    assert layer["style"] == "highlight" and layer["sources"][0]["url"] == page
    # "Gauteng" as focus, card anchor and camera target is the map's Gauteng.
    assert "shown" in region and not any("cannot find" in w or "unknown" in w for w in region.get("warnings", []))
    assert any("Gauteng" in view for view in region["views"])
    areas = next(c["layer"] for c in lessons[1]["commands"] if c["type"] == "set_layer" and c["layer"]["kind"] == "areas")
    assert "howToRead" not in (areas.get("options") or {}) and areas["sources"][0]["url"] == page
    # A scene error written for the storyboard names what a live agent can do instead.
    reworded = L.live_terms("A heatmap needs at least 3 regions or countries with values to compare. Map the country's "
                            "regions (get_region_stats or researched regional figures) or compare it with neighbours or "
                            "partners (get_world_bank_data), or use style highlight instead.")
    assert "add_data with kind regions" in reworded and "get_" not in reworded and "highlight" not in reworded


def test_stop_cancels_the_step_and_the_next_message_carries_on(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    release = asyncio.Event()

    class Slow(httpx.AsyncByteStream):
        async def __aiter__(self):
            await release.wait()
            yield b""

    rounds = [lambda body: Slow(), lambda body: step_events(text="Carrying on.")]

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            session = L.LiveSession(payload(), client, client)
            runner = asyncio.create_task(session.run())
            await collect(session, "working")
            await asyncio.sleep(0.2)
            session.send({"stop": True})
            stopped = await collect(session, "waiting")
            session.send({"click": "ke-nairobi"})
            after = await collect(session, "waiting")
            runner.cancel()
            await collect(session, "done")
            return stopped, after
    stopped, after = asyncio.run(run())
    assert any(e["type"] == "stopped" for e in stopped)
    assert any(e.get("text") == "Carrying on." for e in after)
    assert {"role": "user", "content": "(I clicked ke-nairobi on the map.)"} in seen[1]["input"]


def test_look_at_map_sends_the_agent_a_picture_of_the_scene(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    rounds = [
        lambda body: step_events([("add_data", own("ke-people", [("Nairobi", 4.4e6), ("Kiambu", 2.4e6), ("Nakuru", 2.2e6)],
                                                   "People by county", "people", "2019")),
                                  ("show_scene", live_scene("people", "distribution", ["ke-people"], "Where people live."))]),
        lambda body: step_events([("look_at_map", {})]),
        lambda body: step_events(text="Looks clear."),
    ]

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            session = L.LiveSession(payload(), client, client)
            runner = asyncio.create_task(session.run())
            await collect(session, "waiting")
            runner.cancel()
            await collect(session, "done")
    asyncio.run(run())
    picture = next(i for i in seen[2]["input"] if isinstance(i.get("content"), list))
    assert picture["role"] == "user" and picture["content"][1]["image_url"].startswith("data:image/png;base64,")


def test_live_routes_refuse_bad_requests(monkeypatch):
    from fastapi.testclient import TestClient
    from backend.main import app
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    client = TestClient(app)
    assert client.post("/live", content="{}").status_code == 400
    assert client.post("/live/nope/message", json={"text": "hi"}).status_code == 404
    assert client.post("/live", content=json.dumps(payload()), headers={"origin": "https://evil.example"}).status_code == 403


def test_a_long_session_keeps_only_the_newest_picture_and_shortens_old_results(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setattr(L, "COMPACT_CHARS", 1000)

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(500))) as client:
            session = L.LiveSession(payload(), client, client)
            picture = {"type": "input_image", "image_url": "data:image/png;base64,AAAA"}
            session.input += [{"role": "user", "content": [{"type": "input_text", "text": "map"}, picture]},
                              {"type": "function_call_output", "call_id": "old", "output": "x" * 5000},
                              {"role": "user", "content": [{"type": "input_text", "text": "map"}, picture]}]
            session.input += [{"role": "user", "content": f"message {n}"} for n in range(12)]
            session._compact()
            await session.close()
            return session.input
    items = asyncio.run(run())
    pictures = [i for i in items if isinstance(i.get("content"), list) and any(c.get("type") == "input_image" for c in i["content"])]
    assert len(pictures) == 1
    old = next(i for i in items if i.get("call_id") == "old")
    assert len(old["output"]) < 1700 and old["output"].endswith("names its IDs)")


def test_each_step_lists_the_datasets_the_agent_can_show(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []

    rounds = [lambda body: step_events([("add_data", KE_OUTPUT)]), lambda body: step_events(text="Hello.")]

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            session = L.LiveSession(payload(), client, client)
            runner = asyncio.create_task(session.run())
            await collect(session, "waiting")
            runner.cancel()
            await collect(session, "done")
    asyncio.run(run())
    # Nothing to list before the agent makes or finds data; then each step lists it.
    assert not [i for i in seen[0]["input"] if i.get("role") == "developer"]
    notes = [i["content"] for i in seen[1]["input"] if i.get("role") == "developer"]
    listing = next(n for n in notes if n.startswith("Datasets show_scene can use"))
    assert "- ke-output, regions:" in listing


def test_a_learner_who_leaves_ends_the_session_at_once(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    release = asyncio.Event()

    class Slow(httpx.AsyncByteStream):
        async def __aiter__(self):
            await release.wait()
            yield b""

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai([lambda body: Slow()], []))) as client:
            session = L.LiveSession(payload(), client, client)
            runner = asyncio.create_task(session.run())
            await collect(session, "working")
            await asyncio.sleep(0.2)
            runner.cancel()  # what the endpoint does when the browser disconnects
            rest = await collect(session, "done", timeout=5)
            await asyncio.wait_for(asyncio.gather(runner, return_exceptions=True), 5)
            return rest, session
    rest, session = asyncio.run(run())
    assert not any(e["type"] in ("stopped", "waiting") for e in rest) and rest[-1]["type"] == "done"
    assert session.closed


def test_the_agents_own_figures_become_map_data(monkeypatch):
    """add_data: names as the agent writes them become the map's areas, countries and found places; what the map does not
    have comes back with the names it does; a page web search found is its source, else the figures are marked as its own."""
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    page = "https://www.statssa.gov.za/?p=12345"

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(500))) as client:
            session = L.LiveSession(payload("Explain South Africa's GDP", "ZA"), client, client)
            session.absorb("web_search", {}, {"sources": [{"title": "Stats SA · GDP", "url": page, "date": None}]})
            shares = session.add_data(own("output-share", [("Gauteng Province", 33.2), ("KwaZulu Natal", 16.0),
                                                           ("the Western Cape", 13.9), ("north-west", 6.0), ("Atlantis", 1.0)],
                                          "Share of national output by province", "%", "2023", urls=[page, "https://made.up/x"],
                                          earlier=[{"year": "2013", "values": [{"name": "Gauteng", "value": 34.6},
                                                                               {"name": "KwaZulu-Natal", "value": 16.2},
                                                                               {"name": "Western Cape", "value": 13.5}]}]))
            output = session.add_data(own("output", [("Gauteng", 1700), ("Limpopo", 290), ("Free State", 250)],
                                          "Output by province", "R billion", "2023"))
            again = session.add_data(own("output", [("Gauteng", 1750), ("Limpopo", 300), ("Free State", 260)],
                                         "Output by province", "R billion", "2024"))
            nowhere = session.add_data(own("none", [("Atlantis", 1.0)]))
            peers = session.add_data(own("peers", [("South Africa", 400), ("BWA", 19), ("Namibia", 13)], "GDP", "US$ billion",
                                         kind="countries"))
            trade = session.add_data(own("buyers", [], "Exports to its biggest buyers", "US$ billion", kind="flows",
                                         flows=[{"from": "ZA", "to": "China", "value": 21, "label": ""},
                                                {"from": "Gauteng", "to": "United States", "value": 9, "label": "Cars and metals"},
                                                {"from": "ZA", "to": "Narnia", "value": 1, "label": ""}]))
            found(session, ("Kendal Power Station", 28.97, -26.09, "power/plant", "https://www.openstreetmap.org/way/11"),
                  ("Matla Power Station", 29.14, -26.28, "power/plant", "https://www.openstreetmap.org/way/12"))
            plants = session.add_data(own("plant-output", [("kendal-power-station", 4116), ("matla-power-station", 3600),
                                                           ("medupi", 4764)], "Capacity", "MW", "2024", kind="places"))
            unknown = session.add_data(own("plant-output-2", [("medupi", 4764)], "Capacity", "MW", "2024", kind="places"))
            await session.close()
            return session, shares, output, again, nowhere, peers, trade, plants, unknown
    session, shares, output, again, nowhere, peers, trade, plants, unknown = asyncio.run(run())
    store = session.store
    share = store.get("output-share")
    assert set(share["values"]) == {"za-gauteng", "za-kwazulu-natal", "za-western-cape", "za-north-west"}
    assert shares["notOnTheMap"] == ["Atlantis"] and "Gauteng" in shares["hint"] and "Northern Cape" in shares["hint"]
    # Only the page research found is a source: these figures are sourced, not the agent's own; a share is not added up.
    assert share["sources"] == [{"title": "Stats SA · GDP", "url": page, "date": "2023"}] and not share["own"]
    assert not share["additive"] and list(share["frames"]) == ["2013", "2023"] and "change" in shares["dataset"]["suits"]
    assert store.get("output")["additive"] and store.get("output")["own"] and output["note"].startswith("The map's key")
    # The same ID again replaces the agent's own dataset instead of adding another.
    assert again["dataset"]["id"] == "output" and store.get("output")["period"] == "2024" and "output-2" not in store.items
    assert "error" in nowhere and "Atlantis" in nowhere["error"]
    assert store.get("peers")["values"] == {"ZA": 400, "BW": 19, "NA": 13}
    assert [(f["from"], f["to"]) for f in store.get("buyers")["flows"]] == [("ZA", "CN"), ("za-gauteng", "US")]
    assert trade["notOnTheMap"] == ["Narnia"]
    # Values on found places: the real places, with the agent's figures.
    items = {i["id"]: i for i in store.get("plant-output")["items"]}
    assert items["kendal-power-station"]["value"] == 4116 and items["kendal-power-station"]["sourceUrl"].endswith("/way/11")
    assert plants["notOnTheMap"] == ["medupi"] and "kendal-power-station" in plants["hint"]
    assert "find the places first" not in unknown["error"] and "kendal-power-station" in unknown["error"]
    # A dataset the finding tools made keeps its ID: the agent's own with the same ID gets another.
    clash = session.add_data(own("places", [("Gauteng", 1.0)], "Test", "%"))
    assert clash["dataset"]["id"] == "places-figures" and store.get("places")["kind"] == "places"
