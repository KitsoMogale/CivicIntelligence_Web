"""Explainer lessons: real infrastructure as a network scene, one card per paragraph, "keep" shots, docked diagrams,
paragraph figures, close-ups only for physical sites, and safe map targets."""
import copy

import pytest

from backend.datasets import DatasetStore, data_pack, register_tool_result
from backend.patterns import LessonCompiler, SceneError, chapter_name
from backend.scene_checks import lesson_report
from backend.storyboard import ScenesStream
from backend.teacher import apply_command

SRC = {"title": "OpenStreetMap", "url": "https://www.openstreetmap.org/copyright", "date": None}
ASSET = {"kind": "reservoir", "source": SRC, "retrievedAt": "2026-12-13", "fields": [{"label": "Operator", "value": "Johannesburg Water"}], "missing": []}
URL = "https://www.johannesburgwater.co.za/"


def infra_result(shapes):
    line = {"type": "LineString", "coordinates": [[28.0, -26.2], [28.05, -26.18], [28.1, -26.15]]}
    shapes["infra-shape-1"] = {"geometry": line, "asset": ASSET}
    return {"provider": "osm", "network": "water", "sources": [SRC], "_store": {
        "sources": [SRC], "asOf": "OpenStreetMap snapshot 2026-12-13",
        "places": [{"id": "node/1", "label": "Brixton Reservoir", "detail": "reservoir.", "value": None, "asset": ASSET,
                    "longitude": 28.0, "latitude": -26.19, "precision": "exact", "category": "water", "sourceUrl": SRC["url"]}],
        "shapes": [{"id": "way/2", "label": "Main", "detail": "pipeline.", "value": None, "asset": ASSET, "ref": "infra-shape-1", "geometry": line}]}}


def card(anchor, kind="fact", title="Card", figure=""):
    return {"anchor": anchor, "kind": kind, "title": title, "text": "A researched fact.", "figure": figure}


def bit(id, pattern, beats, data=(), focus=(), panel=None, chapter="Supply"):
    return {"id": id, "chapter": chapter, "title": id.title(), "beats": beats, "pattern": pattern, "data": list(data),
            "focus": list(focus), "panel": panel, "sources": [URL], "check": "", "palette": "auto", "basemap": "auto", "years": []}


def para(text, cue="pause", targets=(), card=None, number=None):
    return {"text": text, "card": card, "number": number, "cue": cue, "targets": list(targets)}


def item(label, value=None, anchor="", detail=""):
    return {"label": label, "detail": detail, "value": value, "anchor": anchor}


FLOW = {"kind": "flow", "title": "Who does what", "unit": "", "items": [
    item("Rand Water", detail="Treats and sells bulk water"), item("Johannesburg Water", anchor="node-1", detail="Stores and distributes it"),
    item("Households", anchor="nowhere", detail="Pay rising block tariffs")]}
CHART = {"kind": "bar", "title": "Where the money goes", "unit": "R million", "items": [
    item("Bulk water", 9800, detail="2024/25"), item("Repairs", 1200.5, "node-1", "2024/25"), item("Not published")]}
EMPTY = {"layers": [], "components": [], "tour": {"steps": [], "current": -1}, "hidden": [], "categoryFilters": [],
         "selection": {"source": None, "element": None}, "focus": {"ids": [], "version": 0}, "mapView": None}
MAINS = ["water-assets", "water-network"]


def applied(compiler, commands):
    """The commands as the canvas accepts them (raises when they break its contract)."""
    doc = copy.deepcopy(EMPTY)
    for command in commands + compiler.finish("Lesson"):
        doc = apply_command(doc, command, None, [])
    return doc


def found(query, lon, lat, kind):
    return {"query": query, "results": [{"name": query, "longitude": lon, "latitude": lat, "kind": kind, "precision": "approximate",
                                         "source": {"title": "OpenStreetMap", "url": SRC["url"], "date": None}}]}


@pytest.fixture
def water():
    store, shapes = DatasetStore(), {}
    summaries = register_tool_result("get_local_infrastructure", {}, infra_result(shapes), store, "ZA")
    assert {"water-assets", "water-network"} <= {s["id"] if isinstance(s, dict) else s for s in summaries}
    return LessonCompiler(store, shapes, "ZA", {URL})


@pytest.fixture
def sites(water):
    """A dam and a metro found by name: both are approximate points, but only the dam is a site to see close up."""
    register_tool_result("find_places", {}, {"places": [found("Vaal Dam", 28.12, -26.88, "waterway/dam"),
                                                        found("City of Johannesburg", 28.04, -26.2, "boundary/administrative")]},
                         water.store, "ZA")
    return water


def layers_of(commands):
    return [c["layer"] for c in commands if c["type"] == "set_layer"]


def ops(section, beat):
    wanted = set(section["beats"][beat]["actions"])
    return [a for a in section["teachingActions"] if a["id"] in wanted]


def test_network_scene_traces_pipes_and_pins_one_card_per_paragraph(water):
    scene = bit("mains", "network", [
        para("Rand Water sells bulk treated water to Johannesburg Water, which stores it in reservoirs.", "overview",
             card=card("node-1", "organisation", "Johannesburg Water")),
        para("Large mains carry it from the bulk meters to the reservoirs on the ridges.", "trace",
             card=card("way-2", "stat", "Main", "1,600 Ml/day")),
        para("Nobody knows where this card goes.", card=card("nowhere")),
    ], data=["water-assets", "water-network"])
    commands, section = water.compile(scene)
    layers = layers_of(commands)
    places = next(l for l in layers if l["kind"] == "places")
    network = next(l for l in layers if l["kind"] == "shapes")
    assert places["places"][0]["asset"] == ASSET and network["shapes"][0]["asset"] == ASSET
    assert not [l for l in layers if l["kind"] == "notes"], "cards are paragraph annotations, not layers"
    notes = [[m for a in ops(section, i) if a["operation"] == "map.teach.annotate" for m in a["args"]["annotations"]
              if m["kind"] == "note"] for i in range(3)]
    assert [n["target"] for n in notes[0]] == ["node-1"] and notes[0][0]["category"] == "organisation"
    assert notes[1][0]["figure"] == "1,600 Ml/day" and notes[1][0]["title"] == "Main"
    assert notes[2] == [] and any("unknown 'nowhere'" in w for w in water.warnings)
    assert any(a["operation"] == "map.teach.trace" for a in ops(section, 1))
    # Each later paragraph starts by clearing the previous one's labels, spotlight and cards.
    assert ops(section, 1)[0]["operation"] == "map.teach.clearTemporary"
    assert ops(section, 2)[0]["operation"] == "map.teach.clearTemporary"
    assert section["detail"] == ""


def test_keep_holds_the_previous_shot_with_new_paragraphs(water):
    water.compile(bit("mains", "network", [para("The mains.", "overview")], data=["water-assets", "water-network"]))
    commands, section = water.compile(bit("tariffs", "keep", [
        para("Johannesburg Water bills households in rising blocks.", "focus", ["node-1"], card("node-1", "stat", "Tariff", "R30/kl"))]))
    first = water.sections[0]
    assert section["scene"]["layers"] == first["scene"]["layers"]
    assert section["scene"]["camera"]["targets"] == first["scene"]["camera"]["targets"]
    assert not layers_of(commands), "the same layers are not sent again"
    assert not any(a["operation"] == "map.navigate" for a in ops(section, 0) if a["args"].get("camera", {}).get("durationMs") == 1600)
    assert water.patterns[section["id"]] == "keep"
    report = lesson_report({"layers": list(water.layers.values())}, water.sections, water.patterns)
    assert not [i for i in report["issues"] if i.startswith("tariffs")], report["issues"]
    assert report["metrics"]["keptScenes"] == 1


def test_keep_needs_a_scene_before_it(water):
    with pytest.raises(SceneError, match="no scene comes before"):
        water.compile(bit("first", "keep", [para("Too early.")]))


def test_only_two_datasets_are_drawn_at_once(water):
    _, section = water.compile(bit("busy", "network", [para("Everything.", "overview")],
                                   data=["water-assets", "water-network", "water-assets-2"]))
    assert any("only two datasets" in w for w in water.warnings)


def test_targets_the_browser_cannot_find_are_dropped(water):
    _, section = water.compile(bit("chain", "value_chain", [para("From the dam to the port.", "travel", ["node-1", "mombasa-port"])],
                                   data=["water-assets"], focus=["node-1", "mombasa-port"]))
    every = [*section["scene"]["camera"]["targets"], *section["scene"]["highlights"]]
    for a in section["teachingActions"]:
        every += a["args"].get("camera", {}).get("targets", []) + a["args"].get("targets", []) + a["args"].get("stops", [])
    assert "mombasa-port" not in every
    assert "node-1" in section["scene"]["camera"]["targets"]
    assert any("mombasa-port" in w for w in water.warnings)
    # A journey with one stop left is dropped, and so is its reference from the paragraph.
    assert not any(a["operation"] == "map.teach.travel" for a in section["teachingActions"])
    ids = {a["id"] for a in section["teachingActions"]}
    assert all(i in ids for b in section["beats"] for i in b["actions"])


def test_outline_gives_the_planned_number_of_parts():
    stream = ScenesStream()
    assert stream.feed('{"title":"T","summary":"S","outline":[{"chapter":"A","bits":["a","b"]},') == []
    assert stream.planned() is None
    found = stream.feed('{"chapter":"B","bits":["c"]}],"scenes":[{"id":"a","beats":[]}')
    assert found == [{"id": "a", "beats": []}] and stream.planned() == 3


def test_crowded_scenes_are_flagged(water):
    _, section = water.compile(bit("crowd", "network", [para("Labels everywhere.", "overview")], data=["water-assets", "water-network"]))
    section["teachingActions"].append({"id": "extra", "operation": "map.teach.annotate", "trigger": "onEnter", "targetId": None,
                                       "args": {"annotations": [{"kind": "label", "target": "node-1", "to": "", "text": "x",
                                                                 "color": "auto"}] * 6}})
    section["beats"][0]["actions"].append("extra")
    report = lesson_report({"layers": list(water.layers.values())}, water.sections, water.patterns)
    assert any("too much on the map at once" in i for i in report["issues"])
    assert report["metrics"]["busyScenes"] == 1


def test_unknown_ids_shaped_like_regions_are_not_camera_targets():
    from backend.patterns import known_area
    from backend.reference import ALIAS
    assert not known_area("mombasa-port")
    some = next(iter(ALIAS))
    assert known_area(some) and known_area(ALIAS[some])


def components_of(commands):
    return [c["component"] for c in commands if c["type"] == "upsert_component"]


def test_a_bit_can_dock_a_flow_of_responsibility(water):
    commands, section = water.compile(bit("who", "network", [para("Three bodies share the work.", "overview")], data=MAINS, panel=FLOW))
    panel = components_of(commands)[0]
    assert section["scene"]["panelId"] == panel["id"] == "who-panel"
    assert panel["kind"] == "flow" and [n["label"] for n in panel["nodes"]] == ["Rand Water", "Johannesburg Water", "Households"]
    assert [(e["source"], e["target"]) for e in panel["edges"]] == [("n1", "n2"), ("n2", "n3")]
    # Only anchors the map can find become map links.
    assert [n["mapRef"] for n in panel["nodes"]] == ["", "node-1", ""]
    assert panel["sources"][0]["url"] == URL and panel["nodes"][0]["detail"] == "Treats and sells bulk water"
    doc = applied(water, commands)
    assert any(c["id"] == "who-panel" for c in doc["components"])
    assert lesson_report(doc, water.sections, water.patterns)["metrics"]["diagramScenes"] == 1


def test_a_bit_can_dock_a_chart_of_researched_figures(water):
    commands, section = water.compile(bit("money", "network", [para("The budget.", "overview")], data=MAINS, panel=CHART))
    panel = components_of(commands)[0]
    assert panel["kind"] == "chart" and panel["chartType"] == "bar" and section["scene"]["panelId"] == "money-panel"
    points = panel["series"][0]["points"]
    assert [p["value"] for p in points] == [9800, 1200.5] and panel["series"][0]["unit"] == "R million"
    assert [p["mapRef"] for p in points] == [None, "node-1"]
    assert panel["text"] == "2024/25", "a detail every figure shares is said once"
    assert any(c["id"] == "money-panel" for c in applied(water, commands)["components"])


def test_keep_bits_hold_the_diagram_unless_they_bring_their_own(water):
    water.compile(bit("who", "network", [para("Who does what.", "overview")], data=MAINS, panel=FLOW))
    commands, held = water.compile(bit("more", "keep", [para("Still about the same bodies.")]))
    assert held["scene"]["panelId"] == "who-panel" and not components_of(commands), "the same diagram stays, not a copy"
    _, own = water.compile(bit("costs", "keep", [para("What it costs.")], panel=CHART))
    assert own["scene"]["panelId"] == "costs-panel"
    # A diagram that cannot be drawn (one usable figure) is skipped with a reason; the shot's diagram stays.
    pie = {"kind": "pie", "title": "Shares", "unit": "%", "items": [item("Lost", -4), item("Billed", 60)]}
    _, thin = water.compile(bit("thin", "keep", [para("Shares.")], panel=pie))
    assert thin["scene"]["panelId"] == "costs-panel"
    assert any("needs at least two figures" in w for w in water.warnings)


def test_each_paragraph_can_show_its_own_figure(water):
    _, section = water.compile(bit("money", "network", [
        para("The operating budget.", "number", ["node-1"], number={"value": 18.3, "unit": "R billion", "label": "Operating budget, 2024/25"}),
        para("The water that is lost.", "number", number={"value": 46.7, "unit": "%", "label": "Non-revenue water, 2023"}),
    ], data=MAINS))
    heads = [[a for a in ops(section, i) if a["operation"] == "map.teach.headline"] for i in range(2)]
    assert heads[0][0]["args"]["value"] == 18.3 and heads[0][0]["args"]["label"] == "Operating budget, 2024/25"
    assert heads[0][0]["targetId"] == "node-1"
    assert heads[1][0]["args"]["value"] == 46.7 and heads[1][0]["args"]["unit"] == "%"
    assert lesson_report({"layers": list(water.layers.values())}, water.sections, water.patterns)["metrics"]["figures"] == 2


def test_close_ups_are_for_physical_sites_not_cities_or_bodies(sites):
    def zoom(section):
        return next(a["args"]["camera"] for a in ops(section, 0) if a["operation"] == "map.navigate" and a["args"]["camera"]["durationMs"] == 2200)
    _, dam = sites.compile(bit("dam", "zoom_in", [para("The dam wall.", "zoom", ["vaal-dam"])], data=["places"], focus=["vaal-dam"]))
    _, metro = sites.compile(bit("metro", "zoom_in", [para("The metro.", "zoom", ["city-of-johannesburg"])], data=["places"],
                                 focus=["city-of-johannesburg"]))
    assert zoom(dam)["scale"] == "local" and zoom(dam)["pitch"] == 45
    assert zoom(metro)["scale"] == "region" and zoom(metro)["pitch"] == 0 and zoom(metro)["basemap"] != "satellite"


def test_places_without_regional_data_are_framed_not_the_whole_country(sites):
    _, section = sites.compile(bit("sources", "places", [para("Where the water comes from.", "overview")], data=["places"]))
    camera = section["scene"]["camera"]
    assert camera["scale"] == "region" and set(camera["targets"]) == {"vaal-dam", "city-of-johannesburg"}


def test_city_bubbles_are_numbered_only_when_a_paragraph_ranks_them():
    store = DatasetStore()
    data_pack("KE", store)
    compiler = LessonCompiler(store, {}, "KE", set())
    plain, _ = compiler.compile(bit("cities", "places", [para("Where people live.", "overview")], data=["ke-cities"]))
    ranked, _ = compiler.compile(bit("largest", "places", [para("The largest cities.", "top")], data=["ke-cities"]))
    assert [l["ranked"] for l in layers_of(plain)] == [False]
    assert [l["ranked"] for l in layers_of(ranked)] == [True]


@pytest.mark.parametrize("raw, name", [("1. Where it comes from", "Where it comes from"), ("Chapter 2: Money", "Money"),
                                       ("3) Plans", "Plans"), ("Part 1 \u2014 Sources", "Sources"), ("1990s drought", "1990s drought"),
                                       ("2.5 million people", "2.5 million people"), ("Chapter 4", "Chapter 4")])
def test_chapter_names_lose_the_numbers_the_contents_list_adds(raw, name):
    assert chapter_name(raw) == name


def test_sections_carry_the_clean_chapter_name(water):
    _, section = water.compile(bit("mains", "network", [para("The mains.", "overview")], data=MAINS, chapter="2. Treat, pump and store"))
    assert section["chapter"] == "Treat, pump and store"


def notes_in(section, beat):
    return [m for a in ops(section, beat) if a["operation"] == "map.teach.annotate" for m in a["args"]["annotations"] if m["kind"] == "note"]


def test_a_bit_with_only_a_diagram_holds_the_previous_shot(water):
    water.compile(bit("mains", "network", [para("The mains.", "overview"), para("More on the mains.")], data=MAINS))
    _, section = water.compile(bit("who", "places", [para("Who does what."), para("And who pays.")], panel=FLOW))
    assert water.patterns[section["id"]] == "keep" and section["scene"]["panelId"] == "who-panel"
    assert section["scene"]["layers"] == water.sections[0]["scene"]["layers"]
    assert any("no map data" in w for w in water.warnings)
    # Without a diagram or a figure, a bit with nothing to draw still goes back to the AI.
    with pytest.raises(SceneError, match="nothing to draw"):
        water.compile(bit("empty", "places", [para("Words only."), para("More words.")]))


def test_a_stat_card_repeating_the_paragraphs_figure_is_left_out(water):
    _, section = water.compile(bit("loss", "network", [
        para("Losses.", "number", ["node-1"], card("node-1", "stat", "Non-revenue water", "44.8%"),
             number={"value": 44.8, "unit": "%", "label": "Non-revenue water, 2024/25"}),
        para("Debt.", "number", ["node-1"], card("node-1", "stat", "Debt owed", "R2.3 billion"),
             number={"value": 18.3, "unit": "R billion", "label": "Operating budget, 2024/25"}),
    ], data=MAINS))
    assert notes_in(section, 0) == [], "the headline already shows 44.8%"
    assert notes_in(section, 1)[0]["figure"] == "R2.3 billion"


def test_infrastructure_assets_are_named_only_when_a_paragraph_points_at_them(water):
    commands, _ = water.compile(bit("mains", "network", [para("The mains.", "overview")], data=MAINS))
    assert next(l for l in layers_of(commands) if l["kind"] == "places")["labels"] == "none"


def test_cited_urls_match_research_despite_small_differences(water):
    scene = bit("mains", "network", [para("The mains.", "overview")], data=MAINS)
    scene["sources"] = ["http://johannesburgwater.co.za?utm_source=openai", "https://example.org/never-researched"]
    _, section = water.compile(scene)
    assert URL in [s["url"] for s in section["sourceRefs"]]
    assert "https://example.org/never-researched" not in [s["url"] for s in section["sourceRefs"]]
    assert any("sources not found in research" in w and "example.org" in w for w in water.warnings)


def test_too_many_keeps_and_too_little_motion_are_flagged(water):
    def issues():
        return lesson_report({"layers": list(water.layers.values())}, water.sections, water.patterns)["issues"]
    water.compile(bit("mains", "network", [para("The mains.", "trace")], data=MAINS))
    for n in range(3):
        water.compile(bit(f"more-{n}", "keep", [para("Still the mains.")]))
    assert any("more-2: the third keep in a row" in i for i in issues())
    for n in range(2):
        water.compile(bit(f"view-{n}", "places", [para("Another look.", "overview")], data=["water-assets"]))
        water.compile(bit(f"still-{n}", "keep", [para("Same shot.")]))
    assert any("5 of 8 bits keep the previous shot" in i for i in issues())
    for n in range(4):
        water.compile(bit(f"late-{n}", "places", [para("A later look.", "overview")], data=["water-assets"], chapter="Money"))
    motion = next(i for i in issues() if "animate their data" in i)
    assert motion.startswith("only 1 of 12 scenes animate their data; turn 2 more"), motion
    assert motion.endswith("in chapters where nothing moves yet (Money)"), "the chapter with a traced network moves already"


def mains(shapes, lengths):
    """An infrastructure result with water mains of these lengths (degrees) and one reservoir."""
    result = infra_result(shapes)
    rows = []
    for n, length in enumerate(lengths, start=10):
        line = {"type": "LineString", "coordinates": [[28.0, -26.2], [28.0 + length / 2, -26.2], [28.0 + length, -26.2]]}
        shapes[f"infra-shape-{n}"] = {"geometry": line, "asset": ASSET}
        rows.append({"id": f"way/{n}", "label": f"Main {n}", "detail": "pipeline.", "value": None, "asset": ASSET,
                     "ref": f"infra-shape-{n}", "geometry": line})
    result["_store"]["shapes"] = rows
    return result


def moves(section, beat):
    return [a for a in ops(section, beat) if a["operation"] in ("map.teach.trace", "map.teach.travel", "map.teach.play")]


def test_a_network_draws_its_longest_mains_when_no_paragraph_asks():
    store, shapes = DatasetStore(), {}
    register_tool_result("get_local_infrastructure", {}, mains(shapes, [0.01, 0.05, 0.02, 0.08, 0.03, 0.06]), store, "ZA")
    compiler = LessonCompiler(store, shapes, "ZA", {URL})
    _, section = compiler.compile(bit("mains", "network", [
        para("Johannesburg Water stores bulk water in reservoirs.", "overview"),
        para("Brixton is one of them.", "focus", ["node-1"]), para("Pumps lift it to the ridges.")], data=MAINS))
    assert [a["args"]["targets"] for a in moves(section, 0)] == [["way-13", "way-15", "way-11", "way-14"]], "the four longest"
    assert moves(section, 1) == moves(section, 2) == []



def test_a_network_focused_on_a_place_traces_the_mains_near_it_not_the_longest_far_away():
    store, shapes = DatasetStore(), {}
    result = mains(shapes, [0.01, 0.05])
    far = {"type": "LineString", "coordinates": [[28.6, -25.6], [28.9, -25.6]]}  # the longest, but 0.6 degrees from the reservoir
    shapes["infra-shape-99"] = {"geometry": far, "asset": ASSET}
    result["_store"]["shapes"].append({"id": "way/99", "label": "Far main", "detail": "pipeline.", "value": None, "asset": ASSET,
                                       "ref": "infra-shape-99", "geometry": far})
    register_tool_result("get_local_infrastructure", {}, result, store, "ZA")
    compiler = LessonCompiler(store, shapes, "ZA", {URL})
    _, section = compiler.compile(bit("brixton", "network", [para("Brixton Reservoir stores the ridge's water.", "overview")],
                                      data=MAINS, focus=["node-1"]))
    assert [a["args"]["targets"] for a in moves(section, 0)] == [["way-11", "way-10"]], "the camera frames the reservoir"
    _, named = compiler.compile(bit("far", "network", [para("A main far to the north.", "overview")], data=MAINS, focus=["way-99"]))
    assert [a["args"]["targets"] for a in moves(named, 0)] == [["way-99"]], "lines in focus are traced as named"


def test_pieces_of_network_too_small_to_see_at_the_scale_shown_are_not_traced():
    store, shapes = DatasetStore(), {}
    result = mains(shapes, [0.002, 0.003])  # mapped networks are often a scatter of short pieces
    far = {**result["_store"]["places"][0], "id": "node/2", "label": "Zuurbekom Reservoir", "longitude": 27.7, "latitude": -26.4}
    result["_store"]["places"].append(far)
    register_tool_result("get_local_infrastructure", {}, result, store, "ZA")
    compiler = LessonCompiler(store, shapes, "ZA", {URL})
    _, section = compiler.compile(bit("city", "network", [para("Reservoirs across the city.", "overview")], data=MAINS,
                                      focus=["node-1", "node-2"]))
    assert moves(section, 0) == [], "a 300 m pipe traced over a 35 km view would not be seen"
    report = lesson_report({"layers": list(compiler.layers.values())}, compiler.sections, compiler.patterns)
    assert report["metrics"]["animatedScenes"] == 0

def test_a_value_chain_or_route_of_places_travels_its_stops_when_no_paragraph_asks(sites):
    _, named = sites.compile(bit("chain", "value_chain", [para("Water leaves the Vaal Dam.", "overview"), para("It reaches the city.")],
                                 data=["places"], focus=["vaal-dam", "city-of-johannesburg"]))
    assert [(a["operation"], a["args"]["stops"]) for a in moves(named, 0)] == [("map.teach.travel", ["vaal-dam", "city-of-johannesburg"])]
    assert moves(named, 1) == []
    # No stops named: the scene's few places, in the order they were found.
    _, unnamed = sites.compile(bit("chain-2", "value_chain", [para("From the dam to the city.", "overview")], data=["places"]))
    assert [a["args"]["stops"] for a in moves(unnamed, 0)] == [["vaal-dam", "city-of-johannesburg"]]
    _, road = sites.compile(bit("road", "route", [para("The water's way to the city.", "overview")], data=["places"],
                                focus=["vaal-dam", "city-of-johannesburg"]))
    assert [a["operation"] for a in moves(road, 0)] == ["map.teach.travel"], "a route without a line travels its places"



def test_a_guessed_dataset_id_draws_the_datasets_holding_what_the_bit_points_at(water):
    # Models sometimes make up an ID from the features' own IDs ("dwa2011-2-614") instead of copying the dataset's.
    commands, _ = water.compile(bit("storage", "network", [
        para("Brixton stores the ridge's water.", "focus", ["node-1"]),
        para("A main feeds it.", "pause", card=card("way-2", "stat", "Main", "1,600 Ml/day"))], data=["dwa2011-assets", "dwa2011-network"]))
    assert {l["kind"] for l in layers_of(commands)} == {"places", "shapes"}
    assert any("unknown datasets dwa2011-assets, dwa2011-network; drew water-assets, water-network" in w for w in water.warnings)
    # An area is in every regional dataset, so it says nothing about which one was meant: nothing is guessed.
    with pytest.raises(SceneError, match="nothing to draw"):
        water.compile(bit("guess", "distribution", [para("Output by province.", "overview")], data=["za-gdp-guess"],
                          focus=["za-gauteng"]))

def test_bits_that_already_move_or_keep_the_shot_get_no_extra_motion(water):
    _, cued = water.compile(bit("mains", "network", [para("The system.", "overview"), para("The mains.", "trace")], data=MAINS))
    assert moves(cued, 0) == [] and [a["operation"] for a in moves(cued, 1)] == ["map.teach.trace"]
    _, kept = water.compile(bit("still", "keep", [para("Still the mains."), para("And what they cost.")]))
    assert moves(kept, 0) == moves(kept, 1) == []


def test_infrastructure_datasets_suggest_the_network_view_and_name_real_assets_first():
    store, shapes = DatasetStore(), {}
    result = infra_result(shapes)
    unnamed = {**result["_store"]["places"][0], "id": "node/9", "label": "Reservoir"}
    result["_store"]["places"] = [unnamed, *result["_store"]["places"]]
    assets, network = register_tool_result("get_local_infrastructure", {}, result, store, "ZA")
    assert assets["suits"][0] == "network" and network["suits"][0] == "network"
    assert assets["examples"][0][1] == "Brixton Reservoir", "a named asset is listed before an unnamed one"
