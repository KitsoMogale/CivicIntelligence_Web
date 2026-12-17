"""Going to the actual thing: a found building, works, port or stretch of road comes with its mapped outline, shots of it
frame that outline (a detail shot fills the view with it), focus goes to a site at its own size, a road is found whole by
its number, and the live teacher hears which view each paragraph showed."""
import asyncio
import copy
import json

import httpx
import pytest

from backend import features as F
from backend import live_agent as L
from backend import reference as R
from backend.datasets import DatasetStore, data_pack, register_tool_result
from backend.patterns import LessonCompiler
from backend.reference import site_ref
from backend.teacher import apply_command
from backend.test_live_agent import KE_OUTPUT, collect, found, live_scene, payload, step_events
from backend.test_network_scenes import EMPTY
from backend.test_pen_moves import bit, move, para
from backend.test_storyboard_pipeline import known_urls, mock_openai

JSE = "https://www.openstreetmap.org/way/132459003"
SANDTON = "https://www.openstreetmap.org/relation/2"
KENDAL = "https://www.openstreetmap.org/node/3"
KNOWN = {JSE, SANDTON, KENDAL, "https://www.johannesburgwater.co.za/"}
RING = [[28.0569, -26.1032], [28.0576, -26.1032], [28.0576, -26.1026], [28.0569, -26.1026], [28.0569, -26.1032]]
TEXT = "The Johannesburg Stock Exchange lists the country's largest companies and sets the price of their shares. " * 3


class Clock:
    """Nominatim's one request a second, without the waiting."""

    def __init__(self):
        self.t = 0.0

    def monotonic(self):
        self.t += 10
        return self.t


@pytest.fixture
def quick(monkeypatch):
    """Fresh place caches, and Nominatim's spacing between requests on a clock that never waits."""
    monkeypatch.setattr(R, "time", Clock())
    monkeypatch.setattr(R, "_last_place", [0.0])
    monkeypatch.setattr(R, "_place_cache", {})
    monkeypatch.setattr(R, "_footprint_cache", {})


def search_result(osm_type, osm_id, lon, lat, category, kind, addresstype, box):
    return {"osm_type": osm_type, "osm_id": osm_id, "lon": str(lon), "lat": str(lat), "display_name": f"{kind}, Johannesburg",
            "category": category, "type": kind, "addresstype": addresstype, "boundingbox": [str(b) for b in box]}


def test_a_found_building_brings_its_mapped_outline_and_cities_stay_points(quick):
    searches, lookups = [], []
    answers = {
        "Johannesburg Stock Exchange": [search_result("way", 132459003, 28.0572, -26.1029, "building", "commercial", "building",
                                                      [-26.1032, -26.1026, 28.0569, 28.0576])],
        "Gauteng": [search_result("relation", 349344, 28.2, -26.0, "boundary", "administrative", "state", [-26.9, -25.1, 27.0, 29.1])],
        "Sandton City clock": [search_result("node", 5, 28.05, -26.1, "amenity", "clock", "amenity", [-26.1, -26.1, 28.05, 28.05])],
    }

    def nominatim(request):
        assert "CivicIntelligence" in request.headers["user-agent"]
        if request.url.path.endswith("/lookup"):
            lookups.append(request.url.params["osm_ids"])
            assert request.url.params["polygon_geojson"] == "1"
            return httpx.Response(200, json=[{"osm_type": "way", "osm_id": 132459003,
                                              "geojson": {"type": "Polygon", "coordinates": [RING]}}])
        searches.append(request.url.params["q"])
        return httpx.Response(200, json=answers[request.url.params["q"]])

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(nominatim)) as client:
            shapes = {}
            found = await R.find_places([{"query": q, "country": "ZA"} for q in answers], client, shapes)
            return found, shapes
    found, shapes = asyncio.run(run())
    jse, gauteng, clock = (p["results"][0] for p in found["places"])
    # Only the building is looked up, once, for all queries; a province and a mapped point stay points.
    assert lookups == ["W132459003"] and len(searches) == 3
    assert jse["footprint"] == "outline, about 70 m across" and "footprint" not in gauteng and "footprint" not in clock
    assert shapes[site_ref(JSE)]["geometry"]["type"] == "Polygon"
    assert not any("_osm" in r for p in found["places"] for r in p["results"]), "internal keys never reach the AI"
    # As a dataset: the building is physical (not a body's stand-in) and the summary says its outline is mapped.
    store = DatasetStore()
    summary = register_tool_result("find_places", {}, found, store, "ZA")[0]
    item = next(i for i in store.get("places")["items"] if i["id"] == "johannesburg-stock-exchange")
    assert item["footprint"] == {"ref": site_ref(JSE), "shape": "outline"} and not item["broad"]
    assert summary["outlinesMapped"] == ["johannesburg-stock-exchange"]


def test_a_failed_outline_lookup_keeps_the_points(quick):

    def nominatim(request):
        if request.url.path.endswith("/lookup"):
            return httpx.Response(503)
        return httpx.Response(200, json=[search_result("way", 7, 31.0, -29.87, "landuse", "harbour", "landuse", [-29.9, -29.85, 31.0, 31.05])])

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(nominatim)) as client:
            return await R.find_places([{"query": "Port of Durban", "country": "ZA"}], client, {})
    port = asyncio.run(run())["places"][0]["results"][0]
    assert port["longitude"] == 31.0 and "footprint" not in port


@pytest.fixture
def city():
    """The JSE found with its building outline, Sandton (a suburb) and Kendal power station (a point, no outline)."""
    store, shapes = DatasetStore(), {site_ref(JSE): {"geometry": {"type": "Polygon", "coordinates": [RING]}}}

    def place(query, lon, lat, kind, url, footprint=None):
        return {"query": query, "results": [{"name": query, "longitude": lon, "latitude": lat, "kind": kind, "precision": "approximate",
                                             "source": {"title": "OpenStreetMap · " + query, "url": url, "date": None},
                                             **({"footprint": footprint} if footprint else {})}]}
    register_tool_result("find_places", {}, {"places": [
        place("Johannesburg Stock Exchange", 28.0572, -26.1029, "building/commercial", JSE, "outline, about 70 m across"),
        place("Sandton", 28.06, -26.1, "place/suburb", SANDTON),
        place("Kendal Power Station", 28.97, -26.09, "power/plant", KENDAL)]}, store, "ZA")
    return LessonCompiler(store, shapes, "ZA", KNOWN)


def accepted(compiler, commands, known=KNOWN):
    doc, removed = copy.deepcopy(EMPTY), []
    for command in commands + compiler.finish("Lesson"):
        doc = apply_command(doc, command, known, removed)
    assert removed == []
    return doc


def cameras(section, beat):
    wanted = set(section["beats"][beat]["actions"])
    return [a["args"]["camera"] for a in section["teachingActions"] if a["id"] in wanted and a["operation"] == "map.navigate"]


def lit(section, beat, operation):
    wanted = set(section["beats"][beat]["actions"])
    return next(a["args"]["targets"] for a in section["teachingActions"] if a["id"] in wanted and a["operation"] == operation)


def test_shots_of_a_found_building_frame_its_real_outline(city):
    scene = bit("markets", "places", [
        para(TEXT, "overview"),
        para(TEXT, "focus", ["johannesburg-stock-exchange"]),
        para(TEXT, moves=[move("detail", ["johannesburg-stock-exchange"]), move("label", ["johannesburg-stock-exchange"])])],
        data=["places"])
    commands, section = city.compile(scene)
    doc = accepted(city, commands)   # the canvas contract takes the site scale and the outline layer
    sites = next(l for l in doc["layers"] if l["id"].startswith("sites-"))
    outline = sites["shapes"][0]
    assert outline["id"] == "johannesburg-stock-exchange-site" and outline["geometry"]["type"] == "Polygon"
    assert sites["color"] == "amber" and sites["sources"][0]["url"] == JSE and sites["id"] in section["scene"]["layers"]
    assert [s["id"] for s in sites["shapes"]] == ["johannesburg-stock-exchange-site"], "only mapped outlines are drawn"
    # A glowing edge with no wash, so the satellite still shows the building inside; the place's marker carries its name.
    assert (sites["style"], sites["labels"], sites["options"]["emphasis"]) == ("outline", "none", "glow")
    # Focus goes to the building at its own size (not 25 km around it), and lights its outline with its point.
    focus = cameras(section, 1)[-1]
    assert (focus["scale"], focus["targets"]) == ("local", ["johannesburg-stock-exchange-site"])
    assert set(lit(section, 1, "map.teach.spotlight")) == {"johannesburg-stock-exchange", "johannesburg-stock-exchange-site"}
    # A detail shot fills the view with the building itself, tilted, in satellite.
    detail = cameras(section, 2)[-1]
    assert (detail["scale"], detail["targets"], detail["basemap"], detail["pitch"]) == (
        "site", ["johannesburg-stock-exchange-site"], "satellite", 55)
    # Close looks on the detailed map raise the city's buildings.
    assert doc["tour"]["steps"][-1]["buildings"] is True
    assert not [w for w in city.warnings if "detail" in w]


def test_outlines_appear_with_their_places(city):
    """Provinces by output first; the stock exchange (and so its outline) only when a paragraph brings it in."""
    data_pack("ZA", city.store)
    known = KNOWN | known_urls(city.store)
    compiler = LessonCompiler(city.store, city.shapes, "ZA", known)
    commands, section = compiler.compile(bit("money", "concentration", [
        para(TEXT, "overview"),
        para(TEXT, moves=[move("show", ["johannesburg-stock-exchange"])]),
        para(TEXT, moves=[move("detail", ["johannesburg-stock-exchange"])])], data=["za-gdp", "places"]))
    accepted(compiler, commands, known)
    sites = next(l["id"] for l in compiler.layers.values() if l["id"].startswith("sites-"))
    places = next(l["id"] for l in compiler.layers.values()
                  if any(p["id"] == "johannesburg-stock-exchange" for p in l.get("places") or []))
    assert places not in section["scene"]["layers"] and sites not in section["scene"]["layers"], "both wait"
    wanted = set(section["beats"][1]["actions"])
    shown = [a["args"]["layerIds"] for a in section["teachingActions"] if a["id"] in wanted and a["operation"] == "map.teach.reveal"]
    assert shown and places in shown[0] and sites in shown[0], "the outline comes with its place"
    assert cameras(section, 2)[-1]["targets"] == ["johannesburg-stock-exchange-site"]


def test_a_detail_shot_without_an_outline_stays_close_and_says_so(city):
    _, section = city.compile(bit("power", "places", [
        para(TEXT, moves=[move("detail", ["kendal-power-station"])]),
        para(TEXT, moves=[move("detail", ["sandton"])])], data=["places"]))
    point, suburb = cameras(section, 0)[-1], cameras(section, 1)[-1]
    assert (point["scale"], point["targets"]) == ("local", ["kendal-power-station"])
    assert (suburb["scale"], suburb["basemap"]) == ("region", "keep")
    assert any("no outline is mapped for Kendal Power Station" in w for w in city.warnings)
    assert any("Sandton stands for a city or area" in w for w in city.warnings)


def test_zooming_in_on_a_small_mapped_outline_fills_the_view(city):
    _, section = city.compile(bit("jse", "zoom_in", [para(TEXT, "zoom", ["johannesburg-stock-exchange"])], data=["places"],
                                  focus=["johannesburg-stock-exchange"]))
    zoom = next(c for c in cameras(section, 0) if c["durationMs"] == 2200)
    assert (zoom["scale"], zoom["targets"], zoom["basemap"]) == ("site", ["johannesburg-stock-exchange-site"], "satellite")
    assert section["scene"]["camera"]["targets"] == ["johannesburg-stock-exchange-site"], "the scene opens framed on it"


def test_close_looks_at_a_site_show_the_ground_on_a_terrain_scene(city):
    """A scene on the terrain map still shows a site itself up close: the satellite for a close or detail shot, the streets
    for a focus. A suburb (an area, not a site) keeps the scene's terrain, and a scene on the streets map stays on it."""
    _, section = city.compile({**bit("coal", "places", [
        para(TEXT, "focus", ["kendal-power-station"]),
        para(TEXT, moves=[move("close", ["johannesburg-stock-exchange"])]),
        para(TEXT, moves=[move("detail", ["johannesburg-stock-exchange"])]),
        para(TEXT, "focus", ["sandton"])], data=["places"]), "basemap": "terrain"})
    focus, close, detail, suburb = (cameras(section, beat)[-1] for beat in range(4))
    assert (focus["scale"], focus["basemap"]) == ("local", "detailed")
    assert close["basemap"] == detail["basemap"] == "satellite"
    assert (suburb["scale"], suburb["basemap"]) == ("region", "terrain")
    _, section = city.compile({**bit("streets", "places", [para(TEXT, moves=[move("close", ["johannesburg-stock-exchange"])])],
                                     data=["places"]), "basemap": "detailed"})
    assert cameras(section, 0)[-1]["basemap"] == "detailed"


RETRIEVED = "2026-12-17T08:00:00+00:00"
PLANT = [[28.95, -26.10], [28.99, -26.10], [28.99, -26.07], [28.95, -26.07], [28.95, -26.10]]


def plant_row(outline=True):
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [28.97, -26.09]},
            "properties": {"osm_type": "W", "osm_id": 11, "area_m2": 9.6e6,
                           "tags": {"power": "plant", "name": "Kendal Power Station", "plant:source": "coal"},
                           "outline": json.dumps({"type": "Polygon", "coordinates": [PLANT]}) if outline else None}}


def test_icons_bring_their_own_outline_from_the_feature_search(monkeypatch):
    items, _, _ = F.build([plant_row()], [], [], ["power-station"], "any", "", 10, RETRIEVED)
    assert items[0]["footprint"]["type"] == "Polygon"
    assert "footprint" not in F.build([plant_row(False)], [], [], ["power-station"], "any", "", 10, RETRIEVED)[0][0]
    sql = F.points_sql(["power-station"], "any", {"box": "geom && x", "exact": "", "span": 1.0, "with": ""}, "", 10)
    assert "ST_AsGeoJSON" in sql and "AS outline" in sql

    async def postpass(client, sql):
        return [plant_row()] if "FROM postpass_pointpolygon" in sql and "AS outline" in sql else []
    monkeypatch.setattr(F, "_postpass", postpass)
    store, shapes = DatasetStore(), {}
    args = {"kinds": ["power-station"], "near": "", "km": None, "bounds": [28.8, -26.25, 29.15, -25.95], "country": "", "name": "",
            "status": "any", "limit": 10}
    result = asyncio.run(F.find_features(args, None, store, shapes, "ZA"))
    item = result["_store"]["items"][0]
    assert item["footprint"]["ref"] in shapes and shapes[item["footprint"]["ref"]]["geometry"]["type"] == "Polygon"
    assert "real outline mapped" in result["note"]
    summary = register_tool_result("find_features", args, result, store, "ZA")[0]
    assert summary["features"][0][3] == "point, outline mapped"
    # The compiler draws that outline when a bit goes close.
    compiler = LessonCompiler(store, shapes, "ZA", {F.OSM_COPYRIGHT, "https://www.openstreetmap.org/way/11"})
    commands, section = compiler.compile(bit("plant", "places", [
        para(TEXT, moves=[move("close", ["kendal-power-station"])])], data=[summary["id"]]))
    close = cameras(section, 0)[-1]
    assert close["targets"] == ["kendal-power-station-site"] and close["scale"] == "local"


def test_a_road_is_found_whole_by_its_number():
    named = F._name_sql("N3")
    assert "LIKE '%;N3;%'" in named and "tags->>'ref'" in named
    assert "tags->>'ref'" not in F._name_sql("Vaal"), "a name that is not a road number matches names only"
    assert "LIKE '%;I95;%'" in F._name_sql("I-95")
    sql = F.lines_sql(["road"], "any", {"box": "geom && x", "exact": "", "span": 1.0, "with": ""}, "N3", 5)
    assert "split_part(tags->>'ref', ';', 1)" in sql, "a numbered road is joined by its number, not its street names"


# A wind farm the agent found (find_places), as OpenStreetMap answers.
WIND = ("Lake Turkana Wind Power", 36.80, 2.50, "power/plant", "https://www.openstreetmap.org/way/21")


def test_the_live_teacher_hears_the_view_of_each_paragraph(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    national = live_scene("share", "concentration", ["ke-output"], "Nairobi makes a large share.", "overview")
    rounds = [
        lambda body: step_events([("add_data", KE_OUTPUT), ("show_scene", national)]),
        lambda body: step_events([("show_scene", live_scene("counties", "concentration", ["ke-output"], "Nairobi's county leads.",
                                                            "focus", ["ke-nairobi"], ["ke-nairobi"]))]),
        lambda body: step_events([("show_scene", live_scene("wind", "places", ["places"], "Lake Turkana's wind farm.",
                                                            "zoom", ["lake-turkana-wind-power"], ["lake-turkana-wind-power"]))]),
        lambda body: step_events(text="That is the picture."),
    ]

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            session = L.LiveSession(payload(), client, client)
            found(session, WIND)
            runner = asyncio.create_task(session.run())
            await collect(session, "waiting")
            runner.cancel()
            await collect(session, "done")
    asyncio.run(run())
    outputs = [json.loads(i["output"]) for i in seen[-1]["input"] if i.get("type") == "function_call_output"][1:]
    first, second, third = outputs
    assert first["views"] == ["the whole country (Kenya)"] and "hint" not in first
    # A county coloured by a figure is still an overview: two in a row and the teacher is sent to the real things.
    assert second["views"] == ["Nairobi and its surroundings"] and "overviews" in second["hint"]
    assert "Lake Turkana" in third["views"][0] and "hint" not in third, "a real site, close: no hint"


def test_an_early_question_is_sent_on_to_a_real_place_once(monkeypatch):
    """A turn that only showed overviews has its first ask_user turned back; one that went to a real site may ask."""
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    ask = ("ask_user", {"question": "Where next?", "options": ["Farming", "That's enough"]})

    def session_events(scene):
        seen = []
        rounds = [lambda body: step_events([("add_data", KE_OUTPUT), ("show_scene", scene)]), lambda body: step_events([ask]),
                  lambda body: step_events([ask])]

        async def run():
            async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
                session = L.LiveSession(payload(), client, client)
                found(session, WIND)
                runner = asyncio.create_task(session.run())
                events = await collect(session, "waiting")
                runner.cancel()
                await collect(session, "done")
                return events
        return asyncio.run(run()), seen

    events, seen = session_events(live_scene("share", "concentration", ["ke-output"], "Nairobi makes a large share.", "overview"))
    held = [json.loads(i["output"]) for i in seen[2]["input"] if i.get("type") == "function_call_output"][-1]
    assert held["error"] == L.ASK_HELD and len(seen) == 3 and [e["type"] for e in events].count("ask") == 1
    events, seen = session_events(live_scene("wind", "places", ["places"], "Lake Turkana's wind farm.", "zoom",
                                             ["lake-turkana-wind-power"], ["lake-turkana-wind-power"]))
    assert len(seen) == 2 and any(e["type"] == "ask" for e in events), "it went to a real site: the question stands"
