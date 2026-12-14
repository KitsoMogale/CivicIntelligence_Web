"""Readable geography must resolve before a scene is saved for later playback."""
import copy

from backend.reference import canonical_ref
from backend.teacher import canonical_scene_tour


def scene_tour():
    return {"sections": [{"id": "states-own", "scene": {
        "camera": {"targets": ["us-california"]},
        "highlights": ["us-california"], "spotlight": ["us-california"],
        "annotations": [{"kind": "arrow", "target": "us-california", "to": "us-texas", "text": "Compare responsibilities"}],
        "selection": {"source": "states", "element": "us-california"},
        "componentHighlights": [{"componentId": "structure", "ids": ["us-california"]}],
    }, "teachingActions": [
        {"operation": "map.navigate", "targetId": None, "args": {"camera": {"targets": ["us-california"]}}},
        {"operation": "map.teach.spotlight", "targetId": "us-california", "args": {"targets": ["us-california"]}},
        {"operation": "map.teach.annotate", "targetId": None, "args": {"annotations": [{"kind": "circle", "target": "us-california", "to": ""}]}},
        {"operation": "map.teach.highlight", "targetId": None, "args": {"targets": ["us-california"], "componentId": None}},
        {"operation": "map.teach.highlight", "targetId": None, "args": {"targets": ["us-california"], "componentId": "structure"}},
    ], "interactions": [{"event": "featureClick", "targetIds": ["us-california"]}]}]}


def document():
    return {"layers": [{"id": "states", "kind": "areas", "areas": [{"id": canonical_ref("us-california")}]}],
            "components": [{"id": "structure"}]}


def test_area_alias_is_resolved_in_all_geographic_scene_and_action_references():
    tour = scene_tour()
    before = copy.deepcopy(tour)
    corrected = canonical_scene_tour(tour, document())["sections"][0]
    california, texas = canonical_ref("us-california"), canonical_ref("us-texas")
    assert california != "us-california"
    assert corrected["scene"]["selection"] == {"source": "states", "element": california}
    assert corrected["scene"]["camera"]["targets"] == corrected["scene"]["highlights"] == corrected["scene"]["spotlight"] == [california]
    assert corrected["scene"]["annotations"][0]["target"] == california
    assert corrected["scene"]["annotations"][0]["to"] == texas
    actions = corrected["teachingActions"]
    assert actions[0]["args"]["camera"]["targets"] == [california]
    assert actions[1]["targetId"] == california and actions[1]["args"]["targets"] == [california]
    assert actions[2]["args"]["annotations"][0]["target"] == california
    assert actions[3]["args"]["targets"] == [california]
    assert corrected["interactions"][0]["targetIds"] == [california]
    assert tour == before


def test_panel_element_ids_are_preserved_even_when_they_match_a_geographic_alias():
    tour = scene_tour()
    tour["sections"][0]["scene"]["selection"]["source"] = "structure"
    section = canonical_scene_tour(tour, document())["sections"][0]
    assert section["scene"]["selection"]["element"] == "us-california"
    assert section["scene"]["componentHighlights"][0]["ids"] == ["us-california"]
    assert section["teachingActions"][4]["args"]["targets"] == ["us-california"]


def test_selection_uses_its_own_container_while_registered_camera_targets_keep_their_ids():
    doc = document()
    # A real custom feature elsewhere may legitimately use the readable string.
    doc["intelligence"] = {"registry": {"features": [{"id": "us-california"}]}}
    doc["layers"].append({"id": "custom-places", "kind": "places", "places": [{"id": "us-california"}]})
    section = canonical_scene_tour(scene_tour(), doc)["sections"][0]
    assert section["scene"]["selection"]["element"] == canonical_ref("us-california")
    assert section["scene"]["camera"]["targets"] == ["us-california"]
    custom = scene_tour()
    custom["sections"][0]["scene"]["selection"]["source"] = "custom-places"
    assert canonical_scene_tour(custom, doc)["sections"][0]["scene"]["selection"]["element"] == "us-california"
