"""What the learner will see: measures and checks for a compiled scene tour.

Used after every lesson (logged, and returned with the answer), by the critic
round for in-depth lessons, and by the lesson benchmark. The measures describe
the map, not the text: how many scenes show data, how much moves, how varied
the views are, and how quickly the first scene appeared.
"""

DATA_KINDS = {"areas", "places", "links", "shapes", "zones", "grid", "features"}
MOTION = {"map.navigate", "map.teach.trace", "map.teach.travel", "map.teach.play", "map.teach.reveal"}
EFFECTS = {"map.teach.headline", "map.teach.trace", "map.teach.travel", "map.teach.play"}
# The data itself moves: a time-lapse, a traced line, a journey, or animated flow arcs.
ANIMATIONS = {"map.teach.trace", "map.teach.travel", "map.teach.play"}
# A places or shapes layer this small holds the few things a paragraph names (a dam, a pipe, a town), such as those a
# bit pulls in for its drawings and moves: map data, but not another dataset competing for attention.
NAMED = 3
# Marks no cue makes: a part with one has the teacher pointing out, naming or measuring something on the map.
PEN_MARKS = {"region", "arrow", "measure", "size", "cross", "underline", "bracket", "pointer"}


def _view(camera):
    center = camera.get("center")
    return (tuple(camera.get("targets") or []), camera.get("scale"), camera.get("zoom"),
            tuple(round(c, 1) for c in center) if center else None, camera.get("pitch") or 0)


def _data_layers(document, ids):
    layers = {l["id"]: l for l in document.get("layers", [])}
    found = []
    for lid in ids:
        layer = layers.get(lid)
        if not layer or layer["kind"] not in DATA_KINDS:
            continue
        if layer.get("drawn"):
            found.append((lid, "pen"))  # the teacher's own drawing explains the data; it is not more of it
        elif layer["kind"] == "areas" and layer.get("style") in ("highlight", "outline"):
            found.append((lid, "geography"))
        elif layer["kind"] in ("places", "shapes") and 0 < len(layer.get("places") or layer.get("shapes") or []) <= NAMED:
            found.append((lid, "named"))
        else:
            found.append((lid, "data"))
    # A found-features dataset (find_features) is drawn as two layers, its icons ("<dataset>-icons") and its lines and
    # outlines ("<dataset>-shapes"): one dataset on the map, so its second layer does not add to the crowd.
    icons = {lid[:-len("-icons")] for lid, k in found if k == "data" and lid.startswith("osm-") and lid.endswith("-icons")}
    return [(lid, "named" if k == "data" and lid.endswith("-shapes") and lid[:-len("-shapes")] in icons else k)
            for lid, k in found]


def _drawing(layer):
    """What a drawing draws, whatever its label: the places a line runs through, or the places and distances a zone covers."""
    if layer["kind"] == "links":
        return ("links", *((k.get("from"), *(k.get("via") or []), k.get("to")) for k in layer.get("links") or []))
    return ("zones", tuple(sorted((str(z.get("anchor")), z.get("radiusKm") or 0) for z in layer.get("zones") or [])),
            tuple(tuple(p.get("anchors") or []) for p in layer.get("polygons") or []))


def lesson_report(document, sections, patterns=None):
    """Measures and issues for a list of scene-tour sections (as compiled or published).

    patterns: section id -> pattern; "keep" scenes hold the previous shot on purpose."""
    patterns = patterns or {}
    issues, scenes = [], []
    previous, previous_data, previous_year = None, set(), None
    # The data moves: animated flows, or a trace, journey or time-lapse. The teacher's own arrows and their traces move
    # the pen, not the data; they count as drawing instead.
    flowing = {l["id"] for l in document.get("layers", []) if l["kind"] == "links" and l.get("animated") and not l.get("drawn")}
    pen_lines = {k["id"] for l in document.get("layers", []) if l.get("drawn") for k in l.get("links") or []}
    by_id = {l["id"]: l for l in document.get("layers", [])}
    drawn_before, named_before = set(), set()
    for section in sections:
        scene = section.get("scene", {})
        teaching = section.get("teachingActions", [])
        revealed = [lid for a in teaching if a.get("operation") == "map.teach.reveal" for lid in a.get("args", {}).get("layerIds", [])]
        layers = _data_layers(document, [*scene.get("layers", []), *revealed])
        actions = [a.get("operation") for a in teaching]
        moving = [a for a in teaching if a.get("operation") in ANIMATIONS
                  and not (a.get("operation") == "map.teach.trace" and set(a.get("args", {}).get("targets") or ["?"]) <= pen_lines)]
        marked = [m for a in teaching if a.get("operation") == "map.teach.annotate"
                  for m in a.get("args", {}).get("annotations") or []]
        # Drawing or measuring here: something new drawn, or a pen mark (a region's name, a measured line, an arrow, a
        # pointer, true size, a cross, an underline or bracket). A drawing counts once, by what it draws (a keep part's
        # held drawing, or the same arrow drawn again, is not new), and so does a region's name for each area: naming the
        # same area again is a caption.
        drawings = {_drawing(by_id[lid]) for lid, k in layers if k == "pen"}
        named = {m.get("target") for m in marked if m.get("kind") == "region"}
        drawn = bool(drawings - drawn_before) or bool(named - named_before) or any(
            m.get("kind") in PEN_MARKS - {"region"} for m in marked)
        drawn_before |= drawings
        named_before |= named
        beats = section.get("beats", [])
        view = (tuple(sorted(scene.get("layers", []))), tuple(scene.get("camera", {}).get("targets", [])),
                scene.get("camera", {}).get("zoom"), tuple(scene.get("highlights", [])), scene.get("year"))
        data_ids = {lid for lid, k in layers if k in ("data", "named")}
        kept = patterns.get(section.get("id")) == "keep"
        marks = max((sum(len(a.get("args", {}).get("annotations") or []) for a in section.get("teachingActions", [])
                         if a.get("id") in set(b.get("actions") or []) and a.get("operation") == "map.teach.annotate")
                     for b in beats), default=0)
        entry = {
            "id": section.get("id"), "dataLayers": sum(1 for _, k in layers if k in ("data", "named")),
            "crowd": sum(1 for _, k in layers if k == "data"),
            "animated": bool(moving) or any(lid in flowing for lid, _ in layers), "drawn": drawn,
            "mapLayers": len(layers), "beats": len(beats),
            "motion": sum(1 for a in actions if a in MOTION), "effects": sorted({a for a in actions if a in EFFECTS}),
            "words": max((len(b.get("text", "").split()) for b in beats), default=len(section.get("explanation", "").split())),
            "panel": scene.get("panelId"), "primary": scene.get("primary", "map"), "kept": kept,
            "totalWords": sum(len(b.get("text", "").split()) for b in beats), "marks": marks,
            "figures": sum(1 for a in actions if a == "map.teach.headline"),
            "diagram": next((c.get("kind") for c in document.get("components", [])
                             if c.get("id") == scene.get("panelId") and str(c.get("id", "")).endswith("-panel")), None),
        }
        scenes.append(entry)
        if not layers:
            issues.append(f"{section.get('id')}: the map shows nothing for this scene")
        elif entry["primary"] != "map":
            issues.append(f"{section.get('id')}: a panel, not the map, is the main view")
        if not entry["motion"] and not kept:
            issues.append(f"{section.get('id')}: nothing moves or appears on the map")
        if kept:
            pass
        elif previous == view:
            issues.append(f"{section.get('id')}: the same view as the scene before")
        elif data_ids and data_ids == previous_data and not scene.get("comparison") and scene.get("year") == previous_year:
            issues.append(f"{section.get('id')}: shows the same data as the scene before; use another dataset or pattern, or keep")
        if entry["crowd"] > 2 or marks > 5:
            issues.append(f"{section.get('id')}: too much on the map at once ({entry['crowd']} data layers, "
                          f"{marks} labels or cards in one paragraph); show one idea at a time")
        if entry["words"] > 130:
            issues.append(f"{section.get('id')}: a paragraph has {entry['words']} words; split it")
        previous, previous_data, previous_year = view, data_ids, scene.get("year")
    cameras = {(tuple(s.get("scene", {}).get("camera", {}).get("targets", [])), s.get("scene", {}).get("camera", {}).get("zoom"))
               for s in sections}
    views = {_view(a.get("args", {}).get("camera") or {}) for s in sections for a in s.get("teachingActions", [])
             if a.get("operation") == "map.navigate"} | {_view(s.get("scene", {}).get("camera", {})) for s in sections}
    animated = sum(1 for s in scenes if s["animated"])
    # A long lesson needs the data itself to move about one bit in five, spread over its chapters.
    wanted = max(3, round(len(scenes) / 5))
    still = list(dict.fromkeys(str(section.get("chapter") or "") for section in sections))
    for section, s in zip(sections, scenes):
        if s["animated"] and str(section.get("chapter") or "") in still:
            still.remove(str(section.get("chapter") or ""))
    whole = []  # problems of the whole lesson, listed first: motion, then the pen
    if len(scenes) >= 4 and not animated:
        whole.append("no scene animates its data (a time-lapse, flows, a traced route or a journey); turn one scene into "
                     "change, flows, route or value_chain if a dataset allows it")
    elif len(scenes) >= 12 and animated < wanted:
        where = [c for c in still if c][:4]
        whole.append(f"only {animated} of {len(scenes)} scenes animate their data; turn {wanted - animated} more into change, "
                     "flows, route, network or value_chain" + (f", in chapters where nothing moves yet ({'; '.join(where)})"
                                                                 if where else ""))
    # The teacher's pen: drawing or measuring on the map in about a third of the bits, and in every chapter.
    drawn = sum(1 for s in scenes if s["drawn"])
    pen_wanted = max(3, round(len(scenes) / 3))
    bare = list(dict.fromkeys(str(section.get("chapter") or "") for section in sections))
    for section, s in zip(sections, scenes):
        if s["drawn"] and str(section.get("chapter") or "") in bare:
            bare.remove(str(section.get("chapter") or ""))
    bare = [c for c in bare if c]
    where = f", in chapters with none yet ({'; '.join(bare[:4])})" if bare else ""
    if len(scenes) >= 4 and not drawn:
        whole.append("no bit draws or measures on the map; add drawings or marks where the paragraphs describe them (an arrow, "
                     "a line, an area, a region's name, a measured distance, within or nearest)" + where)
    elif len(scenes) >= 12 and drawn < pen_wanted:
        whole.append(f"only {drawn} of {len(scenes)} bits draw or measure on the map; add drawings or marks to "
                     f"{max(pen_wanted - drawn, len(bare[:4]))} more" + where)
    elif len(scenes) >= 12 and bare:
        whole.append(f"chapters with nothing drawn or measured on the map ({'; '.join(bare[:4])}); add a drawing or mark "
                     "to one bit in each")
    issues[:0] = whole
    # Keep bits hold one shot; too many in a row and the map stops illustrating the explanation.
    run = 0
    for s in scenes:
        run = run + 1 if s["kept"] else 0
        if run == 3:
            issues.append(f"{s['id']}: the third keep in a row; give this bit its own shot of what it explains")
    if len(scenes) >= 6 and sum(1 for s in scenes if s["kept"]) > len(scenes) * 0.4:
        issues.append(f"{sum(1 for s in scenes if s['kept'])} of {len(scenes)} bits keep the previous shot; "
                      "replace some with their own views")
    total = len(scenes) or 1
    metrics = {
        "scenes": len(scenes),
        "scenesWithMapData": sum(1 for s in scenes if s["dataLayers"]),
        "mapDataShare": round(sum(1 for s in scenes if s["dataLayers"]) / total, 2),
        "emptyMapScenes": sum(1 for s in scenes if not s["mapLayers"]),
        "scenesWithMotion": sum(1 for s in scenes if s["motion"]),
        "effects": sorted({e for s in scenes for e in s["effects"]}),
        "distinctCameras": len(cameras),
        "animatedScenes": animated,
        "views": len(views),
        "beats": sum(s["beats"] for s in scenes),
        "dataLayers": len({l["id"] for l in document.get("layers", []) if l["kind"] in DATA_KINDS
                           and not (l["kind"] == "areas" and l.get("style") in ("highlight", "outline"))}),
        "panelPrimaryScenes": sum(1 for s in scenes if s["primary"] != "map"),
        "keptScenes": sum(1 for s in scenes if s["kept"]),
        "words": sum(s["totalWords"] for s in scenes),
        "busyScenes": sum(1 for s in scenes if s["crowd"] > 2 or s["marks"] > 5),
        "drawnScenes": drawn,
        "drawings": len({_drawing(l) for l in document.get("layers", []) if l.get("drawn")}),  # by what they draw
        "figures": sum(s["figures"] for s in scenes),
        "diagramScenes": sum(1 for s in scenes if s["diagram"]),
    }
    return {"metrics": metrics, "issues": issues[:30], "scenes": scenes}
