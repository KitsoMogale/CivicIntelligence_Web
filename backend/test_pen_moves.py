"""The teacher's pen and per-paragraph moves: drawings anchored on found places, shots, marks, traces along drawn lines,
measured answers (within, nearest), side-by-side comparisons, budgets, keep bits, and the look of each kind of feature."""
import copy

import pytest

from backend.datasets import DatasetStore, register_tool_result
from backend.patterns import LessonCompiler, kind_look, km_between, km_to_lines
from backend.scene_checks import lesson_report
from backend.teacher import apply_command
from backend.test_network_scenes import EMPTY, SRC, URL, found, infra_result

KNOWN = {URL, SRC["url"]}


def move(do, targets=(), to="", text="", km=None):
    return {"do": do, "targets": list(targets), "to": to, "text": text, "km": km}


def drawing(id, kind, through, km=None, label="", style="solid", color="auto"):
    return {"id": id, "kind": kind, "through": list(through), "km": km, "label": label, "style": style, "color": color}


def para(text, cue="pause", targets=(), moves=(), card=None):
    return {"text": text, "card": card, "number": None, "cue": cue, "targets": list(targets), "moves": list(moves)}


def bit(id, pattern, beats, data=(), focus=(), drawings=()):
    return {"id": id, "chapter": "Supply", "title": id.title(), "beats": beats, "pattern": pattern, "data": list(data),
            "focus": list(focus), "drawings": list(drawings), "panel": None, "sources": [URL], "check": "",
            "palette": "auto", "basemap": "auto", "years": []}


def accepted(compiler, commands):
    """The commands as the server accepts an AI's lesson (strict: researched sources, places and areas only)."""
    doc, removed = copy.deepcopy(EMPTY), []
    for command in commands + compiler.finish("Lesson"):
        doc = apply_command(doc, command, KNOWN, removed)
    assert removed == []
    return doc


def ops(section, beat):
    wanted = set(section["beats"][beat]["actions"])
    return [a for a in section["teachingActions"] if a["id"] in wanted]


def marks(section, beat):
    return [m for a in ops(section, beat) if a["operation"] == "map.teach.annotate" for m in a["args"]["annotations"]]


@pytest.fixture
def supply():
    """A city's water mains, and three places found by name: the dam, the treatment works and the city."""
    store, shapes = DatasetStore(), {}
    register_tool_result("get_local_infrastructure", {}, infra_result(shapes), store, "ZA")
    register_tool_result("find_places", {}, {"places": [
        found("Vaal Dam", 28.12, -26.88, "waterway/dam"),
        found("City of Johannesburg", 28.04, -26.2, "boundary/administrative"),
        found("Zuikerbosch Water Treatment Works", 28.0, -26.6, "man_made/water_works")]}, store, "ZA")
    return LessonCompiler(store, shapes, "ZA", KNOWN)


TEXT = "Water is pumped from the dam to the works and on to the city's reservoirs. " * 4
ARROW = drawing("to-joburg", "arrow", ["vaal-dam", "zuikerbosch-water-treatment-works", "city-of-johannesburg"],
                label="Treated water pumped north", color="blue")
ZONE = drawing("zone", "area", ["vaal-dam", "city-of-johannesburg", "zuikerbosch-water-treatment-works"], label="Supply area",
               style="dashed", color="green")


def test_drawings_are_illustrative_layers_anchored_on_found_places(supply):
    scene = bit("supply", "places", [para(TEXT), para(TEXT), para(TEXT)], data=["places"], drawings=[
        drawing("corridor", "band", ["to-joburg"], km=5, label="Pipeline corridor", color="teal"),
        ARROW,
        drawing("reach", "rings", ["vaal-dam"], km=60, label="From the dam"),
        drawing("lost", "line", ["nowhere", "vaal-dam"]), ZONE])
    commands, section = supply.compile(scene)
    doc = accepted(supply, commands)
    pen = {l["id"].rsplit("-", 1)[0]: l for l in doc["layers"] if l.get("drawn")}
    arrow = pen["pen-to-joburg"]
    link = arrow["links"][0]
    # An arrow through its stops, in order, marked as drawn (never a mapped route), in the chosen colour.
    assert (arrow["kind"], link["from"], link["via"], link["to"]) == (
        "links", "vaal-dam", ["zuikerbosch-water-treatment-works"], "city-of-johannesburg")
    assert link["directed"] and not link["physical"] and arrow["animated"] and arrow["color"] == "blue"
    assert "not a mapped route" in link["detail"] and arrow["options"]["labels"]["alongLine"]
    # Rings label their distances, the outer one with what it measures; a band follows the drawn line.
    assert [z["label"] for z in pen["pen-reach"]["zones"]] == ["20 km", "40 km", "From the dam · 60 km"]
    assert pen["pen-corridor"]["zones"][0]["anchor"] == link["id"]
    assert pen["pen-corridor"]["zones"][0]["label"] == "Pipeline corridor · 5 km either side"
    # A drawing through something the map cannot find is left out and reported; a bit draws at most four.
    assert "pen-lost" not in pen and any("'lost'" in w for w in supply.warnings)
    assert "pen-zone" not in pen and any("at most four drawings" in w for w in supply.warnings)
    assert set(section["scene"]["layers"]) >= {arrow["id"], pen["pen-reach"]["id"], pen["pen-corridor"]["id"]}
    # Drawings explain the data; they are not more of it.
    report = lesson_report(doc, [section], supply.patterns)
    assert report["metrics"]["scenes"] == 1 and not any("too much" in i for i in report["issues"])


def test_each_paragraph_moves_the_map(supply):
    scene = bit("moves", "places", [
        para(TEXT, "overview", moves=[move("close", ["vaal-dam"]), move("region", ["za-gauteng"], text="Highveld")]),
        para(TEXT, moves=[move("trace", ["to-joburg"]), move("measure", ["vaal-dam"], "city-of-johannesburg", "Lift to the city"),
                          move("within", ["vaal-dam"], km=50)]),
        para(TEXT, "focus", ["city-of-johannesburg"], moves=[
            move("wide", ["city-of-johannesburg"]), move("nearest", ["city-of-johannesburg"]),
            move("travel", ["vaal-dam", "zuikerbosch-water-treatment-works", "city-of-johannesburg"], text="A litre of water")])],
        data=["places"], drawings=[ARROW, ZONE])
    commands, section = supply.compile(scene)
    doc = accepted(supply, commands)
    arrow = next(l for l in doc["layers"] if l["kind"] == "links")
    area = next(l for l in doc["layers"] if l.get("polygons"))
    assert area["polygons"][0]["anchors"] == ["vaal-dam", "city-of-johannesburg", "zuikerbosch-water-treatment-works"]
    assert area["id"] in section["scene"]["layers"] and area["color"] == "green"
    # 1: a close, tilted satellite shot of the dam (a physical site) and the region's name across Gauteng.
    shot = next(a for a in ops(section, 0) if a["operation"] == "map.navigate")["args"]["camera"]
    assert (shot["targets"], shot["scale"], shot["pitch"], shot["basemap"]) == (["vaal-dam"], "local", 45, "satellite")
    assert [(m["kind"], m["target"], m["text"]) for m in marks(section, 0)] == [("region", "za-gauteng", "Highveld")]
    # 2: the arrow appears and draws itself; a measured line; what lies within 50 km lights up and is counted.
    assert arrow["id"] not in section["scene"]["layers"]
    second = ops(section, 1)
    reveals = [a["args"]["layerIds"] for a in second if a["operation"] == "map.teach.reveal"]
    assert reveals[0] == [arrow["id"]]
    assert next(a for a in second if a["operation"] == "map.teach.trace")["args"]["targets"] == [arrow["links"][0]["id"]]
    assert [(m["kind"], m["target"], m["to"]) for m in marks(section, 1)] == [("measure", "vaal-dam", "city-of-johannesburg")]
    within = next(l for l in doc["layers"] if l["id"] in reveals[1])
    assert within["zones"][0]["label"] == "1 place within 50 km" and within["drawn"]
    assert next(a for a in second if a["operation"] == "map.teach.highlight")["args"]["targets"] == ["zuikerbosch-water-treatment-works"]
    # 3: its own wide shot replaces the cue's camera move; the nearest works, measured; a journey through the stops.
    third = ops(section, 2)
    cameras = [a["args"]["camera"] for a in third if a["operation"] == "map.navigate"]
    assert [c["scale"] for c in cameras] == ["wide"]
    assert [(m["target"], m["to"]) for m in marks(section, 2)] == [("city-of-johannesburg", "zuikerbosch-water-treatment-works")]
    travel = next(a for a in third if a["operation"] == "map.teach.travel")["args"]
    assert travel["stops"] == ["vaal-dam", "zuikerbosch-water-treatment-works", "city-of-johannesburg"]
    assert travel["label"] == "A litre of water"


def test_moves_point_at_found_places_outside_the_bit_and_drop_what_the_map_cannot_find(supply):
    scene = bit("mains", "network", [
        para(TEXT, moves=[move("pulse", ["vaal-dam"]), move("arrow", ["vaal-dam"], "nowhere"), move("label", ["missing"])]),
        para(TEXT), para(TEXT)], data=["water-assets", "water-network"])
    commands, section = supply.compile(scene)
    doc = accepted(supply, commands)
    # The dam was found by research but is not in the bit's datasets: it joins the map on its own small layer.
    pins = [l for l in doc["layers"] if l["kind"] == "places" and [p["id"] for p in l["places"]] == ["vaal-dam"]]
    assert pins and pins[0]["id"] in section["scene"]["layers"]
    assert [(m["kind"], m["target"]) for m in marks(section, 0)] == [("pulse", "vaal-dam")]
    assert any("nowhere" in w for w in supply.warnings) and any("missing" in w for w in supply.warnings)


def test_a_few_named_things_do_not_crowd_the_map():
    """Two datasets and the pipe a paragraph names show one idea; three datasets are too many at once."""
    def layer(id, kind, n):
        return {"id": id, "kind": kind, kind: [{"id": f"{id}-{i}"} for i in range(n)]}

    def part(id, layers):
        return {"id": id, "chapter": "Supply", "teachingActions": [], "beats": [{"text": "Water.", "actions": []}],
                "scene": {"layers": layers, "camera": {"targets": [id]}, "highlights": [], "year": "", "primary": "map"}}
    doc = {"layers": [layer("assets", "places", 33), layer("mains", "shapes", 87), layer("pipe", "shapes", 1),
                      layer("towns", "places", 12)]}
    report = lesson_report(doc, [part("named", ["assets", "mains", "pipe"]), part("crowded", ["assets", "mains", "towns"])])
    assert [(s["dataLayers"], s["crowd"]) for s in report["scenes"]] == [(3, 2), (3, 3)]
    assert [i.split(":")[0] for i in report["issues"] if "too much" in i] == ["crowded"]
    assert report["metrics"]["busyScenes"] == 1


def test_the_checks_count_bits_that_draw_or_measure():
    """About a third of the bits, and every chapter, should draw or measure. A held drawing and a cue's own marks are not
    new drawing, and the teacher's arrow moves the pen, not the data."""
    arrow = {"id": "pen-arrow", "kind": "links", "drawn": True, "animated": True,
             "links": [{"id": "pen-arrow-1", "from": "p1", "via": ["p2"], "to": "p3"}]}
    # The same arrow drawn again later under another label.
    again = {**arrow, "id": "pen-again", "links": [{"id": "pen-again-1", "from": "p1", "via": ["p2"], "to": "p3"}]}
    rows = {"id": "rows", "kind": "places", "places": [{"id": f"p{i}"} for i in range(9)]}

    def part(id, chapter, layers=(), marks=(), trace=(), target="p1"):
        actions = []
        if marks:
            actions.append({"id": f"{id}-m", "operation": "map.teach.annotate",
                            "args": {"annotations": [{"kind": k, "target": target} for k in marks]}})
        if trace:
            actions.append({"id": f"{id}-t", "operation": "map.teach.trace", "args": {"targets": list(trace)}})
        return {"id": id, "chapter": chapter, "teachingActions": actions,
                "beats": [{"text": "Water.", "actions": [a["id"] for a in actions]}],
                "scene": {"layers": ["rows", *layers], "camera": {"targets": [id]}, "highlights": [], "year": "", "primary": "map"}}
    parts = [part("drawn", "Source", ["pen-arrow"], trace=["pen-arrow-1"]), part("held", "Source", ["pen-arrow"]),
             part("measured", "Source", marks=["measure"]),
             *[part(f"plain-{n}", "Money", marks=["label", "pulse", "circle"]) for n in range(9)]]
    report = lesson_report({"layers": [arrow, again, rows]}, parts, {"held": "keep"})
    assert [s["id"] for s in report["scenes"] if s["drawn"]] == ["drawn", "measured"]
    assert (report["metrics"]["drawnScenes"], report["metrics"]["drawings"], report["metrics"]["animatedScenes"]) == (2, 1, 0)
    # Problems of the whole lesson come first, motion before the pen; the pen names the chapters with nothing drawn.
    assert report["issues"][0].startswith("no scene animates its data")
    assert report["issues"][1] == ("only 2 of 12 bits draw or measure on the map; add drawings or marks to 2 more, "
                                   "in chapters with none yet (Money)")
    # Enough bits draw, but one chapter has none. A region's name counts once for each area (naming it again is a
    # caption), and an arrow drawn again under another label is not new either.
    parts[3:7] = [part("named", "Source", marks=["region"]), part("named-other", "Source", marks=["region"], target="p2"),
                  part("named-again", "Source", marks=["region"]), part("redrawn", "Money", ["pen-again"])]
    report = lesson_report({"layers": [arrow, again, rows]}, parts, {"held": "keep"})
    assert [s["id"] for s in report["scenes"] if s["drawn"]] == ["drawn", "measured", "named", "named-other"]
    assert ("chapters with nothing drawn or measured on the map (Money); add a drawing or mark to one bit in each"
            in report["issues"])


def test_an_empty_reach_is_left_out_and_labels_say_what_a_drawing_shows(supply):
    scene = bit("reach", "places", [para(TEXT, moves=[move("within", ["vaal-dam"], km=1)]), para(TEXT), para(TEXT)],
                data=["places"], drawings=[drawing("supply", "arrow", ["vaal-dam", "city-of-johannesburg"],
                                                   label="Bulk supply; schematic, not a pipeline route")])
    commands, section = supply.compile(scene)
    doc = accepted(supply, commands)
    # "0 places within 1 km" would say nothing: the zone is left out and reported.
    assert not any(l["id"].startswith("pen-within") for l in doc["layers"])
    assert any("found none of the bit's places within 1 km" in w for w in supply.warnings)
    # The legend already says the arrow is drawn, so its label keeps only what it shows.
    arrow = next(l for l in doc["layers"] if l.get("drawn"))
    assert (arrow["title"], arrow["links"][0]["label"]) == ("Bulk supply", "Bulk supply")


def test_labels_name_what_they_point_at_and_a_region_is_named_once(supply):
    mains = ["water-assets", "water-network"]
    first = bit("mains", "network", [
        para(TEXT, "label", ["way-2"], moves=[move("region", ["za-gauteng"], text="Highveld")]),
        para(TEXT, "label", ["way-2", "node-1"], moves=[move("label", ["way-2"], text="Trunk main")]),
        para(TEXT, moves=[move("region", ["za-gauteng"], text="Supply area")])], data=mains)
    commands, section = supply.compile(first)
    accepted(supply, commands)
    # A cue labels a found line by its name, never its ID; the paragraph's own label for it replaces the cue's.
    assert [(m["kind"], m["target"], m["text"]) for m in marks(section, 0)] == [
        ("label", "way-2", "Main"), ("region", "za-gauteng", "Highveld")]
    assert [(m["target"], m["text"]) for m in marks(section, 1)] == [("node-1", "Brixton Reservoir"), ("way-2", "Trunk main")]
    # A region is named once in a lesson: named again, it would only caption the area.
    assert marks(section, 2) == []
    later = bit("later", "network", [para(TEXT, moves=[move("region", ["za-gauteng"], text="Gauteng")]), para(TEXT), para(TEXT)],
                data=mains)
    _, second = supply.compile(later)
    assert marks(second, 0) == []
    assert sum("Gauteng was already named as a region" in w for w in supply.warnings) == 2
    # A bit the critic puts first may name it: no bit before it has.
    _, replacement = supply.compile(later, "")
    assert [(m["kind"], m["text"]) for m in marks(replacement, 0)] == [("region", "Gauteng")]


def test_a_cue_does_not_repeat_what_the_paragraphs_own_moves_do(supply):
    stops = ["vaal-dam", "zuikerbosch-water-treatment-works", "city-of-johannesburg"]
    scene = bit("once", "places", [
        para(TEXT, "travel", stops, moves=[move("travel", stops, text="Water")]),
        para(TEXT, "focus", ["vaal-dam"], moves=[move("spotlight", ["vaal-dam"])]), para(TEXT)], data=["places"])
    commands, section = supply.compile(scene)
    accepted(supply, commands)
    # One token travels the stops (two at once would race each other), labelled by the paragraph's own move.
    assert [a["args"]["label"] for a in ops(section, 0) if a["operation"] == "map.teach.travel"] == ["Water"]
    # The cue's spotlight and highlight are not sent again.
    second = [a["operation"] for a in ops(section, 1)]
    assert (second.count("map.teach.spotlight"), second.count("map.teach.highlight")) == (1, 1)


def test_the_ai_is_asked_to_draw_and_the_critic_to_add_what_is_missing():
    from backend.storyboard import CRITIC, INSTRUCTIONS
    # The critic's rule uses the check's own words ("... bits draw or measure on the map"), so it knows the issue.
    assert "too few bits draw or measure on the map" in CRITIC
    assert "Draw or measure on the map in at least a third of the bits and in every chapter" in INSTRUCTIONS


def test_side_by_side_splits_a_compare_bit_and_keep_bits_hold_their_drawings(supply):
    store = supply.store
    store.add({"id": "za-water-loss", "kind": "regions", "country": "ZA", "title": "Water lost by province", "unit": "%",
               "period": "2023", "values": {"za-gauteng": 40.2, "za-western-cape": 20.1, "za-limpopo": 45.8},
               "frames": {"2018": {"za-gauteng": 35.0, "za-western-cape": 18.0, "za-limpopo": 41.0},
                          "2023": {"za-gauteng": 40.2, "za-western-cape": 20.1, "za-limpopo": 45.8}},
               "sources": [{"title": "Source", "url": URL, "date": None}]})
    commands, section = supply.compile(bit("losses", "compare", [para(TEXT, "compare", moves=[move("side_by_side")]),
                                                                 para(TEXT), para(TEXT)], data=["za-water-loss"]))
    assert section["scene"]["comparison"]["layout"] == "split"
    accepted(supply, commands)
    # A keep bit holds the shot and its drawing (the same layer, not a copy) and can draw more on it.
    first, _ = supply.compile(bit("route", "places", [para(TEXT), para(TEXT), para(TEXT)], data=["places"], drawings=[ARROW]))
    held, kept = supply.compile(bit("more", "keep", [para(TEXT), para(TEXT), para(TEXT)], drawings=[
        drawing("reach", "circle", ["vaal-dam"], km=30, label="Within a day's walk")]))
    arrow = next(c["layer"]["id"] for c in first if c["type"] == "set_layer" and c["layer"]["kind"] == "links")
    assert arrow in kept["scene"]["layers"] and not any(c["layer"]["id"] == arrow for c in held if c["type"] == "set_layer")
    circle = next(c["layer"] for c in held if c["type"] == "set_layer" and c["layer"]["kind"] == "zones")
    assert circle["zones"][0]["label"] == "Within a day's walk · 30 km" and circle["id"] in kept["scene"]["layers"]


def test_moves_stay_within_the_browsers_limits(supply):
    busy = [move("circle", ["vaal-dam"]), move("spotlight", ["vaal-dam", "city-of-johannesburg"]),
            move("within", ["vaal-dam"], km=80)]
    scene = bit("busy", "places", [para(TEXT, "focus", ["vaal-dam"], moves=busy, card={
        "anchor": "vaal-dam", "kind": "fact", "title": "Vaal Dam", "text": "Built in 1938.", "figure": ""})] * 4,
        data=["places"], drawings=[ARROW])
    commands, section = supply.compile(scene)
    accepted(supply, commands)
    assert len(section["teachingActions"]) <= 40
    assert all(len(b["actions"]) <= 12 for b in section["beats"])
    assert {i for b in section["beats"] for i in b["actions"]} == {a["id"] for a in section["teachingActions"]}


def test_found_shapes_take_the_look_of_their_kind():
    assert kind_look(["waterway/river Vaal River"]) == "blue"
    assert kind_look(["railway/rail Gautrain"]) == "grey"
    assert kind_look(["man_made/pipeline Lesotho Highlands water transfer tunnel"]) == "blue"
    assert kind_look(["man_made/pipeline Sasol gas pipeline"]) == "orange"
    assert kind_look(["highway/route N1"]) == "amber"
    assert kind_look(["waterway/river Vaal River", "railway/rail Gautrain"]) == "auto"
    assert kind_look(["boundary/administrative City of Tshwane"]) == "auto"


def test_distances_on_the_ground():
    assert km_between((28.12, -26.88), (28.04, -26.2)) == pytest.approx(76, abs=2)
    # The shortest way to a line is across to it, not to its nearest corner.
    assert km_to_lines((28.05, -26.0), [[(28.0, -26.1), (28.1, -26.1)]]) == pytest.approx(11.06, abs=0.2)
    assert km_to_lines((28.0, -26.1), [[(28.0, -26.1)]]) == 0
