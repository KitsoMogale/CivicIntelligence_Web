"""The map-first storyboard pipeline: data pack, scene compiler, streaming, tools."""
import asyncio
import copy
import json

import httpx
import pytest

from backend import trade
from backend.datasets import DatasetStore, data_pack, get_dataset, register_tool_result
from backend.patterns import LessonCompiler, SceneError
from backend.scene_checks import lesson_report
from backend.storyboard import FIX_TOKENS, ScenesStream, is_view_request, storyboard_teach
from backend.tables import extract_table, number
from backend.teacher import apply_command, teach

EMPTY = {"layers": [], "components": [], "tour": {"steps": [], "current": -1}, "hidden": [], "categoryFilters": [],
         "selection": {"source": None, "element": None}, "focus": {"ids": [], "version": 0}, "mapView": None}



@pytest.fixture(autouse=True)
def critic_on(monkeypatch):
    """The critic is paused by default; these tests check how it works when it is turned on."""
    monkeypatch.setenv("STORYBOARD_CRITIC", "auto")

def known_urls(store):
    urls = {s["url"] for d in store.items.values() for s in d.get("sources", [])}
    return urls | {i["sourceUrl"] for d in store.items.values() for i in d.get("items", [])}


def scene(ident, pattern, data, beats, focus=(), **extra):
    return {"id": ident, "title": ident.replace("-", " ").title(), "chapter": "", "pattern": pattern, "claim": "A claim",
            "data": list(data), "focus": list(focus), "beats": [{"text": t, "cue": c, "targets": list(g)} for t, c, g in beats],
            "detail": "", "sources": [], "check": "", "palette": "auto", "basemap": "auto", "years": [], "number": None, **extra}


def compile_all(scenes, country="KE"):
    store = DatasetStore()
    data_pack(country, store)
    known = known_urls(store)
    compiler = LessonCompiler(store, {}, country, known)
    doc = copy.deepcopy(EMPTY)
    for s in scenes:
        commands, _ = compiler.compile(s)
        for c in commands + compiler.finish("Lesson"):
            doc = apply_command(doc, c, known, [])
    return doc, compiler


def test_every_country_gets_a_data_pack_with_regional_economy_and_peers():
    store = DatasetStore()
    ids = data_pack("KE", store)
    assert {"ke-gdp", "ke-gdp-per-person", "ke-agriculture-share", "peers-gdp", "ke-cities", "ke-power-stations"} <= set(ids)
    gdp = store.summary("ke-gdp")
    assert gdp["highest"][0][1] == "Nairobi" and gdp["coverage"] == 47 and 10 < gdp["topShare"] < 40
    assert store.get("ke-gdp")["title"] == "Economic output (GDP) by county"
    trend = store.get("ke-gdp-per-person-trend")
    assert list(trend["frames"]) == ["2013", "2014", "2015", "2016", "2017"]  # one comparable series only
    nigeria = DatasetStore()
    assert "ng-gdp" in data_pack("NG", nigeria) and nigeria.get("ng-gdp")["title"].endswith("by state")


def test_patterns_compile_to_valid_moving_scenes_with_data_on_the_map():
    doc, compiler = compile_all([
        scene("region", "establishing", ["peers-gdp"], [("Kenya among its neighbours.", "overview", []), ("The biggest economy.", "top", [])], ["KE"]),
        scene("where", "concentration", ["ke-gdp"], [("Counties by output.", "overview", []), ("Nairobi stands out.", "number", ["ke-nairobi"]),
                                                     ("Then Nakuru and Kiambu.", "top", [])], ["ke-nairobi"]),
        scene("growth", "change", ["ke-gdp-per-person-trend"], [("Watch it change.", "change", [])]),
        scene("contrast", "contrast", ["ke-gdp-per-person", "ke-agriculture-share"], [("Two measures at once.", "overview", [])]),
        scene("versus", "compare", ["ke-gdp", "ke-gdp-per-person"], [("Total and per person differ.", "compare", ["ke-nairobi"])]),
        scene("power", "places", ["ke-power-stations"], [("The largest power stations.", "overview", []), ("Lake Turkana wind.", "zoom", ["lake-turkana"])]),
        scene("chain", "value_chain", ["ke-cities"], [("From Nakuru to Nairobi to Mombasa.", "travel", ["nakuru", "nairobi", "mombasa"])],
              ["nakuru", "nairobi", "mombasa"]),
    ])
    sections = doc["intelligence"]["tour"]["sections"]
    assert [s["id"] for s in sections] == [s["id"] for s in doc["tour"]["steps"]]
    report = lesson_report(doc, sections)
    assert report["metrics"]["emptyMapScenes"] == 0 and report["metrics"]["mapDataShare"] == 1.0
    assert report["metrics"]["scenesWithMotion"] == len(sections)
    ops = {s["id"]: [a["operation"] for a in s["teachingActions"]] for s in sections}
    assert "map.teach.headline" in ops["where"] and "map.teach.play" in ops["growth"] and "map.teach.travel" in ops["chain"]
    # Region targets are the map's own boundary IDs; the AI's readable IDs never reach the browser.
    where = next(s for s in sections if s["id"] == "where")
    headline = next(a for a in where["teachingActions"] if a["operation"] == "map.teach.headline")
    assert headline["targetId"].startswith("ke-area-") and 10 < headline["args"]["value"] < 40
    layer = next(l for l in doc["layers"] if l["id"] == "ke-gdp-heat")
    assert all(a["id"].startswith("ke-area-") for a in layer["areas"])
    assert next(s for s in sections if s["id"] == "versus")["scene"]["comparison"]["left"] != next(s for s in sections if s["id"] == "versus")["scene"]["comparison"]["right"]
    assert next(l for l in doc["layers"] if l["kind"] == "areas" and l["style"] == "bivariate")["second"]["values"]
    # Beats point at the actions they run.
    for section in sections:
        ids = {a["id"] for a in section["teachingActions"]}
        assert section["beats"] and all(set(b["actions"]) <= ids for b in section["beats"])


def test_a_scene_without_map_data_is_refused_with_a_fix():
    with pytest.raises(SceneError, match="nothing to draw"):
        compile_all([scene("words", "distribution", ["no-such-data"], [("Only words.", "overview", [])])])


def test_scenes_are_parsed_as_soon_as_each_one_is_complete():
    payload = json.dumps({"title": "T", "summary": "S {with braces} \"quoted\"", "scenes": [
        {"id": "a", "beats": [{"text": "brace } inside"}]}, {"id": "b", "beats": []}]})
    stream, found = ScenesStream(), []
    for i in range(0, len(payload), 7):
        found += stream.feed(payload[i:i + 7])
        if len(found) == 1:
            assert stream.field("summary") == 'S {with braces} "quoted"'
    assert [s["id"] for s in found] == ["a", "b"] and found[0]["beats"][0]["text"] == "brace } inside"


def test_view_requests_stay_with_the_editing_pipeline():
    assert is_view_request("Zoom to Mombasa") and is_view_request("switch to satellite")
    assert not is_view_request("Explain Kenya's GDP") and not is_view_request("Why is Nairobi so rich?")


def fast_comtrade(monkeypatch):
    monkeypatch.setattr(trade, "MIN_INTERVAL", 0)
    monkeypatch.setattr(trade, "_NEXT", [0.0])
    monkeypatch.setattr(trade, "_CACHE", {})


def test_trade_partners_become_flows_on_the_map(monkeypatch):
    fast_comtrade(monkeypatch)

    def handler(request):
        if "partnerCode=0" in str(request.url) or request.url.params.get("cmdCode") == "AG2":
            return httpx.Response(200, json={"data": [{"partnerCode": 0, "cmdCode": "09", "primaryValue": 1.6e9}]})
        return httpx.Response(200, json={"data": [{"partnerCode": 0, "primaryValue": 8.0e9},
                                                  {"partnerCode": 800, "primaryValue": 1.2e9},
                                                  {"partnerCode": 528, "primaryValue": 5.3e8},
                                                  {"partnerCode": 826, "primaryValue": 3.9e8}]})

    async def run():
        store = DatasetStore()
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            result = await get_dataset({"topic": "exports_by_partner", "country": "KE", "indicator": "", "countries": []}, store, client)
        return store, result
    store, result = asyncio.run(run())
    flows = store.get("ke-export-partners")
    assert flows["kind"] == "flows" and flows["flows"][0]["to"] == "UG" and flows["total"] == 8_000_000_000
    assert result["datasets"][0]["largest"][0][1] == "Uganda"
    doc, compiler = None, LessonCompiler(store, {}, "KE", known_urls(store))
    commands, section = compiler.compile(scene("exports", "flows", ["ke-export-partners"], [("Where exports go.", "flows", [])]))
    kinds = [c["layer"]["kind"] for c in commands if c["type"] == "set_layer"]
    assert "links" in kinds and any(a["operation"] == "map.teach.headline" for a in section["teachingActions"])


def test_published_tables_become_regional_datasets():
    page = """<html><body><table><tr><th>County</th><th>GCP (KSh m)</th><th>Share</th></tr>
    <tr><td>Nairobi City</td><td>2,512,345</td><td>27.5%</td></tr><tr><td>Nakuru</td><td>612,000</td><td>6.1%</td></tr>
    <tr><td>Kiambu</td><td>540,100</td><td>5.5%</td></tr><tr><td>Mombasa</td><td>488,900</td><td>4.7%</td></tr>
    <tr><td>Total</td><td>9,000,000</td><td>100%</td></tr></table></body></html>"""

    def handler(request):
        return httpx.Response(200, text=page, headers={"content-type": "text/html"})

    async def run():
        store = DatasetStore()
        url = "https://www.knbs.or.ke/gcp"
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            listing = await extract_table({"url": url, "country": "KE", "table": 0, "region_column": "", "value_column": "",
                                           "title": "", "unit": "", "year": ""}, store, client, {url})
            mapped = await extract_table({"url": url, "country": "KE", "table": 1, "region_column": "County", "value_column": "GCP (KSh m)",
                                          "title": "Gross county product", "unit": "KSh m", "year": "2023"}, store, client, {url})
            refused = await extract_table({"url": "https://elsewhere.example/table", "country": "KE", "table": 1, "region_column": "",
                                           "value_column": "x", "title": "", "unit": "", "year": ""}, store, client, {url})
            private = await extract_table({"url": "http://127.0.0.1/admin", "country": "KE", "table": 1, "region_column": "",
                                           "value_column": "x", "title": "", "unit": "", "year": ""}, store, client, None)
        return store, listing, mapped, refused, private
    store, listing, mapped, refused, private = asyncio.run(run())
    assert listing["tables"][0]["regionsMatched"] >= 4 and listing["tables"][0]["regionColumn"] == "County"
    dataset = store.get(mapped["datasets"][0]["id"])
    assert dataset["values"]["ke-nairobi"] == 2512345 and "ke-nakuru" in dataset["values"] and len(dataset["values"]) == 4
    assert "error" in refused and "error" in private
    assert number("(1,234.5)") == -1234.5 and number("1 234,5") == 1234.5 and number("..") is None


def test_research_results_become_datasets_the_ai_can_name():
    store = DatasetStore()
    summaries = register_tool_result("find_places", {}, {"places": [{"query": "Port of Mombasa", "results": [
        {"name": "Kilindini Harbour", "longitude": 39.65, "latitude": -4.06, "precision": "exact",
         "source": {"title": "OSM", "url": "https://www.openstreetmap.org/node/1", "date": None}}]}]}, store, "KE")
    assert summaries[0]["kind"] == "places" and store.get(summaries[0]["id"])["items"][0]["id"] == "port-of-mombasa"


def sse(events):
    return "".join("data: " + json.dumps(e) + "\n\n" for e in events)


def mock_openai(rounds, seen):
    """Each round returns its events, or a whole response, or a stream (to stall or fail mid-way)."""
    def handler(request):
        body = json.loads(request.content)
        seen.append(body)
        reply = rounds[len(seen) - 1](body)
        if isinstance(reply, httpx.Response):
            return reply
        if isinstance(reply, httpx.AsyncByteStream):
            return httpx.Response(200, stream=reply)
        return httpx.Response(200, content=sse(reply))
    return handler


class GoesQuiet(httpx.AsyncByteStream):
    """Sends these events, then nothing until the read times out (a model thinking in silence);
    with another error, the connection drops instead."""

    def __init__(self, events=(), error=httpx.ReadTimeout):
        self.body = sse(events).encode()
        self.error = error

    async def __aiter__(self):
        if self.body:
            yield self.body
        raise self.error("no data")


def compose_events(arguments, call_id="compose-1", chunk=40):
    item = {"type": "function_call", "id": "fc_1", "call_id": call_id, "name": "compose_lesson", "arguments": arguments}
    events = [{"type": "response.output_item.added", "item": {**item, "arguments": ""}}]
    events += [{"type": "response.function_call_arguments.delta", "item_id": "fc_1", "delta": arguments[i:i + chunk]}
               for i in range(0, len(arguments), chunk)]
    events += [{"type": "response.output_item.done", "item": {**item, "status": "completed"}},
               {"type": "response.completed", "response": {"status": "completed", "output": [{**item, "status": "completed"}]}}]
    return events


def critic_ok(body):
    """The critic finds nothing to change."""
    message = {"type": "message", "id": "msg_ok", "role": "assistant", "status": "completed",
               "content": [{"type": "output_text", "text": "OK", "annotations": []}]}
    return [{"type": "response.output_text.delta", "delta": "OK"},
            {"type": "response.completed", "response": {"status": "completed", "output": [message]}}]


def test_storyboard_lessons_stream_scene_by_scene(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    lesson = {"title": "Kenya's economy", "summary": "Kenya's output is concentrated in Nairobi.\n\nNext questions:\n- Why?", "scenes": [
        scene("region", "establishing", ["peers-gdp"], [("Kenya among its neighbours.", "overview", [])], ["KE"]),
        scene("where", "concentration", ["ke-gdp"], [("Nairobi stands out.", "number", ["ke-nairobi"])], ["ke-nairobi"]),
        scene("broken", "distribution", ["missing-data"], [("This cannot be drawn.", "overview", [])]),
    ]}
    repaired = {"title": "", "summary": "", "scenes": [scene("broken", "distribution", ["ke-agriculture-share"],
                                                             [("Farming counties.", "top", [])])]}

    def research(body):
        assert body["store"] is False and any(t.get("name") == "get_dataset" for t in body["tools"])
        assert "dataPack" in body["instructions"] and "ke-gdp" in body["instructions"]
        assert len(json.dumps(body["tools"])) < 20000  # a small toolset, not the scripted pipeline's
        return compose_events(json.dumps(lesson))

    def repair(body):
        assert body["tool_choice"] == {"type": "function", "name": "compose_lesson"}
        output = json.loads(body["input"][-1]["output"])
        assert output["notDrawn"][0]["id"] == "broken"
        return compose_events(json.dumps(repaired), call_id="compose-2")

    async def run():
        payload = {"message": "Explain Kenya's economy", "history": [], "context": {"country": "KE", "depth": "standard"},
                   "canvas": copy.deepcopy(EMPTY), "canvasActive": True, "revision": 1}
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai([research, repair], seen))) as client:
            return [e async for e in teach(payload, client, client)]
    events = asyncio.run(run())
    kinds = [e["type"] for e in events]
    assert kinds[-1] == "done", events[-1]
    lessons = [e for e in events if e["type"] == "lesson"]
    assert len(lessons) == 3  # two scenes while streaming, the repaired one after
    first_tour = [c for c in lessons[0]["commands"] if c["type"] == "set_tour"][0]
    assert len(first_tour["steps"]) == 1 and kinds.index("lesson") < kinds.index("done")
    done = events[-1]
    sections = [c for c in done["commands"] if c["type"] == "set_intelligence"][-1]["intelligence"]["tour"]["sections"]
    assert [s["id"] for s in sections] == ["region", "where", "broken"]
    assert done["quality"]["metrics"]["emptyMapScenes"] == 0
    assert "Nairobi" in "".join(e["text"] for e in events if e["type"] == "delta")
    assert "critic" not in done["stats"] and len(seen) == 2  # three scenes: too short to require an animated one


def test_in_depth_lessons_get_a_critic_that_sees_the_scenes(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    lesson = {"title": "Kenya", "summary": "Summary.", "scenes": [
        scene("one", "establishing", ["peers-gdp"], [("Neighbours.", "overview", [])], ["KE"]),
        scene("two", "distribution", ["ke-gdp"], [("Output.", "overview", [])]),
        scene("three", "distribution", ["ke-gdp"], [("Output again.", "overview", [])]),
    ]}
    better = {"title": "", "summary": "", "scenes": [scene("three", "concentration", ["ke-services-share"],
                                                           [("Services lead in the cities.", "top", [])], title="Where services lead")]}

    def critic(body):
        image = [c for item in body["input"] if isinstance(item.get("content"), list) for c in item["content"] if c.get("type") == "input_image"]
        assert image and image[0]["image_url"].startswith("data:image/png;base64,")
        return compose_events(json.dumps(better), call_id="compose-2")

    async def run():
        payload = {"message": "Explain Kenya's economy in depth", "history": [], "context": {"country": "KE", "depth": "deep"},
                   "canvas": copy.deepcopy(EMPTY), "canvasActive": True, "revision": 1}
        rounds = [lambda body: compose_events(json.dumps(lesson)), critic]
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            return [e async for e in storyboard_teach(payload, client, client)]
    events = asyncio.run(run())
    done = events[-1]
    assert done["type"] == "done", done
    sections = [c for c in done["commands"] if c["type"] == "set_intelligence"][-1]["intelligence"]["tour"]["sections"]
    assert [s["id"] for s in sections] == ["one", "two", "three"] and sections[2]["title"] == "Where services lead"
    assert done["stats"]["critic"]["replaced"] == 1


def test_keep_bits_follow_a_shot_the_critic_replaced(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    lesson = {"title": "Kenya", "summary": "Summary.", "scenes": [
        scene("one", "establishing", ["peers-gdp"], [("Neighbours.", "overview", [])], ["KE"]),
        scene("two", "distribution", ["ke-gdp"], [("Output.", "overview", [])]),
        scene("three", "keep", [], [("More on the same map.", "pause", [])]),
        scene("four", "keep", [], [("And more.", "pause", [])]),
    ]}
    better = {"title": "", "summary": "", "scenes": [scene("two", "concentration", ["ke-services-share"],
                                                           [("Services lead in the cities.", "top", [])])]}

    async def run():
        payload = {"message": "Explain Kenya's economy in depth", "history": [], "context": {"country": "KE", "depth": "deep"},
                   "canvas": copy.deepcopy(EMPTY), "canvasActive": True, "revision": 1}
        rounds = [lambda body: compose_events(json.dumps(lesson)), lambda body: compose_events(json.dumps(better), call_id="compose-2")]
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            return [e async for e in storyboard_teach(payload, client, client)]
    events = asyncio.run(run())
    done = events[-1]
    assert done["type"] == "done", done
    sections = [c for c in done["commands"] if c["type"] == "set_intelligence"][-1]["intelligence"]["tour"]["sections"]
    assert [s["id"] for s in sections] == ["one", "two", "three", "four"]
    shown = [s["scene"]["layers"] for s in sections]
    assert any("services" in layer for layer in shown[1]), shown[1]
    assert shown[2] == shown[1] and shown[3] == shown[1], "keep bits hold the new shot, not the replaced one"
    assert [s["beats"][0]["text"] for s in sections[2:]] == ["More on the same map.", "And more."]


def test_rankings_list_the_areas_a_scene_points_at():
    doc, _ = compile_all([scene("low", "distribution", ["ke-gdp"], [("All counties.", "overview", []),
                                                                  ("The smallest economies.", "bottom", [])], ["ke-lamu"])])
    ranking = next(c for c in doc["components"] if c["kind"] == "ranking")
    rows = {r["id"] for r in ranking["rows"]}
    assert len(rows) > 12 and "r-ke-lamu" in ranking["highlighted"]
    section = doc["intelligence"]["tour"]["sections"][0]
    in_panel = [a for a in section["teachingActions"] if a["operation"] == "map.teach.highlight" and a["args"]["componentId"]]
    assert in_panel and set(in_panel[0]["args"]["targets"]) <= rows


def test_a_repair_that_resends_the_whole_lesson_only_replaces_the_failed_scene(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    lesson = {"title": "Kenya", "summary": "Summary.", "scenes": [
        scene("region", "establishing", ["peers-gdp"], [("Kenya among its neighbours.", "overview", [])], ["KE"]),
        scene("where", "concentration", ["ke-gdp"], [("Nairobi stands out.", "number", ["ke-nairobi"])], ["ke-nairobi"]),
        scene("broken", "distribution", ["missing-data"], [("This cannot be drawn.", "overview", [])]),
        scene("people", "distribution", ["ke-population"], [("Where people live.", "overview", [])]),
    ]}
    resent = {"title": "", "summary": "", "scenes": [*lesson["scenes"][:2], scene("broken", "distribution", ["ke-agriculture-share"],
                                                                                  [("Farming counties.", "top", [])]), lesson["scenes"][3]]}

    async def run():
        payload = {"message": "Where do people live in Kenya?", "history": [], "context": {"country": "KE", "depth": "standard"},
                   "canvas": copy.deepcopy(EMPTY), "canvasActive": True, "revision": 1}
        rounds = [lambda body: compose_events(json.dumps(lesson)), lambda body: compose_events(json.dumps(resent), call_id="compose-2"),
                  critic_ok]
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            return [e async for e in storyboard_teach(payload, client, client)]
    done = asyncio.run(run())[-1]
    assert done["type"] == "done", done
    sections = [c for c in done["commands"] if c["type"] == "set_intelligence"][-1]["intelligence"]["tour"]["sections"]
    assert [s["id"] for s in sections] == ["region", "where", "broken", "people"]
    assert done["stats"]["patterns"] == ["establishing", "concentration", "distribution", "distribution"]
    # Four scenes and nothing animates: a standard lesson gets the critic too (here it finds nothing to change).
    assert done["stats"]["critic"]["replaced"] == 0 and len(seen) == 3


def test_repaired_scenes_go_back_where_they_were_written(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    lesson = {"title": "Kenya", "summary": "Summary.", "scenes": [
        scene("region", "establishing", ["peers-gdp"], [("Kenya among its neighbours.", "overview", [])], ["KE"]),
        scene("first-gap", "distribution", ["missing-data"], [("Not drawn yet.", "overview", [])]),
        scene("where", "concentration", ["ke-gdp"], [("Nairobi stands out.", "number", ["ke-nairobi"])], ["ke-nairobi"]),
        scene("people", "distribution", ["ke-population"], [("Where people live.", "overview", [])]),
        scene("second-gap", "distribution", ["missing-too"], [("Not drawn either.", "overview", [])]),
        scene("farms", "distribution", ["ke-agriculture-share"], [("Farming counties.", "top", [])]),
    ]}
    # The replacements arrive in the opposite order to the failures.
    repaired = {"title": "", "summary": "", "scenes": [
        scene("second-gap", "concentration", ["ke-services-share"], [("Services lead.", "top", [])]),
        scene("first-gap", "distribution", ["ke-gdp-per-person"], [("Output per person.", "top", [])])]}

    async def run():
        payload = {"message": "Explain Kenya's economy", "history": [], "context": {"country": "KE", "depth": "standard"},
                   "canvas": copy.deepcopy(EMPTY), "canvasActive": True, "revision": 1}
        rounds = [lambda body: compose_events(json.dumps(lesson)), lambda body: compose_events(json.dumps(repaired), call_id="compose-2"),
                  critic_ok]
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            return [e async for e in storyboard_teach(payload, client, client)]
    done = asyncio.run(run())[-1]
    assert done["type"] == "done", done
    sections = [c for c in done["commands"] if c["type"] == "set_intelligence"][-1]["intelligence"]["tour"]["sections"]
    assert [s["id"] for s in sections] == ["region", "first-gap", "where", "people", "second-gap", "farms"]
    assert any("unknown datasets" in w for w in done["stats"]["warnings"]), "compiler warnings reach the lesson's stats"


def three_scenes():
    return {"title": "Kenya", "summary": "Summary.", "scenes": [
        scene("one", "establishing", ["peers-gdp"], [("Neighbours.", "overview", [])], ["KE"]),
        scene("two", "concentration", ["ke-gdp"], [("Nairobi stands out.", "number", ["ke-nairobi"])], ["ke-nairobi"]),
        scene("three", "distribution", ["ke-population"], [("Where people live.", "overview", [])]),
    ]}


def lesson_events(rounds, depth="standard"):
    seen = []

    async def run():
        payload = {"message": "Explain Kenya's economy", "history": [], "context": {"country": "KE", "depth": depth},
                   "canvas": copy.deepcopy(EMPTY), "canvasActive": True, "revision": 1}
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            return [e async for e in storyboard_teach(payload, client, client)]
    return asyncio.run(run()), seen


def test_the_lesson_is_finished_when_compose_lesson_is_even_if_the_model_then_goes_quiet(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    # Everything up to the finished compose_lesson call, then silence instead of response.completed.
    events, seen = lesson_events([lambda body: GoesQuiet(compose_events(json.dumps(three_scenes()))[:-1])])
    done = events[-1]
    assert done["type"] == "done", done
    sections = [c for c in done["commands"] if c["type"] == "set_intelligence"][-1]["intelligence"]["tour"]["sections"]
    assert [s["id"] for s in sections] == ["one", "two", "three"] and len(seen) == 1


def test_a_critic_that_goes_quiet_leaves_the_drawn_lesson_as_it_is(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    events, seen = lesson_events([lambda body: compose_events(json.dumps(three_scenes())), lambda body: GoesQuiet()], depth="deep")
    done = events[-1]
    assert done["type"] == "done", done
    assert len(seen) == 2 and done["stats"]["critic"]["replaced"] == 0 and done["stats"]["critic"]["skipped"] == "ReadTimeout"
    sections = [c for c in done["commands"] if c["type"] == "set_intelligence"][-1]["intelligence"]["tour"]["sections"]
    assert [s["id"] for s in sections] == ["one", "two", "three"]


def test_after_research_the_lesson_is_given_the_pages_it_found_to_cite(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    report = "https://example.org/water/annual-report-2025"
    search = {"type": "web_search_call", "id": "ws_1", "status": "completed",
              "action": {"type": "search", "query": "Kenya water utility annual report",
                         "sources": [{"type": "url", "url": report, "title": "Annual report 2025"}]}}
    lesson = three_scenes()
    lesson["scenes"][1]["sources"] = [report, "https://example.org/"]
    rounds = [lambda body: [{"type": "response.output_item.done", "item": search},
                            {"type": "response.completed", "response": {"status": "completed", "output": [search]}}],
              lambda body: compose_events(json.dumps(lesson))]
    events, seen = lesson_events(rounds)
    done = events[-1]
    assert done["type"] == "done", done
    notes = [i for i in seen[1]["input"] if isinstance(i, dict) and i.get("role") == "developer"]
    assert len(notes) == 1 and report in notes[0]["content"] and "Location · " not in notes[0]["content"]
    assert not any(isinstance(i, dict) and i.get("role") == "developer" for i in seen[0]["input"]), "no list before research"
    sections = [c for c in done["commands"] if c["type"] == "set_intelligence"][-1]["intelligence"]["tour"]["sections"]
    assert sections[1]["sourceRefs"] and any(s["url"] == report for s in done["sources"])
    assert any("not found in research: https://example.org/" in w for w in done["stats"]["warnings"])



def test_research_that_stops_early_is_told_how_far_it_has_got(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    search = {"type": "web_search_call", "id": "ws_1", "status": "completed",
              "action": {"type": "search", "query": "Kenya county budgets", "sources": []}}
    lookup = {"type": "function_call", "id": "fc_0", "call_id": "data-1", "name": "get_dataset", "status": "completed",
              "arguments": json.dumps({"topic": "regional_economy", "country": "KE", "indicator": "", "countries": []})}

    def research(body):
        return [{"type": "response.web_search_call.in_progress", "item_id": "ws_1"},
                {"type": "response.output_item.done", "item": search}, {"type": "response.output_item.done", "item": lookup},
                {"type": "response.completed", "response": {"status": "completed", "output": [search, lookup]}}]
    events, seen = lesson_events([research, lambda body: compose_events(json.dumps(three_scenes()))])
    assert events[-1]["type"] == "done", events[-1]
    notes = [i["content"] for i in seen[1]["input"] if isinstance(i, dict) and i.get("role") == "developer"]
    assert len(notes) == 1 and "Research so far: 1 web search. Search at least 19 more before you compose" in notes[0]
    monkeypatch.setattr("backend.storyboard.MIN_SEARCHES", 1)
    events, seen = lesson_events([research, lambda body: compose_events(json.dumps(three_scenes()))])
    assert not any("Research so far" in str(i.get("content")) for i in seen[1]["input"] if isinstance(i, dict))

def test_a_round_whose_connection_drops_before_anything_is_drawn_is_asked_again(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    events, seen = lesson_events([lambda body: GoesQuiet(error=httpx.RemoteProtocolError),
                                  lambda body: compose_events(json.dumps(three_scenes()))])
    done = events[-1]
    assert done["type"] == "done", done
    assert len(seen) == 2 and "round retried: RemoteProtocolError" in done["stats"]["errors"]
    assert seen[0]["input"] == seen[1]["input"], "the same round is asked again"
    sections = [c for c in done["commands"] if c["type"] == "set_intelligence"][-1]["intelligence"]["tour"]["sections"]
    assert [s["id"] for s in sections] == ["one", "two", "three"]


def test_a_connection_that_drops_after_parts_are_drawn_is_not_asked_again(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    composing = compose_events(json.dumps(three_scenes()))
    deltas = [e for e in composing if e["type"] == "response.function_call_arguments.delta"]
    partial = composing[:1] + deltas[:len(deltas) * 2 // 3]  # the first scene is complete, the last is not
    events, seen = lesson_events([lambda body: GoesQuiet(partial, error=httpx.RemoteProtocolError)])
    assert any(e["type"] == "lesson" for e in events) and len(seen) == 1
    assert events[-1]["type"] == "error" and "could not reach OpenAI" in events[-1]["message"]


def test_a_repair_the_provider_refuses_is_skipped_and_the_rest_of_the_lesson_stays(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    lesson = three_scenes()
    lesson["scenes"].append(scene("broken", "distribution", ["missing-data"], [("This cannot be drawn.", "overview", [])]))
    events, seen = lesson_events([lambda body: compose_events(json.dumps(lesson)), lambda body: httpx.Response(500, json={})])
    done = events[-1]
    assert done["type"] == "done", done
    assert len(seen) == 2 and done["stats"]["failedScenes"] == 1
    assert "repair skipped: ProviderError" in done["stats"]["errors"]
    sections = [c for c in done["commands"] if c["type"] == "set_intelligence"][-1]["intelligence"]["tour"]["sections"]
    assert [s["id"] for s in sections] == ["one", "two", "three"]



def cut_off(arguments, cut, call_id="compose-1"):
    """A compose_lesson call stopped by the response limit after `cut` characters of its arguments."""
    item = {"type": "function_call", "id": "fc_1", "call_id": call_id, "name": "compose_lesson", "arguments": arguments[:cut],
            "status": "incomplete"}
    return compose_events(arguments[:cut], call_id=call_id)[:-2] + [
        {"type": "response.output_item.done", "item": item},
        {"type": "response.incomplete", "response": {"status": "incomplete", "output": [item],
                                                     "incomplete_details": {"reason": "max_output_tokens"}}}]


def test_a_lesson_cut_off_by_the_response_limit_keeps_its_drawn_parts_and_is_not_written_again(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    whole = json.dumps(three_scenes())
    events, seen = lesson_events([lambda body: cut_off(whole, whole.index('"id": "three"'))], depth="deep")
    done = events[-1]
    assert done["type"] == "done", done
    assert len(seen) == 1 and "lesson cut off at the response limit" in done["stats"]["errors"]
    sections = [c for c in done["commands"] if c["type"] == "set_intelligence"][-1]["intelligence"]["tour"]["sections"]
    assert [s["id"] for s in sections] == ["one", "two"]


def test_the_critic_has_room_to_think_and_a_reply_cut_off_changes_nothing(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    better = json.dumps({"title": "", "summary": "", "scenes": [
        scene("three", "concentration", ["ke-services-share"], [("Services lead in the cities.", "top", [])])]})

    def critic(body):
        # Reasoning counts towards the limit: with too little room the replacement bits are cut off.
        assert body["max_output_tokens"] == FIX_TOKENS >= 24000
        return cut_off(better, len(better) // 2, call_id="compose-2")
    events, seen = lesson_events([lambda body: compose_events(json.dumps(three_scenes())), critic], depth="deep")
    done = events[-1]
    assert done["type"] == "done", done
    assert len(seen) == 2 and done["stats"]["critic"]["replaced"] == 0 and "skipped" not in done["stats"]["critic"]
    sections = [c for c in done["commands"] if c["type"] == "set_intelligence"][-1]["intelligence"]["tour"]["sections"]
    assert [s["id"] for s in sections] == ["one", "two", "three"]


def test_moving_patterns_move_their_data_even_when_no_paragraph_asks():
    doc, _ = compile_all([
        scene("growth", "change", ["ke-gdp-per-person-trend"], [("Incomes rose.", "overview", []), ("Fastest in the west.", "pause", [])]),
        scene("chain", "value_chain", ["ke-cities"], [("From Nakuru to Nairobi to Mombasa.", "overview", [])],
              ["nakuru", "nairobi", "mombasa"]),
    ])
    sections = {s["id"]: s for s in doc["intelligence"]["tour"]["sections"]}

    def first(section):
        wanted = set(section["beats"][0]["actions"])
        return {a["operation"]: a["args"] for a in section["teachingActions"] if a["id"] in wanted}
    growth = sections["growth"]
    assert growth["scene"]["year"], "a change scene starts on its first year..."
    assert first(growth)["map.teach.play"]["layerId"] == growth["scene"]["layers"][0], "...and plays to the latest"
    assert len(first(sections["chain"])["map.teach.travel"]["stops"]) == 3
    assert lesson_report(doc, list(sections.values()))["metrics"]["animatedScenes"] == 2

def comtrade_mock(request):
    if request.url.params.get("cmdCode") == "AG2":
        return httpx.Response(200, json={"data": [{"partnerCode": 0, "cmdCode": "09", "primaryValue": 1.6e9},
                                                  {"partnerCode": 0, "cmdCode": "06", "primaryValue": 9.0e8}]})
    return httpx.Response(200, json={"data": [{"partnerCode": 0, "primaryValue": 8.0e9}, {"partnerCode": 800, "primaryValue": 1.2e9},
                                              {"partnerCode": 528, "primaryValue": 5.3e8}, {"partnerCode": 826, "primaryValue": 3.9e8}]})


def test_economy_questions_get_trade_flows_before_the_lesson_is_composed(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    fast_comtrade(monkeypatch)
    seen = []
    lesson = {"title": "Kenya's trade", "summary": "Summary.", "scenes": [
        scene("buyers", "flows", ["ke-export-partners"], [("Where Kenya's goods go.", "flows", [])]),
        scene("where", "concentration", ["ke-gdp"], [("Nairobi stands out.", "number", ["ke-nairobi"])], ["ke-nairobi"]),
    ]}

    def research(body):  # no tools and no text: the pipeline moves on to composing
        return [{"type": "response.completed", "response": {"status": "completed", "output": []}}]

    def compose(body):
        assert body["tool_choice"] == {"type": "function", "name": "compose_lesson"}
        assert "ke-export-partners" in body["instructions"] and "ke-export-products" in body["instructions"]
        return compose_events(json.dumps(lesson))

    async def run():
        payload = {"message": "Explain Kenya's exports", "history": [], "context": {"country": "KE", "depth": "standard"},
                   "canvas": copy.deepcopy(EMPTY), "canvasActive": True, "revision": 1}
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai([research, compose], seen))) as ai, \
                httpx.AsyncClient(transport=httpx.MockTransport(comtrade_mock)) as data:
            return [e async for e in storyboard_teach(payload, ai, data)]
    done = asyncio.run(run())[-1]
    assert done["type"] == "done", done
    assert {"ke-export-partners", "ke-export-products"} <= set(done["stats"]["prefetched"])
    layers = [c["layer"] for c in done["commands"] if c["type"] == "set_layer"]
    assert any(l["kind"] == "links" for l in layers)
    assert done["quality"]["metrics"]["animatedScenes"] >= 1


def test_comtrade_rate_limits_are_waited_out_and_current_codes_used(monkeypatch):
    fast_comtrade(monkeypatch)
    calls = []

    def handler(request):
        calls.append(request.url)
        if len(calls) == 1:
            return httpx.Response(429, json={"statusCode": 429, "message": "Rate limit is exceeded. Try again in 0 seconds."})
        return httpx.Response(200, json={"data": [{"partnerCode": 0, "primaryValue": 8.0e9}, {"partnerCode": 842, "primaryValue": 1.0e9},
                                                  {"partnerCode": 840, "primaryValue": 1.0e3}]})

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await trade.exports_by_partner("DE", client)
    result = asyncio.run(run())
    assert len(calls) == 2 and calls[0].params["reporterCode"] == "276"  # Germany today, not the pre-1991 code 280
    assert result["partners"][0]["code"] == "US"  # 842 and 840 are both the USA


def test_lessons_without_moving_data_are_flagged_for_the_critic():
    still, _ = compile_all([
        scene("a", "distribution", ["ke-gdp"], [("Output.", "overview", [])]),
        scene("b", "distribution", ["ke-population"], [("People.", "overview", [])]),
        scene("c", "distribution", ["ke-density"], [("Density.", "overview", [])]),
        scene("d", "distribution", ["ke-density"], [("Density again, around Nairobi.", "top", [])], ["ke-nairobi"]),
    ])
    report = lesson_report(still, still["intelligence"]["tour"]["sections"])
    assert report["metrics"]["animatedScenes"] == 0 and report["issues"][0].startswith("no scene animates")
    assert any(i.startswith("d: shows the same data") for i in report["issues"])
    assert report["metrics"]["views"] == 2  # the country, then the leading counties
    moving, _ = compile_all([
        scene("growth", "change", ["ke-gdp-per-person-trend"], [("Watch it change.", "change", [])]),
        scene("a", "distribution", ["ke-gdp"], [("Output.", "overview", [])]),
        scene("b", "distribution", ["ke-population"], [("People.", "overview", [])]),
        scene("c", "distribution", ["ke-density"], [("Density.", "overview", [])]),
    ])
    report = lesson_report(moving, moving["intelligence"]["tour"]["sections"])
    assert report["metrics"]["animatedScenes"] == 1 and not any(i.startswith("no scene animates") for i in report["issues"])


def test_asking_again_for_data_in_the_pack_keeps_its_ids():
    store = DatasetStore()
    data_pack("KE", store)
    before = set(store.items)
    result = asyncio.run(get_dataset({"topic": "regional_economy", "country": "KE", "indicator": "", "countries": []}, store, None))
    assert set(store.items) == before and result["datasets"][0]["id"] == "ke-gdp"


def test_a_change_scene_needs_a_dataset_with_years():
    with pytest.raises(SceneError, match="change pattern.*ke-gdp-per-person-trend"):
        compile_all([scene("mix", "change", ["ke-power-stations"], [("Stations over time.", "change", [])])])
    doc, _ = compile_all([scene("growth", "change", ["ke-gdp", "ke-gdp-per-person-trend"], [("Watch it change.", "change", [])])])
    section = doc["intelligence"]["tour"]["sections"][0]
    assert any(a["operation"] == "map.teach.play" for a in section["teachingActions"])
