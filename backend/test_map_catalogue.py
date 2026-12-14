import asyncio
import copy
import httpx
import pytest

from backend.admin_boundaries import normalise_collection, administrative_boundaries, _json
from backend.teacher import TOOLS, apply_command, strict_schema, validate_document
from backend.test_teacher import EMPTY, regions, places


def square(name="District A", identity="one"):
    return {"type": "Feature", "properties": {"shapeName": name, "shapeID": identity}, "geometry": {"type": "Polygon", "coordinates": [[[36, 0], [37, 0], [37, 1], [36, 1], [36, 0]]]}}


def test_imports_keep_stable_ids_actual_geometry_source_and_year():
    raw = {"type": "FeatureCollection", "features": [square()]}
    meta = {"boundaryYearRepresented": "2019"}
    first = normalise_collection("KE", meta, raw)
    second = normalise_collection("KE", meta, {"type": "FeatureCollection", "features": [square("Renamed district")]})
    assert first["features"][0]["properties"]["entityId"] == second["features"][0]["properties"]["entityId"]
    assert first["features"][0]["geometry"] == raw["features"][0]["geometry"]
    assert first["boundaryYear"] == "2019"
    assert "CC BY 4.0" in first["source"]["title"]
    assert "No regional statistics" in first["note"]


def test_no_geometry_or_duplicate_identity_cannot_be_imported():
    with pytest.raises(ValueError):
        normalise_collection("KE", {}, {"type": "FeatureCollection", "features": []})
    with pytest.raises(ValueError):
        normalise_collection("KE", {}, {"type": "FeatureCollection", "features": [square(), square()]})


def test_boundary_downloads_cannot_redirect_to_private_or_unrelated_hosts():
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(302, headers={"location": "http://127.0.0.1/private"}))) as client:
            with pytest.raises(ValueError):
                await _json(client, "https://www.geoboundaries.org/example")
    asyncio.run(run())


def test_boundary_reference_pages_register_only_real_imported_ids(monkeypatch):
    from backend import admin_boundaries as boundaries
    async def collection(_):
        return boundaries.register(normalise_collection("KE", {}, {"type": "FeatureCollection", "features": [square(), square("District B", "two")]}))
    monkeypatch.setattr(boundaries, "boundary_collection", collection)
    first = asyncio.run(administrative_boundaries("KE", 0, 1))
    second = asyncio.run(administrative_boundaries("KE", first["nextOffset"], 1))
    assert first["total"] == 2 and first["nextOffset"] == 1
    assert first["areas"][0]["id"] != second["areas"][0]["id"]
    assert second["nextOffset"] is None


def test_responses_schema_requires_explicit_null_for_every_optional_setting():
    def check(node):
        if isinstance(node, list):
            for child in node: check(child)
        elif isinstance(node, dict):
            if node.get("type") == "object":
                assert node.get("additionalProperties") is False
                assert set(node.get("required", [])) == set(node.get("properties", {}))
            for child in node.values(): check(child)
    for tool in TOOLS:
        if tool["type"] == "function": check(tool["parameters"])


def test_category_actions_and_hidden_layers_preserve_existing_content():
    layer = places()
    layer["options"] = {"visibility": "hidden", "minZoom": 9, "maxZoom": 17}
    doc = apply_command(copy.deepcopy(EMPTY), {"type": "set_layer", "layer": layer})
    assert doc["hidden"] == ["cities"]
    filtered = apply_command(doc, {"type": "set_category_visibility", "layer": "cities", "category": "capital", "visible": False}, known_urls={s["url"] for s in layer["sources"]})
    assert filtered["categoryFilters"] == ["cities:capital"]
    assert filtered["layers"] == doc["layers"]
    with pytest.raises(ValueError):
        apply_command(doc, {"type": "set_category_visibility", "layer": "cities", "category": "imaginary", "visible": False})


def test_overview_shows_every_layer_the_last_scene_hid():
    towns = {**places(), "id": "towns", "title": "Towns"}
    optional = {**regions()[1], "options": {"visibility": "hidden"}}
    doc = copy.deepcopy(EMPTY)
    for layer in (places(), towns, optional):
        doc = apply_command(doc, {"type": "set_layer", "layer": layer})
    step = {"id": "city", "title": "A city", "text": "", "layers": ["cities"], "focus": [], "fit": [], "panel": None,
            "points": [], "callouts": [], "spotlight": [], "basemap": "keep", "scale": "auto"}
    doc = apply_command(doc, {"type": "set_tour", "steps": [step]})
    scene = {"id": "city-scene", "camera": {"targets": ["santiago"], "bounds": None, "center": None, "zoom": None, "scale": "local",
                                            "bearing": 0, "pitch": 0, "basemap": "plain", "durationMs": 0},
             "layers": ["cities"], "panelId": None, "primary": "map", "selection": {"source": None, "element": None},
             "filters": [], "hiddenCategories": ["cities:capital"], "highlights": [], "spotlight": [], "annotations": [], "year": "", "layerStyles": []}
    section = {"id": "city", "title": "A city", "objective": "See the city.", "explanation": "One city.", "detail": "",
               "sourceRefs": places()["sources"], "chapter": "", "points": [], "recap": False, "scene": scene,
               "teachingActions": [], "interactions": []}
    intelligence = {"version": 1, "registry": {"features": [], "datasets": [], "networks": []},
                    "tour": {"version": 1, "id": "city-tour", "title": "A city", "sections": [section]}, "filters": [], "isolated": [],
                    "layerGroups": [], "bookmarks": [], "detailLevel": "overview", "primary": "map"}
    doc = apply_command(doc, {"type": "set_intelligence", "intelligence": intelligence})
    # The browser enters the part: only its cities show, without capitals.
    doc["hidden"] = ["towns", "kenya-pop"]
    doc["categoryFilters"] = ["cities:capital"]
    overview = apply_command(doc, {"type": "go_to_step", "index": -1})
    # "Show everything" shows the whole lesson; an optional layer stays off.
    assert overview["hidden"] == ["kenya-pop"]
    assert overview["categoryFilters"] == []
    assert apply_command(doc, {"type": "go_to_step", "index": 0})["hidden"] == ["towns", "kenya-pop"]


def test_requested_year_cannot_relabel_a_different_observation():
    _, layer = regions()
    doc = apply_command(copy.deepcopy(EMPTY), {"type": "set_layer", "layer": layer})
    view = {"targets": ["KE"], "scale": "country", "basemap": "plain", "layers": None, "zoom": None, "bearing": 0, "pitch": 0, "year": "2050"}
    with pytest.raises(ValueError, match="year is unavailable"):
        apply_command(doc, {"type": "set_map_view", "view": view})
    view["year"] = "2019"
    assert apply_command(doc, {"type": "set_map_view", "view": view})["mapView"]["year"] == "2019"


def test_historical_data_drops_conflicting_observations_and_never_fills_missing_years(monkeypatch):
    import backend.region_history as history
    history._CACHE.clear()
    monkeypatch.setitem(history.WIKIDATA["countries"], "KE", {"ke-one": {"wikidata": "Q1"}})
    bindings = [{"item": {"value": "http://www.wikidata.org/entity/Q1"}, "value": {"value": str(v)}, "date": {"value": year + "-01-01T00:00:00Z"}} for year, v in [("2011", 100), ("2019", 120), ("2019", 130), ("2022", 150)]]
    class Client:
        async def __aenter__(self): return self
        async def __aexit__(self, *_): pass
        async def get(self, *_args, **_kwargs): return httpx.Response(200, json={"results": {"bindings": bindings}}, request=httpx.Request("GET", "https://query.wikidata.org/sparql"))
    monkeypatch.setattr(history.httpx, "AsyncClient", lambda **_: Client())
    result = asyncio.run(history.region_history("KE", "population"))
    assert [f["label"] for f in result["frames"]] == ["2011", "2022"]
    assert result["frames"][0]["values"][0]["value"] == 100
    assert "Reference boundaries may differ" in result["note"]
    history._CACHE.clear()
