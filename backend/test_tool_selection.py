import copy
import json

import pytest
from jsonschema import Draft202012Validator

from backend.tool_selection import select_tools_for_choice
from backend.teacher import TOOLS
from backend.explanation import PLAN_LESSON, WRITE_EXPLANATION, PLAN_TOUR


def available_tools():
    return [*TOOLS, PLAN_LESSON, WRITE_EXPLANATION, PLAN_TOUR]


@pytest.mark.parametrize("name", ["plan_lesson", "write_explanation", "plan_tour", "map_teach"])
def test_forced_function_keeps_its_complete_schema_and_omits_unreachable_tools(name):
    available = available_tools()
    original = copy.deepcopy(available)
    selected = select_tools_for_choice(available, {"type": "function", "name": name})
    expected = next(tool for tool in available if tool.get("name") == name)
    assert selected == [expected]
    assert selected[0] is expected
    assert available == original
    assert len(json.dumps(selected)) < len(json.dumps(available)) * 0.2


def test_forced_builtin_search_omits_all_function_schemas():
    available = available_tools()
    selected = select_tools_for_choice(available, {"type": "web_search"})
    assert len(selected) == 1 and selected[0]["type"] == "web_search"
    assert selected[0] is next(tool for tool in available if tool["type"] == "web_search")


@pytest.mark.parametrize("choice", [None, "auto", "required", {}, {"type": "function"},
                                     {"type": "function", "name": "missing"},
                                     {"type": "function", "name": "web_search"},
                                     {"type": "unknown"}])
def test_unforced_or_invalid_choices_preserve_every_tool_and_all_seven_groups(choice):
    available = available_tools()
    selected = select_tools_for_choice(available, choice)
    assert selected is available
    assert {"map_navigate", "map_compose", "network_operate", "geo_analyze",
            "map_compare", "map_teach", "map_inspect_state"} <= {
                tool.get("name") for tool in selected}


def test_unavailable_builtin_preserves_original_tools():
    available = [PLAN_LESSON]
    assert select_tools_for_choice(available, {"type": "web_search"}) is available


def test_required_publication_operation_omits_unpublished_tour_actions_and_preserves_definitions():
    available = available_tools()
    original = copy.deepcopy(available)
    selected = select_tools_for_choice(available, {"type": "function", "name": "map_teach"},
                                       required_operation="map.teach.presentSteps")
    tool = selected[0]
    source = next(tool for tool in available if tool.get("name") == "map_teach")
    schema = tool["parameters"]
    Draft202012Validator.check_schema(schema)
    assert [branch["properties"]["operation"]["const"]
            for branch in schema["properties"]["request"]["anyOf"]] == ["map.teach.presentSteps"]
    assert schema["$defs"] == source["parameters"]["$defs"]
    assert tool is not source and available == original
    # A tool valid for an existing tour cannot replace publication in this stage.
    spotlight = {"request": {"operation": "map.teach.spotlight", "args": {"targets": ["CL"]}}}
    assert Draft202012Validator(source["parameters"]).is_valid(spotlight)
    assert not Draft202012Validator(schema).is_valid(spotlight)
    assert len(json.dumps(tool)) < len(json.dumps(source))


def test_unknown_required_operation_keeps_the_forced_functions_original_schema():
    available = available_tools()
    selected = select_tools_for_choice(available, {"type": "function", "name": "map_teach"},
                                       required_operation="map.teach.unknown")
    assert selected[0] is next(tool for tool in available if tool.get("name") == "map_teach")


@pytest.mark.parametrize("referenced_section", [False, True])
def test_publication_omits_saved_prose_and_rebinding_restores_the_standard_contract(referenced_section):
    from backend.explanation import Explanation
    from backend.map_intelligence import CONTRACT
    from backend.test_teacher import authoring_material, lesson_steps
    available = copy.deepcopy(available_tools())
    source = next(tool for tool in available if tool.get("name") == "map_teach")
    if referenced_section:
        branch = next(branch for branch in source["parameters"]["properties"]["request"]["anyOf"]
                      if branch["properties"]["operation"]["const"] == "map.teach.presentSteps")
        sections = branch["properties"]["args"]["properties"]["tour"]["properties"]["sections"]
        source["parameters"]["$defs"]["publicationSection"] = sections["items"]
        sections["items"] = {"$ref": "#/$defs/publicationSection"}
    original = copy.deepcopy(available)
    section_ids = [step["id"] for step in lesson_steps()]
    selected = select_tools_for_choice(available, {"type": "function", "name": "map_teach"},
                                       required_operation="map.teach.presentSteps", section_ids=section_ids)[0]
    schema = selected["parameters"]
    Draft202012Validator.check_schema(schema)
    scene = {"id": "overview-scene", "camera": {"targets": ["CL"], "bounds": None, "center": None,
             "zoom": None, "scale": "country", "bearing": 0, "pitch": 0, "basemap": "plain", "durationMs": 0},
             "layers": [], "panelId": None, "primary": "map", "selection": {"source": None, "element": None},
             "filters": [], "hiddenCategories": [], "highlights": [], "spotlight": [], "annotations": [],
             "year": "", "layerStyles": [], "componentHighlights": None, "comparison": None}
    request = {"request": {"operation": "map.teach.presentSteps", "args": {"tour": {
        "version": 1, "id": "city-tour", "title": "A sourced lesson", "sections": [{
            "id": identity, "chapter": "", "scene": {**copy.deepcopy(scene), "id": identity + "-scene"}, "teachingActions": [], "interactions": []} for identity in section_ids]}}}}
    validator = Draft202012Validator(schema)
    validator.validate(request)
    wrong_id = copy.deepcopy(request)
    wrong_id["request"]["args"]["tour"]["sections"][0]["id"] = "invented-section"
    assert not validator.is_valid(wrong_id)
    wrong_count = copy.deepcopy(request)
    wrong_count["request"]["args"]["tour"]["sections"].pop()
    assert not validator.is_valid(wrong_count)
    for name in ("title", "objective", "explanation", "detail", "sourceRefs", "points", "recap"):
        invented = copy.deepcopy(request)
        invented["request"]["args"]["tour"]["sections"][0][name] = "Invented replacement narration"
        assert not validator.is_valid(invented)
    assert available == original
    assert not Draft202012Validator(source["parameters"]).is_valid(request)

    explanation = Explanation()
    url = "https://example.org/verified"
    source_ref = {"url": url, "title": "Verified source", "date": None}
    joint, script, storyboard = authoring_material(urls=[url])
    explanation.plan_lesson(joint, True)
    explanation.write(script, {url: source_ref}, lambda value: value, True)
    explanation.plan(storyboard, "auto")
    rebound = copy.deepcopy(request)
    rebound["request"]["args"]["tour"] = explanation.bind_scene_tour(request["request"]["args"]["tour"])
    Draft202012Validator(source["parameters"]).validate(rebound)
    Draft202012Validator(CONTRACT["groups"]["map_teach"]).validate(rebound)
    section = rebound["request"]["args"]["tour"]["sections"][0]
    assert section["explanation"] == explanation.script["paragraphs"][0]["text"]
    assert section["sourceRefs"] == [source_ref]
    assert "explanation" not in request["request"]["args"]["tour"]["sections"][0]


@pytest.mark.parametrize("section_ids", [None, [], ["overview", "overview"], "overview", ["overview", 3]])
def test_invalid_optional_section_ids_keep_the_generic_id_and_count_constraints(section_ids):
    available = available_tools()
    selected = select_tools_for_choice(available, {"type": "function", "name": "map_teach"},
                                       required_operation="map.teach.presentSteps", section_ids=section_ids)[0]
    sections = selected["parameters"]["properties"]["request"]["anyOf"][0]["properties"]["args"]["properties"]["tour"]["properties"]["sections"]
    assert sections["minItems"] == 1 and sections["maxItems"] == 60
    assert "enum" not in sections["items"]["properties"]["id"]
