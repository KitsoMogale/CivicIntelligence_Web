import asyncio
import copy
import json
import httpx
import pytest
from backend.map_intelligence import operate, CONTRACT
from backend.routing import route
from backend.teacher import teach
from backend.test_teacher import EMPTY, OSM, payload, places, flow, lesson_step, lesson_steps, mock_openai, authoring_material, authoring_rounds


def scene():
    return {"id": "city-scene", "camera": {"targets": ["santiago"], "bounds": None, "center": None, "zoom": None, "scale": "local", "bearing": 0, "pitch": 0, "basemap": "plain", "durationMs": 0},
            "layers": ["cities"], "panelId": None, "primary": "map", "selection": {"source": None, "element": None},
            "filters": [], "hiddenCategories": [], "highlights": ["santiago"], "spotlight": [], "annotations": [], "year": "", "layerStyles": []}


def test_shared_node_engine_reports_state_and_calculates_a_native_boundary_area():
    result = asyncio.run(operate(copy.deepcopy(EMPTY), {"operation": "map.inspectState", "args": {}}))
    assert result["ok"], result
    assert result["commands"] == []
    measured = asyncio.run(operate(copy.deepcopy(EMPTY), {"operation": "geo.measureArea", "args": {"featureIds": ["ZA"], "otherIds": []}}))
    # The operation's strict signature does not accept unrelated fields.
    assert not measured["ok"]
    measured = asyncio.run(operate(copy.deepcopy(EMPTY), {"operation": "geo.measureArea", "args": {"featureIds": ["ZA"]}}))
    assert measured["ok"], measured
    assert 1100000 < measured["result"]["values"][0]["value"] < 1300000
    assert measured["result"]["unit"] == "km²"


def test_compact_tool_schemas_preserve_reference_validation_and_reduce_request_size():
    from jsonschema import Draft202012Validator
    from backend.map_intelligence import compact_schema
    from backend.teacher import strict_schema
    original = strict_schema(CONTRACT["groups"]["map_compose"])
    compact = compact_schema(original)
    Draft202012Validator.check_schema(compact)
    feature = {"id": "santiago", "label": "Santiago", "detail": "Sourced city", "geometry": {"type": "Point", "coordinates": [-70.65, -33.45]}, "attributes": [], "parentId": None, "classification": "observed", "sourceRefs": [OSM]}
    valid = {"request": {"operation": "map.addFeature", "args": {"feature": feature}}}
    invalid = copy.deepcopy(valid)
    invalid["request"]["args"]["feature"]["classification"] = "unverified"
    for candidate, expected in ((valid, True), (invalid, False)):
        assert Draft202012Validator(original).is_valid(candidate) is expected
        assert Draft202012Validator(compact).is_valid(candidate) is expected
    assert len(json.dumps(compact)) < len(json.dumps(original)) * 0.8


def test_responses_joint_plan_prepares_objects_then_publishes_a_complete_scene_tour(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    def call(name, args, text=""):
        return lambda body: ([{"type": "function_call", "name": name, "call_id": name, "arguments": json.dumps(args)}], text)
    section = {"id": "overview", "title": "Wrong replacement", "objective": "Wrong replacement", "explanation": "The server must replace this text.", "detail": "", "sourceRefs": [OSM], "chapter": "", "points": [], "recap": False, "scene": scene(),
               "teachingActions": [{"id": "pause-to-explore", "operation": "map.teach.checkpoint", "trigger": "onNext", "targetId": None, "args": {"prompt": "Select the city to inspect its source."}}],
               "interactions": [{"event": "featureClick", "behavior": "inspectFeature", "targetIds": []}]}
    research = lambda body: ([{"type": "web_search_call", "action": {"sources": [OSM]}}], "")
    rounds = [research, *authoring_rounds(), call("canvas_commands", {"commands": [{"type": "set_layer", "layer": places()}]}),
              call("map_teach", {"request": {"operation": "map.teach.presentSteps", "args": {"tour": {"version": 1, "id": "city-tour", "title": "A sourced city lesson", "sections": publication_sections(section)}}}}), lambda body: ([], "Explore the city in the tour.")]
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            return [e async for e in teach(payload(), client, client)]
    events = asyncio.run(run())
    assert events[-1]["type"] == "done", events[-1]
    commands = events[-1]["commands"]
    intel = next(c["intelligence"] for c in commands if c["type"] == "set_intelligence")
    assert intel["tour"]["sections"][0]["explanation"] == "This is a short explanation of the researched example."
    assert intel["tour"]["sections"][0]["teachingActions"][0]["operation"] == "map.teach.checkpoint"
    assert any(c["type"] == "set_tour" for c in commands)
    assert len([e for e in events if e["type"] == "lesson"]) == 2
    assert {"map_navigate", "map_compose", "network_operate", "geo_analyze", "map_compare", "map_teach", "map_inspect_state"} <= {t.get("name") for t in seen[0]["tools"]}
    # No extra provider call is needed to describe the tour already accepted.
    assert len(seen) == len(rounds) - 1
    for request, phase in zip(seen[1:4], ("plan_lesson", "write_explanation", "plan_tour")):
        assert request["tool_choice"] == {"type": "function", "name": phase}
        assert [tool.get("name") for tool in request["tools"]] == [phase]
        # Forced authoring schemas stay small while the execution guide still
        # teaches the model how available objects can serve each section.
        assert "AVAILABLE CANVAS OBJECTS AND CONTROLS" in request["instructions"]
        for capability in ("componentHighlights", "layerStyles", "map.teach.reveal", "map.compose.filter"):
            assert capability in request["instructions"]


def publication_section():
    return {"id": "overview", "title": "A sourced city", "objective": "Understand the city on the map.",
            "explanation": "The saved script supplies the accepted explanation.", "detail": "", "sourceRefs": [OSM],
            "chapter": "", "points": [], "recap": False, "scene": scene(),
            "teachingActions": [], "interactions": []}


def publication_sections(template=None):
    template = template or publication_section()
    sections = []
    for index, step in enumerate(lesson_steps()):
        section = copy.deepcopy(template)
        section["id"] = step["id"]
        section["scene"]["id"] = "city-scene-" + str(index)
        if index:
            section["scene"]["annotations"] = [{"kind": "label", "target": "CL", "to": "", "text": step["title"], "color": "auto"}]
        sections.append(section)
    return sections


def publication_call(identity, section):
    return {"type": "function_call", "name": "map_teach", "call_id": identity,
            "arguments": json.dumps({"request": {"operation": "map.teach.presentSteps", "args": {
                "tour": {"version": 1, "id": "city-tour", "title": "A sourced city lesson", "sections": section if isinstance(section, list) else publication_sections(section)}}}})}


@pytest.mark.parametrize("depth", ["quick", "standard", "auto", "deep"])
def test_short_storyboard_is_rejected_before_a_ten_section_tour_can_publish(monkeypatch, depth):
    """The runtime gate applies to AI calls, not just provider schema guidance."""
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    authoring = authoring_rounds()

    def short_storyboard(body):
        output, text = authoring[2](body)
        args = json.loads(output[0]["arguments"])
        args["sections"] = args["sections"][:9]
        output[0]["call_id"] = "too-short"
        output[0]["arguments"] = json.dumps(args)
        return output, text

    def correct_storyboard(body):
        rejected = next(json.loads(item["output"]) for item in body["input"]
                        if item.get("type") == "function_call_output" and item["call_id"] == "too-short")
        assert "error" in rejected
        assert body["tool_choice"] == {"type": "function", "name": "plan_tour"}
        assert body["tools"][0]["parameters"]["properties"]["sections"]["minItems"] == 10
        return authoring[2](body)

    rounds = [lambda body: ([{"type": "web_search_call", "action": {"sources": [OSM]}}], ""),
              authoring[0], authoring[1], short_storyboard, correct_storyboard,
              lambda body: ([{"type": "function_call", "name": "canvas_commands", "call_id": "prepare",
                              "arguments": json.dumps({"commands": [{"type": "set_layer", "layer": places()}]})}], ""),
              lambda body: ([publication_call("publish", publication_section())], "")]

    async def run():
        request = payload()
        request["context"]["depth"] = depth
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            return [event async for event in teach(request, client, client)]

    events = asyncio.run(run())
    assert events[-1]["type"] == "done", events[-1]
    published = [command for command in events[-1]["commands"] if command["type"] == "set_tour"]
    assert len(published) == 1 and len(published[0]["steps"]) == 10
    assert len(seen) == len(rounds)


def test_rejected_scene_reports_exact_targets_and_forces_publication_repair(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    good = publication_section()
    invalid = copy.deepcopy(good)
    # A panel is a valid visual, but cannot be used as a geographic camera target.
    invalid["scene"]["camera"]["targets"] = ["water-flow"]
    panel = flow()
    panel["sources"] = [OSM]

    def draw(body):
        return [{"type": "function_call", "name": "canvas_commands", "call_id": "prepare", "arguments": json.dumps({
            "commands": [{"type": "set_layer", "layer": places()}, {"type": "upsert_component", "component": panel}]})}], ""

    def repair(body):
        rejected = next(json.loads(item["output"]) for item in body["input"]
                        if item.get("type") == "function_call_output" and item["call_id"] == "rejected-tour")
        assert rejected["ok"] is False
        assert rejected["requiredOperation"] == "map.teach.presentSteps"
        assert any(issue["sectionId"] == "overview" and issue["field"] == "scene.camera.targets"
                   and "water-flow" in issue["ids"] for issue in rejected["validation"])
        targets = rejected["repairTargets"]
        def identities(values):
            return {value if isinstance(value, str) else value["id"] for value in values}
        assert "santiago" in identities(targets["geographicTargets"])
        assert "cities" in identities(targets["layers"])
        assert "water-flow" in identities(targets["panels"])
        assert body["tool_choice"] == {"type": "function", "name": "map_teach"}
        assert [tool.get("name") for tool in body["tools"]] == ["map_teach"]
        requests = body["tools"][0]["parameters"]["properties"]["request"]["anyOf"]
        assert [branch["properties"]["operation"]["const"] for branch in requests] == ["map.teach.presentSteps"]
        return [publication_call("repaired-tour", good)], ""

    rounds = [lambda body: ([{"type": "web_search_call", "action": {"sources": [OSM]}}], ""),
              *authoring_rounds(), draw,
              lambda body: ([publication_call("rejected-tour", invalid)], ""), repair]
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            return [event async for event in teach(payload(), client, client)]
    events = asyncio.run(run())
    assert events[-1]["type"] == "done", events[-1]
    assert len(seen) == len(rounds)
    published = [command for command in events[-1]["commands"] if command["type"] == "set_tour"]
    assert len(published) == 1 and published[0]["steps"][0]["fit"] == ["santiago"]
    assert not any(event["type"] == "error" for event in events)


def test_unchanged_scene_quality_repairs_only_publication_with_the_saved_story(monkeypatch):
    """Exercise teacher feedback without starting a Node worker or provider."""
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen, executed = [], []
    panel = flow()
    panel["sources"] = [OSM]
    panel["nodes"] = [{"id": "idea-" + str(index), "label": step["title"], "detail": "", "mapRef": "CL"}
                      for index, step in enumerate(lesson_steps())]
    panel["edges"] = []
    joint, script, storyboard = authoring_material()
    for artifact in (joint, storyboard):
        for section in artifact["sections"]:
            section["visualKind"] = "diagram"
    repeated = publication_sections()
    for section in repeated:
        section["scene"].update(primary="diagram", panelId=panel["id"], annotations=[], componentHighlights=[])
    corrected = copy.deepcopy(repeated)
    for index, section in enumerate(corrected):
        section["scene"]["componentHighlights"] = [{"componentId": panel["id"], "ids": ["idea-" + str(index)]}]

    async def publish(document, request, runtime):
        # Quality failure is caught before the local map engine is asked to run.
        executed.append(copy.deepcopy(request))
        assert document["tour"]["steps"] == []
        tour = request["args"]["tour"]
        assert [section["scene"]["componentHighlights"][0]["ids"] for section in tour["sections"]] == [
            ["idea-" + str(index)] for index in range(10)]
        steps = [{**lesson_step(section["id"]), "panel": panel["id"], "title": section["title"],
                  "text": section["explanation"], "detail": section["detail"], "goal": section["objective"],
                  "sources": section["sourceRefs"], "points": section["points"], "recap": section["recap"]}
                 for section in tour["sections"]]
        return {"ok": True, "commands": [{"type": "set_tour", "steps": steps}]}

    monkeypatch.setattr("backend.teacher.operate_map", publish)

    def call(identity, name, args):
        return lambda body: ([{"type": "function_call", "name": name, "call_id": identity,
                               "arguments": json.dumps(args)}], "")

    def repair(body):
        rejected = next(json.loads(item["output"]) for item in body["input"]
                        if item.get("type") == "function_call_output" and item["call_id"] == "static-publication")
        assert rejected["ok"] is False and rejected["requiredOperation"] == "map.teach.presentSteps"
        assert [issue["sectionId"] for issue in rejected["sceneIssues"]] == [section["id"] for section in repeated[2:]]
        assert {issue["code"] for issue in rejected["sceneIssues"]} == {"unchanged_visual"}
        inventory = rejected["repairTargets"]
        assert inventory["layers"] == ["cities"] and "santiago" in inventory["geographicTargets"]
        prepared_panel = next(item for item in inventory["panels"] if item["id"] == panel["id"])
        assert prepared_panel["elements"] == ["idea-" + str(index) for index in range(10)]
        assert [section["id"] for section in rejected["acceptedSections"]] == [section["id"] for section in storyboard["sections"]]
        assert body["tool_choice"] == {"type": "function", "name": "map_teach"}
        assert [tool.get("name") for tool in body["tools"]] == ["map_teach"]
        return [publication_call("corrected-publication", corrected)], ""

    rounds = [lambda body: ([{"type": "web_search_call", "action": {"sources": [OSM]}}], ""),
              call("joint", "plan_lesson", joint), call("script", "write_explanation", script),
              call("storyboard", "plan_tour", storyboard),
              call("prepare", "canvas_commands", {"commands": [{"type": "set_layer", "layer": places()},
                                                               {"type": "upsert_component", "component": panel}]}),
              lambda body: ([publication_call("static-publication", repeated)], ""), repair]

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            return [event async for event in teach(payload(), client, client)]

    events = asyncio.run(run())
    assert events[-1]["type"] == "done", events[-1]
    assert len(seen) == 7 and len(executed) == 1
    calls = [item["name"] for item in seen[-1]["input"] if item.get("type") == "function_call"]
    assert all(calls.count(name) == 1 for name in ("plan_lesson", "write_explanation", "plan_tour"))
    published = [command for command in events[-1]["commands"] if command["type"] == "set_tour"]
    assert len(published) == 1 and len(published[0]["steps"]) == 10
    assert [step["text"] for step in published[0]["steps"]] == [paragraph["text"] for paragraph in script["paragraphs"]]
    assert not any(event["type"] == "error" for event in events)


def test_static_legacy_publication_rolls_back_its_objects_before_any_lesson_stream(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    repeated_steps = lesson_steps()
    for step in repeated_steps:
        step["callouts"] = []
    static_batch = {"commands": [{"type": "set_layer", "layer": places()}, {"type": "set_tour", "steps": repeated_steps}]}

    def failed_publication(body):
        return [{"type": "function_call", "name": "canvas_commands", "call_id": "static-batch",
                 "arguments": json.dumps(static_batch)}], ""

    def repaired_batch(body):
        rejected = next(json.loads(item["output"]) for item in body["input"]
                        if item.get("type") == "function_call_output" and item["call_id"] == "static-batch")
        assert rejected["requiredOperation"] == "canvas_commands"
        assert [issue["sectionId"] for issue in rejected["sceneIssues"]] == [step["id"] for step in repeated_steps[2:]]
        # The layer created in the rejected batch is gone as well as its tour.
        assert rejected["repairTargets"]["layers"] == []
        assert body["tool_choice"] == {"type": "function", "name": "canvas_commands"}
        return [{"type": "function_call", "name": "canvas_commands", "call_id": "corrected-batch",
                 "arguments": json.dumps({"commands": [{"type": "set_layer", "layer": places()},
                                                       {"type": "set_tour", "steps": lesson_steps()}]})}], "The lesson is ready."

    rounds = [lambda body: ([{"type": "web_search_call", "action": {"sources": [OSM]}}], ""),
              *authoring_rounds(), failed_publication, repaired_batch]

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            return [event async for event in teach(payload(), client, client)]

    events = asyncio.run(run())
    assert events[-1]["type"] == "done", events[-1]
    batches = [event["commands"] for event in events if event["type"] == "lesson"]
    assert len(batches) == 1
    assert [command["type"] for command in batches[0]] == ["set_layer", "set_tour"]
    assert len([command for command in events[-1]["commands"] if command["type"] == "set_layer"]) == 1


def test_accepted_publication_processes_all_calls_before_finishing_locally(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    def publish_and_adjust(body):
        return [publication_call("publish", publication_section()),
                {"type": "function_call", "name": "canvas_commands", "call_id": "adjust",
                 "arguments": json.dumps({"commands": [{"type": "toggle_layer", "id": "cities", "visible": False}]})}], ""
    rounds = [lambda body: ([{"type": "web_search_call", "action": {"sources": [OSM]}}], ""),
              *authoring_rounds(),
              lambda body: ([{"type": "function_call", "name": "canvas_commands", "call_id": "prepare",
                              "arguments": json.dumps({"commands": [{"type": "set_layer", "layer": places()}]})}], ""),
              publish_and_adjust]
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            return [event async for event in teach(payload(), client, client)]
    events = asyncio.run(run())
    assert events[-1]["type"] == "done", events[-1]
    assert len(seen) == len(rounds)
    commands = events[-1]["commands"]
    assert any(command["type"] == "set_tour" for command in commands)
    assert commands[-1] == {"type": "toggle_layer", "id": "cities", "visible": False}
    assert any(event["type"] == "delta" and "lesson" in event["text"].lower() for event in events)


@pytest.mark.parametrize("problem", ["failed_prepare", "missing_layer", "missing_panel"])
def test_missing_visual_objects_return_to_preparation_before_publication(monkeypatch, problem):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    section = publication_section()
    panel = flow()
    panel["sources"] = [OSM]

    def prepare(identity, commands):
        return lambda body: ([{"type": "function_call", "name": "canvas_commands", "call_id": identity,
                               "arguments": json.dumps({"commands": commands})}], "")

    def repair(body):
        rejected = next(json.loads(item["output"]) for item in body["input"]
                        if item.get("type") == "function_call_output" and item["call_id"] == "needs-preparation")
        assert rejected["requiredOperation"] == "canvas_commands"
        assert body["tool_choice"] == {"type": "function", "name": "canvas_commands"}
        assert [tool.get("name") for tool in body["tools"]] == ["canvas_commands"]
        if problem == "failed_prepare":
            assert "error" in rejected["results"][0]
        else:
            field = "scene.layers" if problem == "missing_layer" else "scene.panelId"
            assert any(issue["field"] == field for issue in rejected["validation"])
        commands = [{"type": "upsert_component", "component": panel}] if problem == "missing_panel" else [
            {"type": "set_layer", "layer": places()}]
        return prepare("repaired-preparation", commands)(body)

    rounds = [lambda body: ([{"type": "web_search_call", "action": {"sources": [OSM]}}], ""),
              *authoring_rounds()]
    if problem == "failed_prepare":
        invalid = places()
        invalid["sources"] = [{"title": "Unresearched", "url": "https://example.org/not-researched", "date": None}]
        invalid["places"][0]["sourceUrl"] = "https://example.org/not-researched"
        rounds.append(prepare("needs-preparation", [{"type": "set_layer", "layer": invalid}]))
    else:
        if problem == "missing_panel":
            rounds.append(prepare("prepare-city", [{"type": "set_layer", "layer": places()}]))
            section["scene"]["panelId"] = panel["id"]
        else:
            section["scene"]["camera"]["targets"] = ["CL"]
            section["scene"]["highlights"] = []
        rounds.append(lambda body: ([publication_call("needs-preparation", section)], ""))
    rounds.extend([repair, lambda body: ([publication_call("publish-repaired", section)], "")])
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            return [event async for event in teach(payload(), client, client)]
    events = asyncio.run(run())
    assert events[-1]["type"] == "done", events[-1]
    assert len(seen) == len(rounds)
    assert len([command for command in events[-1]["commands"] if command["type"] == "set_tour"]) == 1


@pytest.mark.parametrize("recovers", [True, False])
def test_local_worker_failure_retries_the_exact_request_once_without_model_regeneration(monkeypatch, recovers):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    requests, seen = [], []
    async def local_operation(document, request, runtime):
        requests.append(copy.deepcopy({"document": document, "request": request, "runtime": runtime}))
        if len(requests) == 1 or not recovers:
            return {"ok": False, "commands": [], "error": "Local map worker resource limit",
                    "errorCode": "MAP_WORKER_RESOURCE_LIMIT", "retryable": True}
        return {"ok": True, "commands": [], "result": {"visibleLayers": []}}
    monkeypatch.setattr("backend.teacher.operate_map", local_operation)
    first = lambda body: ([{"type": "function_call", "name": "map_inspect_state", "call_id": "inspect",
                            "arguments": json.dumps({"request": {"operation": "map.inspectState", "args": {}}})}], "")
    rounds = [first, lambda body: ([], "The current map has no visible layers.")]
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            return [event async for event in teach(payload(), client, client)]
    events = asyncio.run(run())
    assert len(requests) == 2 and requests[0] == requests[1]
    assert len(seen) == (2 if recovers else 1)
    assert events[-1]["type"] == ("done" if recovers else "error")
    if not recovers:
        assert "map processing service" in events[-1]["message"]
        assert "timed out" not in events[-1]["message"]


def test_routing_requires_a_configured_engine_and_preserves_provider_geometry(monkeypatch):
    monkeypatch.delenv("ORS_API_KEY", raising=False)
    monkeypatch.delenv("ROUTING_SERVICE_URL", raising=False)
    args = {"networkId": "routing-service", "from": "santiago", "seconds": 600}
    missing = asyncio.run(route(copy.deepcopy(EMPTY), {"operation": "geo.calculateIsochrone", "args": args}))
    assert not missing["ok"] and "distance ring" in missing["error"]
    monkeypatch.setenv("ORS_API_KEY", "test-routing-key")
    doc = copy.deepcopy(EMPTY); doc["layers"] = [places()]
    polygon = {"type": "Polygon", "coordinates": [[[-70.7, -33.5], [-70.6, -33.5], [-70.6, -33.4], [-70.7, -33.4], [-70.7, -33.5]]]}
    def response(req):
        assert req.url.path == "/v2/isochrones/driving-car"
        assert json.loads(req.content)["range"] == [600]
        return httpx.Response(200, json={"type": "FeatureCollection", "features": [{"type": "Feature", "geometry": polygon, "properties": {}}]})
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(response)) as client:
            return await route(doc, {"operation": "geo.calculateIsochrone", "args": args}, client)
    result = asyncio.run(run())
    assert result["ok"] and result["feature"]["geometry"] == polygon
    assert "test-routing-key" not in json.dumps(result)


def test_incomplete_response_retries_once_without_applying_truncated_calls(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    def handler(request):
        body = json.loads(request.content)
        seen.append(body)
        if len(seen) == 1:
            event = {"type": "response.incomplete", "response": {"status": "incomplete", "incomplete_details": {"reason": "max_output_tokens"}, "output": [{"type": "function_call", "name": "canvas_commands", "arguments": '{"commands":['}]}}
        else:
            event = {"type": "response.completed", "response": {"status": "completed", "output": []}}
        return httpx.Response(200, content="data: " + json.dumps(event) + "\n\n")
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return [e async for e in teach(payload(), client, client)]
    events = asyncio.run(run())
    assert events[-1]["type"] == "done" and events[-1]["commands"] == []
    assert len(seen) == 2
    assert seen[1]["tool_choice"] == {"type": "function", "name": "canvas_commands"}
    assert [tool.get("name") for tool in seen[1]["tools"]] == ["canvas_commands"]
    assert not any(item.get("type") == "function_call" for item in seen[1]["input"])


def test_repeated_output_limit_failure_stops_with_an_actionable_error(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    def handler(request):
        seen.append(json.loads(request.content))
        event = {"type": "response.incomplete", "response": {"status": "incomplete", "incomplete_details": {"reason": "max_output_tokens"}, "output": []}}
        return httpx.Response(200, content="data: " + json.dumps(event) + "\n\n")
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return [e async for e in teach(payload(), client, client)]
    events = asyncio.run(run())
    assert len(seen) == 2 and events[-1]["type"] == "error"
    assert "response limit" in events[-1]["message"] and "focused question" in events[-1]["message"]


def responses_events(rounds, seen):
    """SSE fixtures include explicit completion status for interrupted items."""
    def handler(request):
        body = json.loads(request.content)
        seen.append(body)
        response = rounds[len(seen) - 1](body)
        finished_events = response.pop("_events", [])
        event = {"type": "response.incomplete" if response["status"] == "incomplete" else "response.completed",
                 "response": response}
        deltas = [{"type": "response.output_text.delta", "delta": content["text"]}
                  for item in response.get("output", []) if item.get("type") == "message"
                  for content in item.get("content", []) if content.get("type") == "output_text"]
        return httpx.Response(200, content="".join("data: " + json.dumps(item) + "\n\n" for item in [*finished_events, *deltas, event]))
    return handler


def completed_call(name, args, identity=None):
    return {"type": "function_call", "status": "completed", "name": name,
            "call_id": identity or name, "arguments": json.dumps(args)}


def completed_response(*items):
    return {"status": "completed", "output": list(items)}


def completed_message(text="The lesson is ready to explore."):
    return {"type": "message", "status": "completed", "content": [{"type": "output_text", "text": text, "annotations": []}]}


def limited_response(*items, reason="max_output_tokens"):
    return {"status": "incomplete", "incomplete_details": {"reason": reason}, "output": list(items)}


def run_response_events(rounds, seen, request=None):
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(responses_events(rounds, seen))) as client:
            return [event async for event in teach(request or payload(), client, client)]
    return asyncio.run(run())


def assert_recovery_feedback_follows_retained_work(body, original_input, reasoning_id, call_id=None, search_url=None):
    """Provider reasoning/call pairs keep their original input prefix intact."""
    items = body["input"]
    assert items[:len(original_input)] == original_input
    feedback = [index for index, item in enumerate(items)
                if item.get("role") == "user" and str(item.get("content", "")).lower().startswith("the response reached its output limit")]
    assert len(feedback) == 1
    reasoning = next(index for index, item in enumerate(items) if item.get("id") == reasoning_id)
    positions = [reasoning]
    if call_id:
        call = next(index for index, item in enumerate(items) if item.get("type") == "function_call" and item.get("call_id") == call_id)
        output = next(index for index, item in enumerate(items) if item.get("type") == "function_call_output" and item.get("call_id") == call_id)
        assert reasoning < call < output
        positions.extend([call, output])
    if search_url:
        search = next(index for index, item in enumerate(items) if item.get("type") == "web_search_call"
                      and any(source.get("url") == search_url for source in item.get("action", {}).get("sources", [])))
        assert reasoning < search
        positions.append(search)
    assert max(positions) < feedback[0]


@pytest.mark.parametrize("normal_rounds", [6, 13])
def test_publication_output_cap_recovers_in_private_batches_and_publishes_ten_sections_once(monkeypatch, normal_rounds):
    from jsonschema import Draft202012Validator
    from backend import teacher
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    original_budget = teacher.BUDGETS["auto"]
    monkeypatch.setitem(teacher.BUDGETS, "auto", (*original_budget[:2], normal_rounds, original_budget[3]))
    seen, executed = [], []
    joint, script, storyboard = authoring_material()
    sections = publication_sections()
    section_ids = [section["id"] for section in sections]

    def publication_schema(body):
        assert body["tool_choice"] == {"type": "function", "name": "map_teach"}
        assert [tool.get("name") for tool in body["tools"]] == ["map_teach"]
        schema = body["tools"][0]["parameters"]
        return schema, schema["properties"]["request"]["anyOf"][0]["properties"]["args"]["properties"]["tour"]["properties"]["sections"]

    def initial_publication(body):
        _, schema = publication_schema(body)
        assert schema["minItems"] == schema["maxItems"] == 10
        assert schema["items"]["properties"]["id"]["enum"] == section_ids
        # A truncated call is never retained as an accepted scene draft.
        return limited_response({"type": "function_call", "status": "in_progress", "name": "map_teach",
                                 "call_id": "truncated-full-tour", "arguments": '{"request":{'})

    def chunk(start, stop):
        def respond(body):
            full_schema, schema = publication_schema(body)
            expected = section_ids[start:stop]
            assert schema["minItems"] == schema["maxItems"] == len(expected)
            assert schema["items"]["properties"]["id"]["enum"] == expected
            assert not executed  # The learner still sees no partial tour.
            assert not any(item.get("call_id") == "truncated-full-tour" for item in body["input"])
            # The compact publishing schema forbids replacing accepted prose.
            compact_sections = [{key: value for key, value in section.items()
                                 if key not in ("title", "objective", "explanation", "detail", "sourceRefs", "points", "recap")}
                                for section in sections[start:stop]]
            for section in compact_sections:
                section["scene"].setdefault("componentHighlights", None)
                section["scene"].setdefault("comparison", None)
                # Strict schemas list every field; a mark that is not a note card leaves its card fields null.
                for mark in section["scene"]["annotations"]:
                    for field in ("title", "figure", "category"):
                        mark.setdefault(field, None)
            args = {"request": {"operation": "map.teach.presentSteps", "args": {"tour": {
                "version": 1, "id": "city-tour", "title": "A sourced city lesson", "sections": compact_sections}}}}
            Draft202012Validator(full_schema).validate(args)
            return completed_response(completed_call("map_teach", args, "chunk-" + str(start)))
        return respond

    async def publish(document, request, runtime):
        executed.append(copy.deepcopy(request))
        assert document["tour"]["steps"] == []
        accepted = request["args"]["tour"]["sections"]
        assert [section["id"] for section in accepted] == section_ids
        steps = [{**lesson_step(section["id"]), "title": section["title"], "text": section["explanation"],
                  "goal": section["objective"], "sources": section["sourceRefs"], "points": section["points"],
                  "recap": section["recap"], "marks": section["scene"]["annotations"]} for section in accepted]
        return {"ok": True, "commands": [{"type": "set_tour", "steps": steps}]}

    monkeypatch.setattr(teacher, "operate_map", publish)
    rounds = [lambda body: completed_response({"type": "web_search_call", "status": "completed", "action": {"sources": [OSM]}}),
              lambda body: completed_response(completed_call("plan_lesson", joint)),
              lambda body: completed_response(completed_call("write_explanation", script)),
              lambda body: completed_response(completed_call("plan_tour", storyboard)),
              lambda body: completed_response(completed_call("canvas_commands", {"commands": [{"type": "set_layer", "layer": places()}]}, "prepare")),
              initial_publication, chunk(0, 4), chunk(4, 8), chunk(8, 10)]
    events = run_response_events(rounds, seen)
    assert events[-1]["type"] == "done", events[-1]
    assert len(seen) == 9 and len(executed) == 1
    published = [command for event in events if event["type"] == "lesson" for command in event["commands"]
                 if command["type"] == "set_tour"]
    assert len(published) == 1 and len(published[0]["steps"]) == 10
    assert [step["text"] for step in published[0]["steps"]] == [paragraph["text"] for paragraph in script["paragraphs"]]
    assert not any(event["type"] == "error" for event in events)


def test_different_authoring_stages_each_recover_from_their_own_output_cap(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    joint, script, storyboard = authoring_material()

    def stage_cap(phase):
        def respond(body):
            assert body["tool_choice"] == {"type": "function", "name": phase}
            return limited_response()
        return respond

    def recovered(phase, args):
        def respond(body):
            assert body["tool_choice"] == {"type": "function", "name": phase}
            assert body["max_output_tokens"] > seen[-2]["max_output_tokens"]
            return completed_response(completed_call(phase, args))
        return respond

    rounds = [lambda body: completed_response({"type": "web_search_call", "status": "completed", "action": {"sources": [OSM]}}),
              stage_cap("plan_lesson"), recovered("plan_lesson", joint),
              stage_cap("write_explanation"), recovered("write_explanation", script),
              lambda body: completed_response(completed_call("plan_tour", storyboard)),
              lambda body: completed_response(completed_call("canvas_commands", {"commands": [
                  {"type": "set_layer", "layer": places()}, {"type": "set_tour", "steps": lesson_steps()}]}), completed_message())]
    events = run_response_events(rounds, seen)
    assert events[-1]["type"] == "done", events[-1]
    assert len(seen) == 7
    assert len(next(command["steps"] for command in events[-1]["commands"] if command["type"] == "set_tour")) == 10


@pytest.mark.parametrize("reason", [None, "content_filter", "unknown_provider_reason"])
def test_other_incomplete_reasons_are_not_reported_as_a_response_limit(monkeypatch, reason):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    events = run_response_events([lambda body: limited_response(reason=reason)], seen)
    assert len(seen) == 1 and events[-1]["type"] == "error"
    assert "response limit" not in events[-1]["message"].lower()
    assert not any(event["type"] in ("lesson", "done") for event in events)


def test_output_cap_retains_only_explicitly_completed_calls_and_researched_sources(monkeypatch):
    from backend.test_teacher import WATER
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    joint, script, storyboard = authoring_material()

    def capped_preparation(body):
        return limited_response(
            {"type": "reasoning", "status": "completed", "id": "accepted-reasoning", "encrypted_content": "opaque-accepted-reasoning", "summary": []},
            completed_call("canvas_commands", {"commands": [{"type": "set_layer", "layer": places()}]}, "accepted-preparation"),
            {"type": "reasoning", "status": "completed", "id": "trailing-reasoning", "encrypted_content": "opaque-trailing-reasoning", "summary": []},
            {"type": "function_call", "status": "in_progress", "name": "canvas_commands", "call_id": "truncated-preparation", "arguments": '{"commands":['},
            {"type": "function_call", "status": "completed", "name": "canvas_commands", "call_id": "malformed-completed-preparation", "arguments": '{"commands":['},
            {"type": "web_search_call", "status": "completed", "action": {"sources": [WATER]}},
            {"type": "message", "status": "in_progress", "content": [{"type": "output_text", "text": "Discard this unfinished draft.", "annotations": []}]})

    def remaining_preparation(body):
        assert body["tool_choice"] == {"type": "function", "name": "canvas_commands"}
        accepted = [item for item in body["input"] if item.get("type") == "function_call_output"
                    and item.get("call_id") == "accepted-preparation"]
        assert len(accepted) == 1 and json.loads(accepted[0]["output"])["results"] == [{"ok": True}]
        assert not any(item.get("call_id") == "truncated-preparation" for item in body["input"])
        assert not any(item.get("call_id") == "malformed-completed-preparation" for item in body["input"])
        assert len([item for item in body["input"] if item.get("id") == "accepted-reasoning"]) == 1
        assert not any(item.get("id") == "trailing-reasoning" for item in body["input"])
        assert "Discard this unfinished draft." not in json.dumps(body["input"])
        assert_recovery_feedback_follows_retained_work(body, seen[-2]["input"], "accepted-reasoning",
                                                      call_id="accepted-preparation", search_url=WATER["url"])
        return completed_response(completed_call("canvas_commands", {"commands": [{"type": "set_tour", "steps": lesson_steps()}]}, "finish-tour"), completed_message())

    rounds = [lambda body: completed_response({"type": "web_search_call", "status": "completed", "action": {"sources": [OSM]}}),
              lambda body: completed_response(completed_call("plan_lesson", joint)),
              lambda body: completed_response(completed_call("write_explanation", script)),
              lambda body: completed_response(completed_call("plan_tour", storyboard)),
              capped_preparation, remaining_preparation]
    events = run_response_events(rounds, seen)
    assert events[-1]["type"] == "done", events[-1]
    assert len(seen) == 6
    assert len([command for command in events[-1]["commands"] if command["type"] == "set_layer"]) == 1
    assert WATER["url"] in {source["url"] for source in events[-1]["sources"]}
    assert not any("Discard this unfinished draft." in event.get("text", "") for event in events)


def test_output_item_done_evidence_retains_missing_status_work_but_discards_malformed_calls(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    joint, script, storyboard = authoring_material()
    reasoning = {"type": "reasoning", "id": "finished-reasoning", "encrypted_content": "opaque-finished-reasoning", "summary": []}
    preparation = {**completed_call("canvas_commands", {"commands": [{"type": "set_layer", "layer": places()}]}, "finished-preparation"),
                   "id": "finished-preparation-item"}
    preparation.pop("status")
    malformed = {"type": "function_call", "id": "malformed-finished-item", "name": "canvas_commands",
                 "call_id": "malformed-finished-call", "arguments": '{"commands":['}

    def interrupted(body):
        response = limited_response(reasoning, preparation, malformed)
        response["_events"] = [{"type": "response.output_item.done", "item": copy.deepcopy(item)}
                               for item in (reasoning, preparation, malformed)]
        return response

    def remaining(body):
        assert body["tool_choice"] == {"type": "function", "name": "canvas_commands"}
        accepted = [item for item in body["input"] if item.get("type") == "function_call_output"
                    and item.get("call_id") == "finished-preparation"]
        assert len(accepted) == 1 and json.loads(accepted[0]["output"])["results"] == [{"ok": True}]
        assert len([item for item in body["input"] if item.get("id") == "finished-reasoning"]) == 1
        assert not any(item.get("id") == "malformed-finished-item" or item.get("call_id") == "malformed-finished-call"
                       for item in body["input"])
        assert_recovery_feedback_follows_retained_work(body, seen[-2]["input"], "finished-reasoning",
                                                      call_id="finished-preparation")
        return completed_response(completed_call("canvas_commands", {"commands": [{"type": "set_tour", "steps": lesson_steps()}]}, "finish-evidenced-tour"), completed_message())

    rounds = [lambda body: completed_response({"type": "web_search_call", "status": "completed", "action": {"sources": [OSM]}}),
              lambda body: completed_response(completed_call("plan_lesson", joint)),
              lambda body: completed_response(completed_call("write_explanation", script)),
              lambda body: completed_response(completed_call("plan_tour", storyboard)), interrupted, remaining]
    events = run_response_events(rounds, seen)
    assert events[-1]["type"] == "done", events[-1]
    assert len(seen) == 6
    assert len([command for command in events[-1]["commands"] if command["type"] == "set_layer"]) == 1
    assert len(next(command["steps"] for command in events[-1]["commands"] if command["type"] == "set_tour")) == 10


def test_research_only_recovery_feedback_follows_its_retained_reasoning_and_search(monkeypatch):
    from backend.teacher import apply_command
    from backend.test_teacher import WATER
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    request = payload()
    request["canvas"] = apply_command(request["canvas"], {"type": "set_layer", "layer": places()})

    def research(body):
        return limited_response(
            {"type": "reasoning", "status": "completed", "id": "search-reasoning", "encrypted_content": "opaque-search-reasoning", "summary": []},
            {"type": "web_search_call", "status": "completed", "action": {"sources": [WATER]}})

    def finish(body):
        assert_recovery_feedback_follows_retained_work(body, seen[0]["input"], "search-reasoning", search_url=WATER["url"])
        assert not any(item.get("type") == "function_call_output" for item in body["input"])
        return completed_response(completed_message("The existing sourced map remains available for this follow-up."))

    events = run_response_events([research, finish], seen, request)
    assert events[-1]["type"] == "done", events[-1]
    assert len(seen) == 2 and events[-1]["commands"] == []
    assert WATER["url"] in {source["url"] for source in events[-1]["sources"]}


def test_native_administrative_drill_down_uses_the_countrys_real_divisions():
    result = asyncio.run(operate(copy.deepcopy(EMPTY), {"operation": "map.drillDown", "args": {"featureId": "ZA"}}))
    assert result["ok"], result
    layer = next(c["layer"] for c in result["commands"] if c["type"] == "set_layer")
    assert len(layer["areas"]) == 9
    assert {a["label"] for a in layer["areas"]} >= {"North West", "Gauteng"}
    assert layer["sources"] and layer["asOf"]
