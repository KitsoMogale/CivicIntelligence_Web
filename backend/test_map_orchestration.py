import copy
import json
from backend.test_teacher import EMPTY, places, payload, run_teach, mock_openai
from backend.teacher import apply_command, board_view, review
from backend.lesson_review import map_scene_report
import pytest


def map_view():
    return {"targets": ["santiago"], "scale": "local", "basemap": "satellite", "layers": ["cities"],
            "zoom": 14, "bearing": 25, "pitch": 30, "year": None}


def test_map_actions_validate_targets_and_keep_the_existing_lesson():
    doc = apply_command(EMPTY, {"type": "set_layer", "layer": places()})
    doc = apply_command(doc, {"type": "toggle_layer", "id": "cities", "visible": False})
    viewed = apply_command(doc, {"type": "set_map_view", "view": map_view()})
    assert viewed["layers"] == doc["layers"] and viewed["tour"] == doc["tour"]
    assert viewed["hidden"] == [] and viewed["mapView"]["zoom"] == 14
    with pytest.raises(ValueError, match="Map view target"):
        apply_command(doc, {"type": "set_map_view", "view": {**map_view(), "targets": ["invented"]}}, set())
    with pytest.raises(ValueError, match="layer missing"):
        apply_command(doc, {"type": "set_map_view", "view": {**map_view(), "layers": ["missing"]}})


def test_teacher_reads_selection_hidden_layers_and_current_view():
    doc = apply_command(EMPTY, {"type": "set_layer", "layer": places()})
    doc = apply_command(doc, {"type": "select", "source": "cities", "element": "santiago"})
    doc = apply_command(doc, {"type": "set_map_view", "view": map_view()})
    assert board_view(doc)["selection"]["element"] == "santiago"
    assert board_view(doc)["mapView"] == map_view()


def test_real_map_action_protocol_returns_view_and_streams_without_rebuilding(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-only")
    seen = []
    def first(body):
        tool = next(t for t in body["tools"] if t.get("name") == "map_action")
        assert tool["strict"] is True
        assert '"zoom": 8' in body["instructions"]
        assert '"element": "santiago"' in body["instructions"]
        return [{"type": "function_call", "name": "map_action", "call_id": "view", "arguments": json.dumps({"command": {"type": "set_map_view", "view": map_view()}})}], ""
    def second(body):
        result = json.loads(body["input"][-1]["output"])
        assert result["results"] == [{"ok": True}]
        assert result["view"]["mapView"]["basemap"] == "satellite"
        return [], "Here is the selected site in satellite view."
    request = payload()
    request["canvas"] = apply_command(EMPTY, {"type": "set_layer", "layer": places()})
    request["canvas"] = apply_command(request["canvas"], {"type": "select", "source": "cities", "element": "santiago"})
    request["context"]["learningMap"] = {"zoom": 8}
    import asyncio, httpx
    from backend.teacher import teach
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai([first, second], seen))) as client:
            return [event async for event in teach(request, client)]
    events = asyncio.run(run())
    done = next(e for e in events if e["type"] == "done")
    assert [c["type"] for c in done["commands"]] == ["set_map_view"]
    assert any(e["type"] == "lesson" for e in events)


def test_deep_review_detects_padding_despite_country_spotlights_and_eight_steps():
    doc = apply_command(EMPTY, {"type": "set_layer", "layer": places()})
    step = {"id": "one", "title": "Test", "text": "Test", "layers": ["cities"], "focus": [], "fit": ["CL"],
            "panel": None, "points": [], "callouts": [], "spotlight": ["CL"], "marks": [], "basemap": "plain", "scale": "country"}
    doc = apply_command(doc, {"type": "set_tour", "steps": [{**step, "id": f"step-{i}"} for i in range(8)]})
    report = map_scene_report(doc)
    assert report["distinctFrames"] == 1 and report["pointedSteps"] == 0
    notes = " ".join(review(doc, "deep"))
    assert "same map frame" in notes and "close studies" not in notes  # only one available site
    assert "country spotlight alone" in notes
    varied = copy.deepcopy(doc)
    varied["tour"]["steps"][2].update(fit=["santiago"], scale="local", callouts=[{"anchor": "santiago", "title": "Site", "text": "Evidence"}])
    assert map_scene_report(varied)["distinctFrames"] == 2
