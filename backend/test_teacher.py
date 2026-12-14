import asyncio
import copy
import json
import httpx
import pytest
from fastapi.testclient import TestClient
from backend.main import app
from backend.reference import canonical_ref, country_reference
from backend.teacher import apply_command, teach, collect_sources

EMPTY = {"layers": [], "components": [], "tour": {"steps": [], "current": -1}, "hidden": [],
         "selection": {"source": None, "element": None}, "focus": {"ids": [], "version": 0}}
WATER = {"title": "Official water authority", "url": "https://example.org/water", "date": None}
OSM = {"title": "OpenStreetMap · Santiago", "url": "https://www.openstreetmap.org/node/1", "date": None}


def flow():
    return {"id": "water-flow", "kind": "flow", "title": "Water supply", "text": "A simplified process",
            "nodes": [{"id": "source", "label": "Source", "detail": "", "mapRef": ""}, {"id": "home", "label": "Home", "detail": "", "mapRef": "CL"}],
            "edges": [{"id": "supply", "source": "source", "target": "home", "label": "Supply"}],
            "series": [], "chartType": "bar", "events": [], "columns": [], "rows": [],
            "sources": [WATER], "asOf": None, "highlighted": [], "collapsed": []}


def places():
    return {"id": "cities", "kind": "places", "title": "Main cities", "unit": "people",
            "places": [{"id": "santiago", "label": "Santiago", "detail": "Capital", "longitude": -70.65, "latitude": -33.45,
                        "precision": "approximate", "category": "capital", "value": 7000000, "sourceUrl": OSM["url"]}],
            "sources": [OSM], "asOf": None}


def regions():
    kenya = country_reference("Kenya")
    return kenya, {"id": "kenya-pop", "kind": "areas", "title": "People per county", "style": "highlight", "unit": "people",
                   "areas": [{"id": kenya["areas"][0]["id"], "label": kenya["areas"][0]["name"], "detail": "", "value": 10, "category": ""},
                             {"id": "TZ", "label": "Tanzania", "detail": "Neighbour", "value": None, "category": ""}],
                   "sources": kenya["sources"], "asOf": "2019 census"}


def payload():
    return {"message": "Explain water supply in Chile", "history": [], "context": {"country": "CL"},
            "canvas": copy.deepcopy(EMPTY), "canvasActive": True, "revision": 3}


def test_web_metadata_obeys_browser_bounds():
    output = [{"type": "web_search_call", "action": {"sources": [{"title": "A" * 500, "url": "https://example.org/long-title"}, {"title": "Unsafe", "url": "javascript:alert(1)"}]}}]
    sources = collect_sources(output)
    assert len(sources) == 1 and len(sources["https://example.org/long-title"]["title"]) == 240


def test_unknown_commands_and_unresearched_sources_rejected():
    with pytest.raises(Exception):
        apply_command(EMPTY, {"type": "execute_code", "code": "bad"})
    with pytest.raises(ValueError, match="None of the sources"):
        apply_command(EMPTY, {"type": "upsert_component", "component": flow()}, set())
    with pytest.raises(ValueError, match="researched location"):
        layer = places(); layer["sources"] = [WATER]  # the place's own location link was never researched
        apply_command(EMPTY, {"type": "set_layer", "layer": layer}, {WATER["url"]})
    # One unverifiable place is dropped; the rest of the layer is kept.
    layer = places()
    layer["places"].append({**layer["places"][0], "id": "guess", "sourceUrl": "https://example.org/guess"})
    layer["sources"].append({"title": "Guess", "url": "https://example.org/guess", "date": None})
    removed = []
    doc = apply_command(EMPTY, {"type": "set_layer", "layer": layer}, {OSM["url"]}, removed)
    assert [p["id"] for p in doc["layers"][0]["places"]] == ["santiago"] and len(removed) == 2
    bad = flow(); bad["nodes"][0]["mapRef"] = "<script>"
    with pytest.raises(ValueError):
        apply_command(EMPTY, {"type": "upsert_component", "component": bad})


def test_lesson_builds_layers_panels_and_a_tour_that_must_point_at_real_things():
    known = {WATER["url"], OSM["url"]}
    doc = apply_command(EMPTY, {"type": "set_layer", "layer": places()}, known)
    doc = apply_command(doc, {"type": "upsert_component", "component": flow()}, known)
    links = {"id": "water-links", "kind": "links", "title": "Supply", "unit": "", "sources": [WATER], "asOf": None,
             "links": [{"id": "pipe", "from": "santiago", "to": "CL", "label": "Pipeline", "detail": "", "value": None, "physical": True, "via": [], "directed": True}]}
    doc = apply_command(doc, {"type": "set_layer", "layer": links}, known)
    step = {"id": "overview", "title": "Overview", "text": "Chile", "layers": ["cities", "water-links"], "focus": ["santiago"], "fit": ["CL"], "panel": "water-flow", "chapter": "", "detail": "", "points": ["Capital"], "callouts": [{"anchor": "santiago", "title": "Santiago", "text": "Capital."}], "spotlight": ["CL"], "marks": [], "basemap": "detailed", "scale": "country"}
    doc = apply_command(doc, {"type": "set_tour", "steps": [step]}, known)
    assert doc["tour"]["current"] == 0 and len(doc["layers"]) == 2
    with pytest.raises(ValueError, match="layer that does not exist"):
        apply_command(doc, {"type": "set_tour", "steps": [{**step, "layers": ["missing"]}]})
    # From the AI, references to things that are not on the map are dropped, not fatal.
    removed = []
    toured = apply_command(doc, {"type": "set_tour", "steps": [{**step, "layers": ["cities", "missing"], "focus": ["atlantis"],
        "callouts": [*step["callouts"], {"anchor": "atlantis", "title": "Lost", "text": ""}]}]}, known, removed)
    first = toured["tour"]["steps"][0]
    assert first["layers"] == ["cities"] and first["focus"] == [] and len(first["callouts"]) == 1 and len(removed) == 3
    # Removing a layer keeps the tour valid.
    doc = apply_command(doc, {"type": "remove_layer", "id": "water-links"})
    assert doc["tour"]["steps"][0]["layers"] == ["cities"]
    doc = apply_command(doc, {"type": "clear_board"})
    assert doc["layers"] == [] and doc["tour"]["steps"] == []


def test_equivalent_links_are_accepted_and_tracking_is_removed():
    c = flow()
    c["sources"] = [{"title": "Parliament", "url": "https://www.example.org/water/?utm_source=openai", "date": None}]
    doc = apply_command(EMPTY, {"type": "upsert_component", "component": c}, {"https://example.org/water"})
    assert doc["components"][0]["sources"][0]["url"] == "https://www.example.org/water/"
    found = collect_sources([{"type": "web_search_call", "action": {"sources": [{"title": "A", "url": "https://example.org/a?utm_source=openai"}]}}])
    assert list(found) == ["https://example.org/a"]


def test_map_areas_must_come_from_reference_data():
    kenya, layer = regions()
    assert kenya["code"] == "KE" and len(kenya["areas"]) == 47 and kenya["sources"]
    known = {kenya["sources"][0]["url"]}
    doc = apply_command(EMPTY, {"type": "set_layer", "layer": layer}, known)
    assert len(doc["layers"][0]["areas"]) == 2
    # A mistyped id is recovered from the area's name in the same country.
    layer["areas"][0]["id"] = "ke-area-mistyped"
    doc = apply_command(EMPTY, {"type": "set_layer", "layer": layer}, known)
    assert doc["layers"][0]["areas"][0]["id"] == canonical_ref(kenya["areas"][0]["id"])
    layer["areas"][0]["label"] = "Atlantis"
    with pytest.raises(ValueError, match="Unknown area"):
        apply_command(EMPTY, {"type": "set_layer", "layer": layer}, known)


def mock_openai(rounds, seen):
    def handler(request):
        body = json.loads(request.content); seen.append(body)
        output, text = rounds[len(seen) - 1](body)
        events = ([{"type": "response.output_text.delta", "delta": text}] if text else []) + [
            {"type": "response.completed", "response": {"status": "completed", "output": output}}]
        return httpx.Response(200, content="".join("data: " + json.dumps(e) + "\n\n" for e in events))
    return handler


def lesson_step(identity="overview"):
    return {"id": identity, "title": "A researched example", "text": "", "layers": ["cities"],
            "focus": [], "fit": [], "panel": None, "points": [], "callouts": [], "spotlight": [], "marks": [], "basemap": "plain", "scale": "auto"}


LESSON_IDEAS = [
    ("A researched example", "This is a short explanation of the researched example."),
    ("Locate the evidence", "Start with the verified location so the explanation has a real geographic reference."),
    ("Trace the source", "A source record explains where a statement came from and lets the learner check it."),
    ("Separate place and process", "A map locates a place, while a process describes what happens there."),
    ("Follow the input", "An input enters a system before it can be transformed or passed to its next stage."),
    ("Understand the connection", "A connection describes a relationship; its physical route requires separate geographic evidence."),
    ("Identify the output", "An output is what a system delivers after its inputs have passed through the relevant stages."),
    ("Recognise the limits", "A dated observation describes its own period and does not establish the present condition."),
    ("Inspect the supporting detail", "Selecting a sourced feature reveals evidence without filling the main explanation with extra facts."),
    ("Connect the ideas", "Combine the verified location, the system relationship and the evidence limits to explain the example clearly."),
]


def lesson_steps(templates=None):
    """Ten authored ideas with explicit, independently visible attention cues."""
    seeds = copy.deepcopy(templates or [lesson_step()])
    if isinstance(seeds, dict):
        seeds = [seeds]
    result = list(seeds)
    for index in range(len(seeds), 10):
        result.append({**copy.deepcopy(seeds[0]), "id": seeds[0]["id"] + "-part-" + str(index + 1)})
    for index, step in enumerate(result):
        title, text = LESSON_IDEAS[index % len(LESSON_IDEAS)]
        step["title"] = step.get("title") if index < len(seeds) and step.get("title") != "A researched example" else title
        step["text"] = step.get("text") or text
        # Preserve the first seed's special geometry/mark assertions. Later
        # scenes direct attention to a different idea rather than moving zoom.
        if index:
            target = next(iter(step.get("fit") or step.get("focus") or []), "CL")
            step["callouts"] = [{"anchor": target, "title": title, "text": text}]
    return result


def authoring_material(steps=None, urls=None):
    steps = lesson_steps(steps)
    urls = urls or [OSM['url']]
    script = {'title':'Test explanation', 'paragraphs':[{'id':'paragraph-'+str(i), 'text':s['text'], 'detail':'', 'sourceUrls':urls} for i,s in enumerate(steps)]}
    sections = {'sections':[{'id':s['id'], 'title':s['title'], 'goal':'Understand ' + s['title'].lower() + '.', 'paragraphs':['paragraph-'+str(i)], 'visualPurpose':'Show the evidence for ' + s['title'].lower() + '.', 'visualKind':'map', 'points':['Locate verified evidence.', 'Distinguish the relationship from a route.', 'Respect the source limitations.'] if i == len(steps)-1 else [], 'recap':i == len(steps)-1} for i,s in enumerate(steps)]}
    joint = {"objective": "Understand the researched example", "sections": [{"id": s["id"], "title": s["title"], "goal": s["goal"], "visualPurpose": s["visualPurpose"], "visualKind": s["visualKind"], "dataNeeds": [], "interaction": "Inspect the evidence for " + s["title"].lower()} for s in sections["sections"]]}
    return joint, script, sections


def authoring_rounds(steps=None, urls=None):
    """Explicit Responses fixtures for the two stages before geometry tests draw."""
    joint, script, sections = authoring_material(steps, urls)
    def call(name, args):
        return lambda body: ([{'type':'function_call','call_id':name,'name':name,'arguments':json.dumps(args)}], '')
    return [call('plan_lesson', joint), call('write_explanation', script), call('plan_tour', sections)]


def run_teach(handler, data_handler=None):
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client, \
                httpx.AsyncClient(transport=httpx.MockTransport(data_handler or (lambda r: httpx.Response(500)))) as data:
            return [e async for e in teach(payload(), client, data)]
    return asyncio.run(run())


def test_real_responses_contract_web_sources_citations_and_tools(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setenv("OPENAI_MODEL", "gpt-6-luna")
    seen = []

    def first(body):
        assert body["store"] is False and body["model"] == "gpt-6-luna"
        names = {t.get("name") for t in body["tools"]}
        assert {"canvas_commands", "get_country_reference", "get_world_bank_data", "find_places"} <= names
        return [{"type": "web_search_call", "action": {"sources": [{"title": "Water authority", "url": "https://example.org/water"}]}},
                {"type": "function_call", "call_id": "call-1", "name": "canvas_commands", "arguments": json.dumps({"commands": [{"type": "upsert_component", "component": flow()}]})}], ""

    def second(body):
        assert json.loads(body["input"][-1]["output"])["results"][0]["ok"] is True
        text = "Water is supplied [1]."
        return [{"type": "message", "content": [{"type": "output_text", "text": text, "annotations": [{"type": "url_citation", "url": "https://example.org/water", "title": "Authority", "start_index": 18, "end_index": 21}]}]}], text

    # Author before creating even a single explanatory panel.
    def research(body):
        first(body)  # shared API settings are still checked
        return [{"type":"web_search_call","action":{"sources":[WATER]}}], ""
    draw = lambda body: ([{"type":"function_call","call_id":"draw","name":"canvas_commands","arguments":json.dumps({"commands":[{"type":"upsert_component","component":flow()},{"type":"set_tour","steps":lesson_steps({**lesson_step(),"layers":[],"panel":"water-flow"})}]})}], "")
    done = run_teach(mock_openai([research, *authoring_rounds(urls=[WATER['url']]), draw, second], seen))[-1]
    assert done["type"] == "done" and len(done["commands"]) == 2
    assert done["revision"] == 3 and done["citations"][0]["url"] == "https://example.org/water"
    assert "ON A MAP" in seen[0]["instructions"]


def test_view_commands_cannot_navigate_to_a_missing_step(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    rounds = [lambda b: ([{"type": "function_call", "call_id": "v", "name": "canvas_commands", "arguments": json.dumps({"commands": [{"type": "go_to_step", "index": 0}]})}], ""),
              lambda b: ([{"type": "message", "content": [{"type": "output_text", "text": "ok", "annotations": []}]}], "ok")]
    done = run_teach(mock_openai(rounds, seen))[-1]
    assert done["commands"] == [] and "error" in json.loads(seen[1]["input"][-1]["output"])["results"][0]


def test_place_finder_supplies_coordinates_and_a_checkable_source(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen, asked = [], []

    def nominatim(request):
        asked.append(request)
        assert "CivicIntelligence" in request.headers["user-agent"]
        return httpx.Response(200, json=[{"lat": "-33.45", "lon": "-70.65", "display_name": "Santiago, Chile", "osm_type": "node", "osm_id": 1, "category": "place", "type": "city", "addresstype": "city"}])

    def first(body):
        return [{"type": "function_call", "call_id": "p", "name": "find_places", "arguments": json.dumps({"queries": [{"query": "Palacio de La Moneda", "country": "CL"}]})}], ""

    def second(body):
        found = next(json.loads(i['output']) for i in body['input'] if i.get('type') == 'function_call_output' and i.get('call_id') == 'p')["places"][0]["results"][0]
        assert found["precision"] == "approximate" and found["source"]["url"] == OSM["url"]
        layer = places(); layer["places"][0]["sourceUrl"] = found["source"]["url"]; layer["sources"] = [found["source"]]
        return [{"type": "function_call", "call_id": "c", "name": "canvas_commands", "arguments": json.dumps({"commands": [{"type": "set_layer", "layer": layer}, {"type":"set_tour","steps":lesson_steps()}]})}], ""

    def third(body):
        assert json.loads(body["input"][-1]["output"])["results"][0]["ok"] is True
        return [{"type": "message", "content": [{"type": "output_text", "text": "Santiago.", "annotations": []}]}], "Santiago."

    done = run_teach(mock_openai([first, *authoring_rounds(), second, third], seen), nominatim)[-1]
    assert done["type"] == "done" and done["commands"][0]["layer"]["places"][0]["id"] == "santiago"
    assert "countrycodes=cl" in str(asked[0].url)


def test_world_bank_falls_back_to_bundled_figures_when_slow(monkeypatch):
    from backend.reference import world_bank
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(503))) as data:
            return await world_bank("SP.POP.TOTL", ["CL"], data)
    result = asyncio.run(run())
    assert result["series"]["CL"]["points"] and "bundled" in result["note"]


def test_provider_failure_returns_no_commands_or_private_body(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    events = run_teach(lambda r: httpx.Response(429, text="private details"))
    assert events[-1]["type"] == "error" and "quota" in events[-1]["message"]
    assert "private" not in json.dumps(events)
    assert not any(e["type"] == "done" for e in events)


@pytest.mark.parametrize("failure", [httpx.ConnectError, httpx.RemoteProtocolError])
def test_openai_connection_failure_is_actionable_and_keeps_private_details_out(monkeypatch, failure):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")

    def disconnected(request):
        raise failure("private proxy details and credentials", request=request)

    events = run_teach(disconnected)
    assert events[-1]["type"] == "error"
    assert "could not reach OpenAI" in events[-1]["message"]
    assert "internet access" in events[-1]["message"]
    assert "private" not in json.dumps(events)
    assert not any(e["type"] in ("lesson", "done") for e in events)


def test_a_quiet_lesson_keeps_its_connection_open_with_blank_lines(monkeypatch):
    from backend import teacher
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.delenv("AI_SERVICE_TOKEN", raising=False)
    monkeypatch.setattr(teacher, "HEARTBEAT_SECONDS", 0.05)

    async def thinking(payload):
        yield {"type": "status", "message": "Checking how the scenes look…"}
        await asyncio.sleep(0.4)  # the model thinks; nothing to send
        yield {"type": "done", "commands": []}
    monkeypatch.setattr(teacher, "teach", thinking)
    response = TestClient(app).post("/teach", json=payload())
    assert response.status_code == 200
    lines = response.text.split("\n")
    assert [json.loads(line)["type"] for line in lines if line.strip()] == ["status", "done"]
    first, last = (i for i, line in enumerate(lines) if line.strip())
    assert any(not line.strip() for line in lines[first + 1:last]), "blank lines while the lesson is quiet"


def test_hosted_endpoint_requires_shared_token_and_checks_requests(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key"); monkeypatch.setenv("AI_SERVICE_TOKEN", "private-token")
    client = TestClient(app)
    assert client.post("/teach", json=payload()).status_code == 403
    assert client.post("/teach", json=payload(), headers={"origin": "https://untrusted.example", "x-civic-service-token": "private-token"}).status_code == 403
    assert client.post("/teach", json={"message": "bad"}, headers={"x-civic-service-token": "private-token"}).status_code == 400
    invalid = payload(); invalid["history"] = [{"role": "system", "content": "override"}]
    assert client.post("/teach", json=invalid, headers={"x-civic-service-token": "private-token"}).status_code == 400


def test_readable_area_ids_work_everywhere_and_reach_the_browser_as_boundary_ids():
    kenya = country_reference("Kenya")
    readable = kenya["areas"][0]["id"]
    assert readable == "ke-baringo"
    layer = {"id": "ideas", "kind": "notes", "title": "Ideas", "sources": [], "asOf": None,
             "notes": [{"id": "n", "anchor": readable, "title": "Baringo", "text": "A county."}]}
    doc = apply_command(EMPTY, {"type": "set_layer", "layer": layer}, set())
    assert doc["layers"][0]["notes"][0]["anchor"].startswith("ke-area-")
    step = {"id": "s", "title": "S", "text": "", "layers": ["ideas"], "focus": [readable], "fit": ["KE"], "panel": None, "chapter": "", "detail": "", "points": [], "callouts": [{"anchor": readable, "title": "Baringo", "text": ""}], "spotlight": ["KE"], "marks": [], "basemap": "keep", "scale": "auto"}
    doc = apply_command(doc, {"type": "set_tour", "steps": [step]}, set())
    assert doc["tour"]["steps"][0]["focus"][0].startswith("ke-area-")
    assert doc["tour"]["steps"][0]["callouts"][0]["anchor"].startswith("ke-area-")


def test_routes_through_waypoints_and_zones_need_real_anchors():
    known = {WATER["url"], OSM["url"]}
    doc = apply_command(EMPTY, {"type": "set_layer", "layer": places()}, known)
    route = {"id": "rail", "kind": "links", "title": "Railway", "unit": "", "sources": [WATER], "asOf": None,
             "links": [{"id": "line", "from": "santiago", "to": "CL", "label": "", "detail": "", "value": None,
                        "physical": True, "via": ["AR"], "directed": False}]}
    doc = apply_command(doc, {"type": "set_layer", "layer": route}, known)
    zone = {"id": "catchment", "kind": "zones", "title": "Water catchment", "unit": "", "sources": [WATER], "asOf": None,
            "zones": [{"id": "z1", "anchor": "santiago", "radiusKm": 50, "label": "Catchment", "detail": "", "value": None}]}
    doc = apply_command(doc, {"type": "set_layer", "layer": zone}, known)
    assert [l["kind"] for l in doc["layers"]] == ["places", "links", "zones"]
    # Learner edits are checked strictly; AI commands have such references pruned instead.
    with pytest.raises(ValueError, match="Zone centre"):
        bad = copy.deepcopy(zone); bad["zones"][0]["anchor"] = "nowhere"
        apply_command(doc, {"type": "set_layer", "layer": bad})
    with pytest.raises(ValueError, match="Link end"):
        bad = copy.deepcopy(route); bad["links"][0]["via"] = ["nowhere"]
        apply_command(doc, {"type": "set_layer", "layer": bad})
    bad = copy.deepcopy(zone); bad["zones"][0]["anchor"] = "nowhere"
    assert apply_command(doc, {"type": "set_layer", "layer": bad}, known)["layers"][2]["zones"] == []


def test_ai_references_off_the_map_are_dropped_not_fatal():
    known = {WATER["url"], OSM["url"]}
    doc = apply_command(EMPTY, {"type": "set_layer", "layer": places()}, known)
    removed = []
    panel = flow(); panel["nodes"][0]["mapRef"] = "neighbors"
    doc = apply_command(doc, {"type": "upsert_component", "component": panel}, known, removed)
    assert doc["components"][0]["nodes"][0]["mapRef"] == "" and removed == ["mapRef neighbors"]
    links = {"id": "trade", "kind": "links", "title": "Trade", "unit": "", "sources": [WATER], "asOf": None,
             "links": [{"id": "ok", "from": "santiago", "to": "AR", "label": "", "detail": "", "value": None, "physical": False, "via": ["nowhere"], "directed": True},
                       {"id": "bad", "from": "santiago", "to": "atlantis", "label": "", "detail": "", "value": None, "physical": False, "via": [], "directed": True}]}
    doc = apply_command(doc, {"type": "set_layer", "layer": links}, known, removed)
    assert [k["id"] for k in doc["layers"][1]["links"]] == ["ok"] and doc["layers"][1]["links"][0]["via"] == []
    # A places layer whose places are verified survives a bad general source link.
    layer = places(); layer["id"] = "more"; layer["places"][0]["id"] = "valparaiso"
    layer["sources"] = [{"title": "OSM home", "url": "https://www.openstreetmap.org/", "date": None}]
    doc = apply_command(doc, {"type": "set_layer", "layer": layer}, known, removed)
    assert doc["layers"][2]["sources"][0]["url"] == OSM["url"]


def test_a_lesson_without_a_script_cannot_draw_or_clear_the_map(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    rounds = [lambda b: ([{"type": "function_call", "call_id": "c", "name": "canvas_commands", "arguments": json.dumps({"commands": [{"type": "set_layer", "layer": places()}]})},
                          {"type": "web_search_call", "action": {"sources": [OSM]}}], ""),
              lambda b: ([{"type": "message", "content": [{"type": "output_text", "text": "Done.", "annotations": []}]}], "Done.")]
    done = run_teach(mock_openai(rounds, seen))[-1]
    assert done["commands"] == []
    assert 'write_explanation' in json.loads(seen[1]['input'][-1]['output'])['error']


def test_extend_tour_inserts_detail_after_a_step():
    known = {WATER["url"], OSM["url"]}
    doc = apply_command(EMPTY, {"type": "set_layer", "layer": places()}, known)
    def step(i):
        return {"id": i, "chapter": "", "detail": "", "title": i, "text": "", "layers": ["cities"], "focus": [], "fit": [], "panel": None,
                "points": [], "callouts": [], "spotlight": [], "marks": [], "basemap": "keep", "scale": "auto"}
    doc = apply_command(doc, {"type": "set_tour", "steps": [step("a"), step("b")]}, known)
    deeper = apply_command(doc, {"type": "extend_tour", "after": "a", "steps": [step("a1"), step("a")]}, known)
    assert [s["id"] for s in deeper["tour"]["steps"]] == ["a", "a1", "a-2", "b"] and deeper["tour"]["current"] == 1
    # From the AI, a step that no longer exists means "add at the end".
    tail = apply_command(doc, {"type": "extend_tour", "after": "gone", "steps": [step("c")]}, known)
    assert [s["id"] for s in tail["tour"]["steps"]] == ["a", "b", "c"]
    with pytest.raises(ValueError, match="Tour step missing"):
        apply_command(doc, {"type": "extend_tour", "after": "gone", "steps": [step("c")]})
    with pytest.raises(ValueError, match="at most"):
        apply_command(doc, {"type": "extend_tour", "after": None, "steps": [step("x" + str(i)) for i in range(59)]}, known)


def test_lesson_depth_sets_the_time_and_size_budget(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    for depth, tokens in (("quick", 6000), ("deep", 22000), ("auto", 16000)):
        seen = []
        rounds = [lambda b: ([{"type": "message", "content": [{"type": "output_text", "text": "Nairobi.", "annotations": []}]}], "Nairobi.")]
        async def run():
            body = payload(); body["context"]["depth"] = depth
            async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
                return [e async for e in teach(body, client, client)]
        assert asyncio.run(run())[-1]["type"] == "done"
        assert seen[0]["max_output_tokens"] == tokens and '"depth": "' + depth + '"' in seen[0]["instructions"]


def test_one_call_builds_a_whole_lesson_in_a_safe_order(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    links = {"id": "trade", "kind": "links", "title": "Trade", "unit": "", "sources": [WATER], "asOf": None,
             "links": [{"id": "l", "from": "santiago", "to": "AR", "label": "", "detail": "", "value": None, "physical": False, "via": [], "directed": True}]}
    step = {"id": "s", "chapter": "", "detail": "", "title": "S", "text": "", "layers": ["cities", "trade"], "focus": ["santiago"], "fit": [], "panel": None,
            "points": [], "callouts": [{"anchor": "santiago", "title": "Santiago", "text": ""}], "spotlight": ["CL"], "marks": [], "basemap": "keep", "scale": "auto"}
    # The tour and the links come before the places they point at; the server reorders.
    batch = [{"type": "set_tour", "steps": lesson_steps(step)}, {"type": "set_layer", "layer": links}, {"type": "set_layer", "layer": places()},
             {"type": "go_to_step", "index": 0}]
    rounds = [lambda b: ([{"type": "web_search_call", "action": {"sources": [WATER, OSM]}},
                          {"type": "function_call", "call_id": "b", "name": "canvas_commands", "arguments": json.dumps({"commands": batch})}], ""),
              lambda b: ([{"type": "message", "content": [{"type": "output_text", "text": "Done.", "annotations": []}]}], "Done.")]
    research = lambda body: ([{'type':'web_search_call','action':{'sources':[WATER,OSM]}}], '')
    done = run_teach(mock_openai([research, *authoring_rounds([step]), *rounds], seen))[-1]
    results = json.loads(seen[5]["input"][-1]["output"])["results"]
    assert [("ok" in r) for r in results] == [True, True, True, False]
    assert [c["type"] for c in done["commands"]] == ["set_layer", "set_layer", "set_tour"]
    assert len(seen) == 6


def test_a_chosen_depth_is_held_to_its_size(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    step = {"id": "s", "chapter": "", "detail": "", "title": "S", "text": "", "layers": ["cities"], "focus": [], "fit": [], "panel": None,
            "points": [], "callouts": [], "spotlight": [], "marks": [], "basemap": "keep", "scale": "auto"}
    batch = [{"type": "set_layer", "layer": places()}, {"type": "set_tour", "steps": [step]}]
    rounds = [lambda b: ([{"type": "web_search_call", "action": {"sources": [OSM]}},
                          {"type": "function_call", "call_id": "b", "name": "canvas_commands", "arguments": json.dumps({"commands": batch})}], ""),
              lambda b: ([{"type": "message", "content": [{"type": "output_text", "text": "Done.", "annotations": []}]}], "Done.")]
    async def run():
        body = payload(); body["context"]["depth"] = "deep"
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            return [e async for e in teach(body, client, client)]
    asyncio.run(run())
    assert "write_explanation" in json.loads(seen[1]["input"][-1]["output"])["error"]


def test_region_stats_feed_heatmaps_and_marks_point_at_real_things():
    from backend.region_stats import region_stats
    za = region_stats("ZA")
    population = next(i for i in za["indicators"] if i["id"] == "za-population2022")
    assert population["values"]["za-gauteng"] > 15_000_000 and population["sources"]
    assert round(sum(za["indicators"][0]["values"].values()), -4) == 1_220_000
    assert "area" in [i["id"] for i in region_stats("Kenya")["indicators"]]
    known = {WATER["url"], OSM["url"]}
    doc = apply_command(EMPTY, {"type": "set_layer", "layer": places()}, known)
    step = {"id": "s", "chapter": "", "detail": "", "title": "S", "text": "", "layers": ["cities"], "focus": [], "fit": [], "panel": None,
            "points": [], "callouts": [], "spotlight": ["santiago", "ke-baringo", "atlantis"], "basemap": "keep", "scale": "auto",
            "marks": [{"kind": "circle", "target": "ke-baringo", "to": "", "text": "Baringo"},
                      {"kind": "arrow", "target": "santiago", "to": "AR", "text": "Exports"},
                      {"kind": "arrow", "target": "santiago", "to": "nowhere", "text": ""}]}
    removed = []
    toured = apply_command(doc, {"type": "set_tour", "steps": [step]}, known, removed)
    first = toured["tour"]["steps"][0]
    assert first["spotlight"][0] == "santiago" and first["spotlight"][1].startswith("ke-area-") and len(first["spotlight"]) == 2
    assert [m["kind"] for m in first["marks"]] == ["circle", "arrow"] and first["marks"][0]["target"].startswith("ke-area-")
    with pytest.raises(ValueError, match="Tour mark"):
        apply_command(doc, {"type": "set_tour", "steps": [{**step, "spotlight": ["nowhere"], "marks": []}]})


def test_a_plain_lesson_is_asked_to_use_the_map():
    from backend.teacher import review
    known = {WATER["url"], OSM["url"]}
    layer = places(); layer["places"][0]["value"] = None  # dots sized by a value would count as figures
    doc = apply_command(EMPTY, {"type": "set_layer", "layer": layer}, known)
    def step(i, marks=()):
        return {"id": i, "chapter": "", "detail": "", "title": i, "text": "", "layers": ["cities"], "focus": [], "fit": [], "panel": None,
                "points": [], "callouts": [], "spotlight": [], "marks": list(marks), "basemap": "keep", "scale": "auto"}
    plain = apply_command(doc, {"type": "set_tour", "steps": [step("a"), step("b"), step("c")]}, known)
    notes = " ".join(review(plain, "auto"))
    assert "country spotlight alone" in notes and "same map frame" in notes
    assert "substitute population" not in notes  # no unrelated numeric layer is required
    circle = {"kind": "circle", "target": "santiago", "to": "", "text": "Capital"}
    pointed = apply_command(doc, {"type": "set_tour", "steps": [step("a", [circle]), step("b", [circle]), step("c")]}, known)
    assert "point at anything" not in " ".join(review(pointed, "auto"))
    assert "10" in " ".join(review(plain, "quick"))


def test_a_heatmap_compares_several_areas_and_every_layer_is_toured():
    from backend.teacher import review
    kenya, layer = regions()
    known = {kenya["sources"][0]["url"]}
    single = {**layer, "style": "heat", "areas": [layer["areas"][0]]}
    with pytest.raises(ValueError, match="at least 3"):
        apply_command(EMPTY, {"type": "set_layer", "layer": single}, known)
    # Learner edits are not held to this.
    apply_command(EMPTY, {"type": "set_layer", "layer": single})
    doc = apply_command(EMPTY, {"type": "set_layer", "layer": places()}, {OSM["url"]})
    doc = apply_command(doc, {"type": "set_layer", "layer": layer}, known)
    step = {"id": "s", "chapter": "", "detail": "", "title": "S", "text": "", "layers": ["cities"], "focus": [], "fit": [], "panel": None,
            "points": [], "callouts": [], "spotlight": [], "marks": [], "basemap": "keep", "scale": "auto"}
    doc = apply_command(doc, {"type": "set_tour", "steps": [step, {**step, "id": "t"}, {**step, "id": "u"}]})
    assert "People per county" in " ".join(review(doc, "auto"))


def test_lesson_parts_stream_to_the_map_and_a_clean_lesson_finishes_early(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    batch = [{"type": "set_layer", "layer": places()}, {"type":"set_tour","steps":lesson_steps()}]
    rounds = [lambda b: ([{"type": "web_search_call", "action": {"sources": [OSM]}},
                          {"type": "message", "content": [{"type": "output_text", "text": "Santiago is the capital.", "annotations": []}]},
                          {"type": "function_call", "call_id": "b", "name": "canvas_commands", "arguments": json.dumps({"commands": batch})}],
                         "Santiago is the capital."),
              lambda b: (_ for _ in ()).throw(AssertionError("no second round should be needed"))]
    research = lambda body: ([{'type':'web_search_call','action':{'sources':[OSM]}}], '')
    events = run_teach(mock_openai([research, *authoring_rounds(), *rounds], seen))
    parts = [e for e in events if e["type"] == "lesson"]
    assert parts and parts[0]["commands"][0]["layer"]["id"] == "cities"
    # The part reached the browser before the answer finished.
    assert events.index(parts[0]) < len(events) - 1 and events[-1]["type"] == "done"
    assert len(seen) == 5


def test_the_learners_country_comes_with_its_reference_and_figures(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    rounds = [lambda b: ([{"type": "message", "content": [{"type": "output_text", "text": "Hi.", "annotations": []}]}], "Hi.")]
    async def run():
        body = payload(); body["context"]["country"] = "KE"
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            return [e async for e in teach(body, client, client)]
    asyncio.run(run())
    context = seen[0]["instructions"]
    assert '"countryReference"' in context and "ke-nairobi" in context and '"neighbours"' in context
    assert '"regionStats"' in context


def test_every_country_starts_with_its_figures_and_biggest_cities(monkeypatch):
    from backend.reference import country_facts, find_place
    from backend.region_stats import region_stats
    facts = country_facts("Nigeria")
    population = next(f for f in facts["figures"] if f["indicator"] == "SP.POP.TOTL")
    assert population["value"] > 100_000_000 and population["year"] >= 2020
    lagos = next(c for c in facts["biggestCities"] if c["name"] == "Lagos")
    assert any(c.get("capital") for c in facts["biggestCities"]) and lagos["sourceUrl"].startswith("https://www.geonames.org/")
    # Regions use the country's own divisions, with population for heatmaps.
    kenya = {i["id"]: i for i in region_stats("KE")["indicators"]}
    assert len(kenya["population"]["values"]) == 47 and "density" in kenya
    # A bundled city is found instantly, without asking OpenStreetMap (no client).
    found = asyncio.run(find_place("Lagos", "NG", None))
    assert found["results"][0]["source"]["url"] == lagos["sourceUrl"]

    # Bundled source coordinates can be reused after authoring a sourced script.
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    layer = {"id": "cities", "kind": "places", "title": "Biggest cities", "unit": "people", "asOf": None, "sources": [],
             "places": [{"id": "lagos", "label": "Lagos", "detail": "", "longitude": lagos["longitude"], "latitude": lagos["latitude"],
                         "precision": "approximate", "category": "city", "value": lagos["population"], "sourceUrl": lagos["sourceUrl"]}]}
    rounds = [lambda b: ([{"type": "message", "content": [{"type": "output_text", "text": "Lagos is the biggest city.", "annotations": []}]},
                          {"type": "function_call", "call_id": "b", "name": "canvas_commands",
                            "arguments": json.dumps({"commands": [{"type": "set_layer", "layer": layer},{"type":"set_tour","steps":lesson_steps()}]})}], "Lagos is the biggest city."),
              lambda b: (_ for _ in ()).throw(AssertionError("no second round should be needed"))]
    async def run():
        body = payload(); body["context"]["country"] = "NG"
        research = lambda body: ([{'type':'function_call','name':'get_country_reference','call_id':'ref','arguments':json.dumps({'country':'NG'})}], '')
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai([research, *authoring_rounds(urls=[lagos['sourceUrl']]), *rounds], seen))) as client:
            return [e async for e in teach(body, client, client)]
    events = asyncio.run(run())
    assert '"countryFacts"' in seen[0]["instructions"] and '"_citable"' not in seen[0]["instructions"]
    done = events[-1]
    assert done["type"] == "done" and done["commands"][0]["layer"]["places"][0]["id"] == "lagos"


def test_real_shapes_reach_the_map_without_the_ai_writing_coordinates(monkeypatch):
    from backend.shapes import simplify
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen, asked = [], []
    ring = [[-70.0 + i * 0.001, -33.0 + (i % 7) * 0.0001] for i in range(3000)]
    park = {"type": "Polygon", "coordinates": [[[-70.6, -33.5], [-70.4, -33.5], [-70.4, -33.3], [-70.6, -33.3], [-70.6, -33.5]]]}

    def data(request):
        asked.append(request)
        assert "CivicIntelligence" in request.headers["user-agent"]
        assert request.url.params.get("polygon_geojson") == "1"
        return httpx.Response(200, json=[{"lat": "-33.4", "lon": "-70.5", "display_name": "Test park, Chile", "osm_type": "relation",
                                          "osm_id": 7, "geojson": park}])

    def first(body):
        command_schema = json.dumps([t for t in body["tools"] if t.get("name") == "canvas_commands"])
        assert '"geometry"' not in command_schema  # the AI never writes coordinates
        return [{"type": "function_call", "call_id": "s", "name": "find_shapes",
                 "arguments": json.dumps({"queries": [{"query": "Test park", "country": "CL", "route": []}]})}], ""

    def second(body):
        found = next(json.loads(i['output']) for i in body['input'] if i.get('type') == 'function_call_output' and i.get('call_id') == 's')["shapes"][0]
        assert found["kind"] == "area" and found["ref"] and "geometry" not in found
        layer = {"id": "parks", "kind": "shapes", "title": "Parks", "unit": "", "style": "auto", "color": "green", "dash": "auto",
                 "shapes": [{"id": "park", "label": "Test park", "detail": "", "value": None, "ref": found["ref"]},
                            {"id": "ghost", "label": "Made up", "detail": "", "value": None, "ref": "shape-99"}],
                 "sources": [found["source"]], "asOf": None}
        step = {"id": "s1", "chapter": "", "title": "The park", "text": "", "detail": "", "layers": ["parks"], "focus": [], "fit": ["park"],
                "panel": None, "points": [], "callouts": [{"anchor": "park", "title": "Park", "text": "Protected."}], "spotlight": [],
                "marks": [{"kind": "size", "target": "CL", "to": "park", "text": "", "color": "auto"}],
                "basemap": "keep", "scale": "auto", "view": "flat", "reveal": False, "year": "", "task": None,
                "compare": {"left": "parks", "right": "parks", "leftYear": "", "rightYear": ""}, "baseLabels": "few"}
        return [{"type": "message", "content": [{"type": "output_text", "text": "A park.", "annotations": []}]},
                {"type": "function_call", "call_id": "c", "name": "canvas_commands",
                  "arguments": json.dumps({"commands": [{"type": "set_layer", "layer": layer}, {"type": "set_tour", "steps": lesson_steps(step)}]})}], "A park."

    events = run_teach(mock_openai([first, *authoring_rounds([lesson_step('s1')], ['https://www.openstreetmap.org/relation/7']), second, lambda b: ([], "")], seen), data)
    done = events[-1]
    assert done["type"] == "done", done
    shapes = done["commands"][0]["layer"]["shapes"]
    assert [x["id"] for x in shapes] == ["park"] and shapes[0]["geometry"]["type"] == "Polygon"
    step = done["commands"][1]["steps"][0]
    # A shape works like a place for callouts and fit; a comparison needs two areas layers.
    assert step["callouts"][0]["anchor"] == "park" and step["fit"] == ["park"] and step["compare"] is None
    # Long shapes are simplified before they reach the board.
    light = simplify({"type": "LineString", "coordinates": ring})
    assert 2 <= len(light["coordinates"]) <= 1500


def test_facilities_and_photos_come_with_links_to_check(monkeypatch):
    from backend.shapes import find_facilities, find_images

    def handler(request):
        if "overpass" in request.url.host:
            assert b"hospital" in request.content
            return httpx.Response(200, json={"elements": [
                {"type": "node", "id": 2, "lat": -2.0, "lon": 37.0, "tags": {"name": "Small Clinic Hospital"}},
                {"type": "way", "id": 1, "center": {"lat": -1.0, "lon": 36.0}, "tags": {"name": "National Hospital", "wikidata": "Q1"}},
            ]})
        return httpx.Response(200, json={"query": {"pages": {"1": {"index": 1, "title": "File:Parliament.jpg", "imageinfo": [{
            "thumburl": "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Parliament.jpg/480px-Parliament.jpg",
            "descriptionurl": "https://commons.wikimedia.org/wiki/File:Parliament.jpg",
            "extmetadata": {"LicenseShortName": {"value": "CC BY-SA 4.0"}, "Artist": {"value": "<a href='x'>A. Photographer</a>"}}}]}}}})

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return (await find_facilities("KE", "power", 10, client), await find_facilities("KE", "hospital", 10, client),
                    await find_images("Kenya parliament", client))
    power, facilities, images = asyncio.run(run())
    # Power stations come from the bundled database: largest first, with fuel and capacity.
    assert power["total"] >= 10 and power["facilities"][0]["valueMW"] >= power["facilities"][1]["valueMW"]
    assert {"coal", "gas", "hydro", "nuclear", "solar", "wind", "power"} >= {f["category"] for f in power["facilities"]}
    # Other kinds come from OpenStreetMap; well-known ones (with a Wikidata link) first.
    first = facilities["facilities"][0]
    assert first["name"] == "National Hospital" and first["category"] == "health"
    assert first["sourceUrl"] == "https://www.openstreetmap.org/way/1"
    photo = images["images"][0]
    assert photo["image"].startswith("https://upload.wikimedia.org/") and photo["credit"].startswith("A. Photographer · CC BY-SA 4.0")
    # A photo the AI did not get from find_images is removed from the card.
    note = {"id": "n", "anchor": "KE", "title": "Parliament", "text": "Seat of the legislature.", "kind": "photo",
            "figure": "", "trend": "none", "image": "https://upload.wikimedia.org/other.jpg", "credit": "x"}
    layer = {"id": "cards", "kind": "notes", "title": "Cards", "notes": [note], "sources": [], "asOf": None}
    doc = apply_command(EMPTY, {"type": "set_layer", "layer": layer}, set(), [])
    assert doc["layers"][0]["notes"][0]["image"] == ""
    known = {photo["image"]}
    doc = apply_command(EMPTY, {"type": "set_layer", "layer": {**layer, "notes": [{**note, "image": photo["image"]}]}}, known, [])
    assert doc["layers"][0]["notes"][0]["image"] == photo["image"]


def test_pages_the_search_opened_count_as_research_and_keep_their_titles():
    from backend.teacher import merge_sources
    output = [{"type": "web_search_call", "action": {"type": "search", "sources": [{"title": "Annual report", "url": "https://example.org/report.pdf"}]}},
              {"type": "web_search_call", "action": {"type": "open_page", "url": "https://example.org/report.pdf"}},
              {"type": "web_search_call", "action": {"type": "open_page", "url": "https://example.org/budget?utm_source=openai"}}]
    found = collect_sources(output)
    assert found["https://example.org/report.pdf"]["title"] == "Annual report"
    assert "https://example.org/budget" in found
    known = merge_sources({}, found)
    merge_sources(known, collect_sources([output[1]]))
    assert known["https://example.org/report.pdf"]["title"] == "Annual report", "an untitled sighting keeps the title"
