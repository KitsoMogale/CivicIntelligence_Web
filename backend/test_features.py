"""find_features: real features from OpenStreetMap by kind (reservoirs, rivers, dams, power lines, railways...), each
with its status, drawn in the look of its kind; one dataset that the compiler draws as icons and shapes."""
import asyncio

import pytest

from backend import features as F
from backend.datasets import DatasetStore, register_tool_result
from backend.patterns import LessonCompiler
from backend.scene_checks import lesson_report
from backend.test_network_scenes import applied, bit, layers_of, para

URL = "https://www.randwater.co.za/"
RETRIEVED = "2026-12-16T08:00:00+00:00"


def point(osm_id, tags, lon, lat, area_km2=None, osm_type="N"):
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon, lat]},
            "properties": {"osm_type": osm_type, "osm_id": osm_id, "tags": tags, "area_m2": area_km2 and area_km2 * 1e6}}


def area(osm_id, tags, lon, lat, side, km2, dam=None, osm_type="R"):
    ring = [[lon, lat], [lon + side, lat], [lon + side, lat + side], [lon, lat + side], [lon, lat]]
    return {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [ring]},
            "properties": {"osm_type": osm_type, "osm_id": osm_id, "tags": tags, "area_m2": km2 * 1e6, "dam": dam,
                           "x": lon + side / 2, "y": lat + side / 2}}


def line(kind, name, coords, status="existing", tags=None, klass="", km=50.0):
    return {"type": "Feature", "geometry": {"type": "LineString", "coordinates": coords},
            "properties": {"kind": kind, "status": status, "name": name, "ways": 3, "length_m": km * 1000, "tags": tags or {},
                           "osm_type": "W", "osm_id": 7, "class": klass}}


# The Vaal: its water body (named after the dam wall), a small reservoir, dam walls, rivers and a planned tunnel.
AREAS = [area(253822, {"natural": "water", "water": "reservoir"}, 27.9, -27.0, 0.3, 262.4, dam="Vaal Dam"),
         area(8, {"natural": "water", "water": "reservoir", "name": "Grootdraai Dam"}, 29.2, -26.95, 0.1, 30.0),
         area(9, {"natural": "water", "water": "reservoir", "name": "Tiny Dam"}, 28.3, -26.3, 0.002, 0.04, osm_type="W")]
POINTS = [point(2, {"waterway": "dam", "name": "Vaal Dam", "wikidata": "Q1"}, 28.12, -26.88),
          point(3, {"proposed:waterway": "dam", "name": "New Dam"}, 28.2, -26.5),
          point(4, {"waterway": "dam", "name": "Grootdraai Dam wall"}, 29.3, -26.92),
          point(5, {"waterway": "dam", "name": "Sterkfontein Dam"}, 29.0, -28.4)]
LINES = [line("river", "Vaal River", [[27.5, -27.0], [28.0, -26.9], [28.5, -26.8]], tags={"waterway": "river", "wikidata": "Q3"}, km=180),
         line("river", "Wilge River", [[28.9, -27.5], [28.6, -27.1]], km=90),
         line("river", "Klip River", [[27.9, -26.4], [28.0, -26.7]], km=60),
         line("water-tunnel", "Polihali Transfer Tunnel", [[28.9, -29.1], [28.5, -29.3]], status="planned",
              tags={"proposed:waterway": "pressurised"}, km=38)]
VAAL = {"kinds": ["reservoir", "river", "dam", "water-tunnel"], "near": "johannesburg", "km": 90, "bounds": [], "country": "",
        "name": "", "status": "any", "limit": 30}


@pytest.fixture
def store():
    store = DatasetStore()
    store.add({"id": "places", "kind": "places", "title": "Places", "unit": "", "period": "", "sources": [], "items": [
        {"id": "johannesburg", "label": "Johannesburg", "longitude": 28.0473, "latitude": -26.2041, "value": None, "category": "city",
         "detail": "", "sourceUrl": "https://www.openstreetmap.org/relation/594508", "precision": "approximate"}]})
    return store


@pytest.fixture
def postpass(monkeypatch):
    """Canned Postpass answers by query (lines, outlines, points); records the queries sent."""
    answers = {"lines": LINES, "areas": AREAS, "points": POINTS}
    sent = []

    async def fake(client, sql):
        which = "lines" if "FROM postpass_line" in sql else "areas" if "ST_SimplifyPreserveTopology(top.geom" in sql else "points"
        sent.append(which)
        rows = answers[which]
        if isinstance(rows, Exception):
            raise rows
        return rows
    monkeypatch.setattr(F, "_postpass", fake)
    return answers, sent


def find(args, store=None, shapes=None):
    return asyncio.run(F.find_features(args, None, store, shapes, "ZA"))


@pytest.mark.parametrize("tags, status", [
    ({"railway": "rail"}, "existing"),
    ({"disused:railway": "rail"}, "disused"),
    ({"railway": "abandoned"}, "disused"),
    ({"power": "plant", "operational_status": "decommissioned"}, "disused"),
    ({"railway": "construction", "construction": "rail"}, "construction"),
    ({"construction:power": "line"}, "construction"),
    ({"landuse": "construction", "construction": "dam"}, "construction"),
    ({"power": "line", "construction": "minor"}, "existing"),
    ({"proposed:railway": "rail"}, "planned"),
    ({"railway": "proposed", "proposed": "rail"}, "planned"),
])
def test_status_is_read_from_lifecycle_tags(tags, status):
    assert F.status_of(tags) == status


def test_kinds_are_matched_most_specific_first():
    tunnel = {"waterway": "canal", "tunnel": "yes"}
    assert F.kind_of(tunnel, ["canal", "water-tunnel"]) == "water-tunnel"
    assert F.kind_of(tunnel, ["canal"]) == "canal"
    assert F.kind_of({"man_made": "pipeline", "substance": "water"}, ["oil-gas-pipeline", "water-pipeline"]) == "water-pipeline"
    assert F.kind_of({"man_made": "pipeline", "substance": "gas"}, ["oil-gas-pipeline", "water-pipeline"]) == "oil-gas-pipeline"
    assert F.kind_of({"railway": "rail", "service": "siding"}, ["railway"]) is None, "sidings and yards are not railways"
    assert F.kind_of({"construction:waterway": "dam"}, ["dam"]) == "dam"
    assert F.kind_of({"construction:waterway": "dam"}, ["dam"], "existing") is None


def test_queries_use_indexed_tag_tests_and_rank_each_kind(store):
    near, _ = F.resolve_area({"near": "johannesburg", "km": 30}, store, {}, None)
    assert "->>" not in F.kind_sql("dam", "any"), "only indexed containment and key tests choose rows"
    points = F.points_sql(["dam", "substation"], "any", near, "", 40)
    assert "tags @> '{\"waterway\": \"dam\"}'::jsonb" in points and "PARTITION BY kind" in points and "rn <= 40" in points
    assert "ST_DWithin" in points and "within 30 km of Johannesburg" == near["label"]
    outlines = F.areas_sql(["reservoir"], "any", near, "", 25)
    assert "LEFT JOIN LATERAL" in outlines and "waterway" in outlines and "rn <= 25" in outlines
    assert "LATERAL" not in F.areas_sql(["mine"], "any", near, "", 25)
    lines = F.lines_sql(["river"], "any", near, "", 20)
    assert "ST_ClusterDBSCAN" in lines and "ST_LineMerge" in lines and "rn <= 20" in lines
    planned = F.kind_sql("railway", "planned")
    assert "proposed:railway" in planned and '{"railway": "rail"}' not in planned


def test_a_name_filter_stays_inside_its_string():
    clause = F._name_sql("Vaal'; DROP TABLE x; --")
    assert ";" not in clause and clause.count("'") % 2 == 0 and "Vaal''" in clause
    assert F._name_sql("';") == "" or "''" in F._name_sql("';")


def test_where_to_search_is_bounded(store):
    assert "not a place or line research has found" in F.resolve_area({"near": "atlantis"}, store, {}, None)[1]
    assert "at most 5 degrees" in F.resolve_area({"bounds": [20, -30, 30, -20]}, store, {}, None)[1]
    box, _ = F.resolve_area({"bounds": [27.7, -26.5, 28.4, -25.9]}, store, {}, None)
    assert box["key"] == "box-28e-26s" and box["exact"] == ""
    country, _ = F.resolve_area({"country": "KE"}, store, {}, None)
    assert country["key"] == "ke" and "country_outline" in country["with"] and country["label"] == "in Kenya"
    near, _ = F.resolve_area({"near": "johannesburg", "km": 900}, store, {}, None)
    assert near["label"] == "within 150 km of Johannesburg", "the distance is capped"


def test_reservoirs_take_their_dams_name_and_small_ones_become_icons():
    items, shapes, total = F.build(POINTS, AREAS, [], ["reservoir", "dam"], "any", "", 20, RETRIEVED, span=1.6)
    assert total == 7
    water = next(s for s in shapes if s["id"] == "vaal-dam-reservoir")
    assert water["label"] == "Vaal Dam reservoir" and water["kind"] == "area" and water["feature"] == "Reservoir"
    assert any(f["label"] == "Named after" and f["value"].startswith("Vaal Dam") for f in water["asset"]["fields"])
    assert water["asset"]["source"]["url"] == "https://www.openstreetmap.org/relation/253822"
    wall = next(i for i in items if i["id"] == "vaal-dam")
    assert wall["category"] == "dam" and wall["precision"] == "exact" and wall["feature"] == "Dam"
    tiny = next(i for i in items if i["label"] == "Tiny Dam")
    assert tiny["category"] == "water", "an outline too small to see at this scale is an icon at its centre"
    planned = next(i for i in items if i["status"] == "planned")
    assert planned["label"] == "New Dam (planned)"
    assert {"label": "Status", "value": "Planned (as mapped)"} in planned["asset"]["fields"]


def test_lines_are_drawn_in_the_look_of_their_kind_and_status():
    rows = [line("power-line", "", [[28.0, -26.0], [28.4, -26.2]], tags={"power": "line", "voltage": "400000", "operator": "Eskom"},
                 klass="400 kV"),
            line("railway", "Uganda Railway", [[36.8, -1.3], [39.6, -4.0]], tags={"railway": "rail", "wikidata": "Q2"}),
            *LINES[3:]]
    _, shapes, _ = F.build([], [], rows, ["power-line", "water-tunnel", "railway"], "any", "", 20, RETRIEVED, 2.0)
    by_id = {s["id"]: s for s in shapes}
    assert by_id["power-lines-400-kv"]["look"] == {"kind": "Power line (400 kV)", "status": "existing", "color": "yellow",
                                                     "width": 3.2, "dash": "solid", "ticks": False}
    tunnel = by_id["polihali-transfer-tunnel"]
    assert tunnel["label"] == "Polihali Transfer Tunnel (planned)" and tunnel["look"]["status"] == "planned"
    assert tunnel["look"]["dash"] == "dotted", "a tunnel is dotted; the map dashes it again for planned"
    assert by_id["uganda-railway"]["look"]["ticks"] is True and by_id["uganda-railway"]["kind"] == "line"


def test_every_kind_asked_for_gets_its_turn_within_the_limit():
    rivers = [line("river", f"River {n}", [[28 + n / 10, -26.0], [28.1 + n / 10, -26.3]], km=100 - n) for n in range(10)]
    items, shapes, total = F.build(POINTS[:2], [], rivers, ["river", "dam"], "any", "", 4, RETRIEVED, 1.0)
    assert total == 12 and len(items) == 2 and len(shapes) == 2
    assert [s["label"] for s in shapes] == ["River 0", "River 1"], "the longest first"
    assert [i["label"] for i in items] == ["Vaal Dam", "New Dam (planned)"], "the best known first"


def test_two_records_of_one_thing_are_drawn_once():
    works = [point(10, {"man_made": "water_works", "name": "Zuikerbosch"}, 28.1, -26.6, area_km2=0.5, osm_type="W"),
             point(11, {"man_made": "water_works", "name": "Zuikerbosch"}, 28.1, -26.6)]
    items, _, total = F.build(works, [], [], ["treatment-works"], "any", "", 10, RETRIEVED, 1.0)
    assert total == 1 and items[0]["sourceUrl"].endswith("/way/10"), "the larger record (its outline) stays"
    assert items[0]["category"] == "treatment"


def test_find_features_returns_one_dataset_with_shapes_in_the_store(store, postpass):
    shapes = {}
    result = find(VAAL, store, shapes)
    stored = result["_store"]
    assert stored["id"] == "osm-reservoir-river-dam-water-johannesburg"
    assert result["found"] == 11 and result["shown"] == 11 and result["leftOut"] == 0
    assert result["byKind"] == {"Reservoir": 3, "River": 3, "Dam": 4, "Water tunnel": 1}
    assert all(s["ref"] in shapes and "geometry" not in s for s in stored["shapes"])
    assert shapes[stored["shapes"][0]["ref"]]["geometry"]["type"] in ("Polygon", "LineString")
    assert stored["title"] == "Reservoirs, rivers, dams and water tunnels within 90 km of Johannesburg"
    assert stored["pointsTitle"] == "Reservoirs and dams within 90 km of Johannesburg"
    assert result["sources"][0]["url"] == F.OSM_COPYRIGHT and result["_citable"]
    again = find(VAAL, store, {})
    assert [s["ref"] for s in again["_store"]["shapes"]] == [s["ref"] for s in stored["shapes"]], "the same search, the same refs"
    cut = find({**VAAL, "limit": 5}, store, {})
    assert cut["leftOut"] == 6 and "left out" in cut["note"]


def test_nothing_found_means_nothing_drawn(store, postpass):
    answers, _ = postpass
    answers.update(lines=[], areas=[], points=[])
    result = find(VAAL, store, {})
    assert "_store" not in result and result["shown"] == 0 and "Nothing found means nothing drawn" in result["note"]


def test_a_search_that_does_not_answer_is_reported(store, postpass):
    answers, _ = postpass
    answers["lines"] = TimeoutError("busy")
    partial = find(VAAL, store, {})
    assert "lines" in partial["warning"] and partial["shown"] == 7
    answers.update(areas=TimeoutError("busy"), points=TimeoutError("busy"))
    assert "did not answer" in find(VAAL, store, {})["error"]
    assert "Choose 1-4 kinds" in find({**VAAL, "kinds": ["unicorns"]}, store, {})["error"]


def test_found_features_are_one_dataset_drawn_as_icons_and_shapes(store, postpass):
    shapes = {}
    result = find(VAAL, store, shapes)
    summary = register_tool_result("find_features", VAAL, result, store, "ZA")[0]
    assert summary["kind"] == "features" and summary["count"] == 11
    assert ["vaal-dam-reservoir", "Vaal Dam reservoir", "Reservoir", "area"] in summary["features"]
    assert ["new-dam", "New Dam (planned)", "Dam", "point"] in summary["features"]
    assert {"places", "route", "network"} <= set(summary["suits"])
    compiler = LessonCompiler(store, shapes, "ZA", {URL})
    scene = bit("vaal", "places", [
        para("The Vaal Dam holds Gauteng's water behind a wall finished in 1938.", "focus", ["vaal-dam-reservoir"]),
        para("The Vaal River carries what it releases downstream.", "trace", ["vaal-river"])],
        data=[summary["id"]], focus=["vaal-dam-reservoir"])
    commands, section = compiler.compile(scene)
    layers = layers_of(commands)
    icons = next(l for l in layers if l["kind"] == "places")
    drawn = next(l for l in layers if l["kind"] == "shapes")
    assert icons["display"] == "icons" and icons["labels"] == "auto" and icons["id"].endswith("-icons")
    assert icons["title"] == "Reservoirs and dams within 90 km of Johannesburg"
    assert {s["id"] for s in drawn["shapes"]} == {s["id"] for s in store.get(summary["id"])["shapes"]}, \
        "every found feature is drawn, the focus is where the camera goes"
    assert all(s["look"] for s in drawn["shapes"]) and "color" not in drawn
    assert next(p for p in icons["places"] if p["id"] == "new-dam")["status"] == "planned"
    assert set(section["scene"]["layers"]) >= {icons["id"], drawn["id"]}, "found features are on the map from the start"
    doc = applied(compiler, commands)  # the canvas contract accepts looks and statuses
    report = lesson_report(doc, compiler.sections, compiler.patterns)
    assert report["scenes"][0]["crowd"] == 1, "one dataset, even drawn as two layers"


def test_a_bit_can_point_at_a_found_feature_from_another_dataset(store, postpass):
    shapes = {}
    summary = register_tool_result("find_features", VAAL, find(VAAL, store, shapes), store, "ZA")[0]
    compiler = LessonCompiler(store, shapes, "ZA", {URL})
    commands, _ = compiler.compile(bit("city", "places", [para("Johannesburg sits on a ridge, far from any big river.", "focus",
                                                                ["johannesburg", "vaal-dam"])], data=["places"]))
    pulled = [l for l in layers_of(commands) if any(p["id"] == "vaal-dam" for p in l.get("places") or [])]
    assert pulled and pulled[0]["labels"] == "auto"
    assert compiler.datasets_holding({"focus": ["vaal-river"]})[0]["id"] == summary["id"]


def test_a_wider_search_of_the_same_place_keeps_its_own_shapes(store, postpass):
    shapes = {}
    near = find(VAAL, store, shapes)["_store"]
    wide = find({**VAAL, "km": 150}, store, shapes)["_store"]
    assert near["id"] == wide["id"], "the same kinds and place make the same dataset ID (the store numbers the second)"
    assert not {s["ref"] for s in near["shapes"]} & {s["ref"] for s in wide["shapes"]}


def test_features_pulled_into_another_bit_never_replace_the_full_layer(store, postpass):
    shapes = {}
    summary = register_tool_result("find_features", VAAL, find(VAAL, store, shapes), store, "ZA")[0]
    compiler = LessonCompiler(store, shapes, "ZA", {URL})
    first, _ = compiler.compile(bit("water", "places", [para("The Vaal system.", "overview")], data=[summary["id"]]))
    whole = next(l for l in layers_of(first) if l["kind"] == "shapes")
    assert whole["id"] == summary["id"] + "-shapes"
    later, _ = compiler.compile(bit("city", "places", [para("Johannesburg is far from the river.", "focus", ["vaal-river"])],
                                    data=["places"]))
    pulled = next(l for l in layers_of(later) if l["kind"] == "shapes")
    assert [s["id"] for s in pulled["shapes"]] == ["vaal-river"] and pulled["id"] != whole["id"]
    assert len(compiler.layers[whole["id"]]["shapes"]) == len(whole["shapes"])


def test_a_status_joins_a_name_that_already_has_brackets():
    assert F._with_status("SGR Naivasha-Kisumu (Phase 2B)", "planned") == "SGR Naivasha-Kisumu (Phase 2B, planned)"
    assert F._with_status("Polihali Dam", "construction") == "Polihali Dam (under construction)"
    assert F._with_status("Power lines (400 kV)", "existing") == "Power lines (400 kV)"
