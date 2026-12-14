"""Regression checks for useful, supported per-section teaching displays."""
import json

import pytest

from backend.visual_teaching import (
    CONTRACT,
    SceneQualityError,
    VISUAL_TOOLKIT,
    VISUAL_TOOLKIT_INSTRUCTIONS,
    legacy_scene_tour,
    scene_quality_issues,
    validate_teaching_scenes,
)


def section(identity, **scene_fields):
    return {
        "id": identity,
        "teachingActions": [],
        "scene": {
            "camera": {"targets": ["US"], "zoom": 3, "durationMs": 0},
            "layers": ["states"], "panelId": None, "primary": "map",
            "selection": {"source": None, "element": None},
            "filters": [], "hiddenCategories": [], "highlights": [],
            "spotlight": [], "annotations": [], "year": "",
            "layerStyles": [], "componentHighlights": [], "comparison": None,
            **scene_fields,
        },
    }


def document(*panels):
    return {"components": list(panels), "layers": [{"id": "states", "kind": "areas"}]}


def hierarchy():
    return {"id": "branches", "kind": "hierarchy", "text": "Three branches of government.",
            "nodes": [{"id": "node-" + str(index)} for index in range(10)]}


def action(identity, operation, args, trigger="onEnter"):
    return {"id": identity, "operation": operation, "args": args,
            "trigger": trigger, "targetId": None}


def preparation_branches(group):
    request = CONTRACT["groups"][group]["properties"]["request"]
    return request.get("anyOf", request.get("oneOf", [request]))


def publication_schema():
    return next(branch for branch in preparation_branches("map_teach")
                if branch["properties"]["operation"]["const"] == "map.teach.presentSteps")


def test_guide_keeps_every_callable_operation_in_its_real_group():
    expected = {
        group: sorted(branch["properties"]["operation"]["const"]
                      for branch in preparation_branches(group))
        for group in CONTRACT["groups"]
    }
    assert VISUAL_TOOLKIT["preparationTools"] == expected
    assert len(expected) == 7
    assert "map.navigate" not in expected["map_teach"]
    assert "map.teach.showPanel" not in expected["map_teach"]
    assert "map.compose.filter" not in expected["map_compose"]


def test_player_actions_match_the_executable_scene_action_schema():
    sections = publication_schema()["properties"]["args"]["properties"]["tour"]["properties"]["sections"]
    actions = sections["items"]["properties"]["teachingActions"]["items"]
    supported = {branch["properties"]["operation"]["const"]
                 for branch in actions.get("anyOf", actions.get("oneOf", []))}
    assert set(VISUAL_TOOLKIT["playerActions"]) == supported
    assert "filterChange/mapClick" in " ".join(VISUAL_TOOLKIT["limits"])
    assert "current UI does not execute" in " ".join(VISUAL_TOOLKIT["limits"])
    assert len(VISUAL_TOOLKIT_INSTRUCTIONS) < 14500


def test_three_unchanged_scenes_fail_even_with_different_zoom_wait_and_action_ids():
    sections = []
    for index in range(10):
        item = section("step-" + str(index))
        item["scene"]["camera"].update(zoom=index + 1, durationMs=index * 500)
        item["teachingActions"] = [action("pause-" + str(index), "map.teach.wait", {"durationMs": index * 100})]
        sections.append(item)
    issues = scene_quality_issues({"sections": sections}, document())
    assert [issue["sectionId"] for issue in issues if issue["code"] == "unchanged_visual"] == ["step-" + str(i) for i in range(2, 10)]
    with pytest.raises(SceneQualityError, match="unchanged visual"):
        validate_teaching_scenes({"sections": sections}, document())


def test_reordering_the_same_highlights_and_layers_is_still_unchanged():
    sections = [section("one", layers=["states", "cities"], highlights=["city-a", "city-b"]),
                section("two", layers=["cities", "states"], highlights=["city-b", "city-a"]),
                section("three", layers=["states", "cities"], highlights=["city-a", "city-b"])]
    issues = scene_quality_issues({"sections": sections}, document())
    assert [(issue["sectionId"], issue["code"]) for issue in issues] == [("three", "unchanged_visual")]


def test_only_one_bare_country_orientation_is_allowed():
    sections = [section("step-" + str(index), layers=[], highlights=["US"], spotlight=["US"])
                for index in range(10)]
    issues = scene_quality_issues({"sections": sections}, document())
    assert [issue["sectionId"] for issue in issues if issue["code"] == "empty_scene"] == ["step-" + str(i) for i in range(1, 10)]
    validate_teaching_scenes({"sections": [sections[0]]}, document())


@pytest.mark.parametrize("kind", ["chart", "hierarchy", "relationships", "timeline", "stats", "quiz"])
def test_primary_visual_needs_renderable_content_not_only_description(kind):
    panel = {"id": "empty", "kind": kind, "text": "This describes a visual which has not been prepared.",
             "nodes": [], "edges": [], "series": [], "events": [], "rows": [], "questions": []}
    tour = {"sections": [section("first", primary="chart" if kind == "chart" else "panel", panelId="empty")]}
    issues = scene_quality_issues(tour, document(panel))
    assert len(issues) == 1
    assert issues[0]["code"] == "empty_panel"
    assert issues[0]["requiresPreparation"] is True


def test_same_sourced_diagram_can_teach_ten_sections_with_distinct_node_focus():
    sections = [section("step-" + str(index), layers=[], primary="diagram", panelId="branches",
                        componentHighlights=[{"componentId": "branches", "ids": ["node-" + str(index)]}])
                for index in range(10)]
    validate_teaching_scenes({"sections": sections}, document(hierarchy()))


def test_distinct_local_highlight_actions_can_progress_a_shared_diagram():
    sections = []
    for index in range(10):
        item = section("step-" + str(index), layers=[], primary="diagram", panelId="branches")
        item["teachingActions"] = [action("focus-" + str(index), "map.teach.highlight",
                                         {"targets": ["node-" + str(index)], "componentId": "branches"}, "onNext")]
        sections.append(item)
    validate_teaching_scenes({"sections": sections}, document(hierarchy()))


def test_meaningful_layer_reveals_are_supported_and_empty_reveals_are_not_evidence():
    sections = []
    for index in range(10):
        item = section("step-" + str(index), layers=[])
        item["teachingActions"] = [action("reveal-" + str(index), "map.teach.reveal", {"layerIds": ["evidence-" + str(index)]})]
        sections.append(item)
    validate_teaching_scenes({"sections": sections}, document())
    for item in sections:
        item["teachingActions"][0]["args"]["layerIds"] = []
    assert sum(issue["code"] == "empty_scene" for issue in scene_quality_issues({"sections": sections}, document())) == 9


def test_useful_chart_and_text_panels_remain_supported():
    chart = {"id": "trend", "kind": "chart", "series": [{"points": [{"label": "2024", "value": 0}]}]}
    text = {"id": "definition", "kind": "panel", "text": "Federalism divides powers between the national and state governments."}
    tour = {"sections": [section("trend", primary="chart", panelId="trend"),
                         section("term", primary="panel", panelId="definition")]}
    validate_teaching_scenes(tour, document(chart, text))


@pytest.mark.parametrize("chart", [
    {"chartType": "bar", "series": [{"points": [{"label": "2024", "value": None}]}]},
    {"chartType": "treemap", "series": [{"points": [{"label": "A", "value": 0}]}]},
    {"chartType": "sankey", "nodes": [{"id": "a"}, {"id": "b"}], "edges": [{"source": "a", "target": "b", "value": None}]},
    {"chartType": "scatter", "series": [{"points": [{"label": "A", "value": 1}]}, {"points": [{"label": "B", "value": 2}]}]},
])
def test_blank_numeric_charts_are_not_primary_teaching_visuals(chart):
    panel = {"id": "empty", "kind": "chart", **chart}
    tour = {"sections": [section("first", primary="chart", panelId="empty")]}
    assert [issue["code"] for issue in scene_quality_issues(tour, document(panel))] == ["empty_panel"]


def test_quality_review_preserves_the_authored_tour_and_objects():
    doc = document(hierarchy())
    tour = {"sections": [section("first", panelId="branches", primary="diagram")]}
    before = json.dumps([doc, tour], sort_keys=True)
    validate_teaching_scenes(tour, doc)
    assert json.dumps([doc, tour], sort_keys=True) == before


def test_legacy_tours_receive_the_same_repeated_visual_checks():
    doc = document(hierarchy())
    doc["tour"] = {"steps": [{"id": "step-" + str(index), "fit": ["US"], "panel": "branches", "layers": []}
                               for index in range(3)]}
    converted = legacy_scene_tour(doc)
    assert converted["sections"][0]["scene"]["primary"] == "diagram"
    assert [issue["code"] for issue in scene_quality_issues(converted, doc)] == ["unchanged_visual"]
