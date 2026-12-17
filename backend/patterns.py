"""Scene patterns: turn a storyboard scene into a rich, moving map scene.

The AI decides what the learner should see (a pattern, the datasets, the
places to focus on, and narration sentences with cues). This module decides
how to show it: layers and their styles, the camera and its moves, linked
companion panels, and one beat of map actions per sentence. Numbers on the map
come from datasets, never from the AI's text.

Output per scene: set_layer / upsert_component commands for new objects, a
scene-tour section (scene, teachingActions, beats) and the matching legacy
tour step. The lesson is valid after every scene, so it can stream.
"""
import copy
import hashlib
import json
import math
import re

from backend.datasets import area_name, short
from backend.reference import ALIAS, COUNTRY_CODES, canonical_ref, country_reference
AREA_IDS = set(ALIAS.values())
# The browser accepts a target that is drawn, an ISO code, or an ID shaped like an area ID (tour-runtime.ts).
MAP_TARGET = re.compile(r"^(?:[A-Z]{2}|[a-z]{2}-[a-z0-9-]{1,76})$")
NOTE_KINDS = ("fact", "stat", "organisation", "person", "quote")

PATTERNS = ["establishing", "distribution", "concentration", "change", "flows", "route", "value_chain",
            "zoom_in", "compare", "number", "contrast", "places", "network", "keep"]
CUES = ["overview", "focus", "top", "bottom", "number", "change", "flows", "trace", "travel", "compare",
        "zoom", "label", "pause"]
PALETTES = ["auto", "heat", "blues", "greens", "oranges", "purples", "reds", "red-blue", "red-green", "brown-teal"]
BASEMAPS = ["auto", "detailed", "terrain", "satellite", "plain"]
# The teacher's pen: what a bit can draw (illustrative, never claimed as a mapped route or boundary).
DRAWINGS = ["line", "arrow", "area", "circle", "rings", "band"]
PEN_COLORS = ["auto", "blue", "red", "green", "orange", "purple", "yellow", "teal", "grey"]
LINE_STYLES = ["solid", "dashed", "dotted"]
DRAWN_NOTE = "Drawn by the teacher to explain the idea; not a mapped route or boundary."
# A drawing's label says what it shows. The map already marks it as drawn, so "(schematic)" or "; not a pipeline route" in
# the label only repeats the legend.
DISCLAIMER = re.compile(r"\s*(?:\((?:schematic|illustrative|indicative)[^)]*\)|[;,:\u2013\u2014-]\s*"
                        r"(?:schematic|illustrative|indicative|not (?:a|an|the)\b[^;,.]*?\b(?:route|pipeline|pipe|tunnel|line|"
                        r"boundary|border|path|map)s?\b).*)$", re.I)
# What a paragraph can do on the map, up to three at a time, after its cue (see compile).
SHOT_MOVES = ("wide", "medium", "close", "detail", "relief")
MARK_MOVES = ("label", "region", "circle", "arrow", "measure", "size", "cross", "pulse", "underline", "bracket", "pointer")
MOVES = [*SHOT_MOVES, "show", "trace", "travel", "spotlight", *MARK_MOVES, "within", "nearest", "side_by_side"]
# The browser takes at most 12 actions in a paragraph and 40 in a bit. A paragraph's moves stop at 8 actions, leaving
# room for its card, the opening shot and the bit's motion, and short of the bit's total less what later paragraphs need.
BEAT_ACTIONS, SCENE_ACTIONS, PARAGRAPH_RESERVE = 8, 40, 7
# style.kind: the usual look of a kind of feature, so a lesson never designs symbols. The first match wins:
# a "water tunnel" is water, an "oil pipeline" is a pipeline.
KIND_LOOKS = (
    (re.compile(r"waterway|natural/water|\bwater|reservoir|\bdam\b|\blake|\brivers?\b|canal|aqueduct|wetland|"
                r"spring|estuary|lagoon", re.I), "blue"),
    (re.compile(r"pipeline|\boil\b|\bgas\b|petroleum|refinery", re.I), "orange"),
    (re.compile(r"\bpower\b|transmission|substation|\bpylons?\b", re.I), "yellow"),
    (re.compile(r"railway|\brail\b|\btrains?\b|\bmetro\b|gautrain", re.I), "grey"),
    (re.compile(r"highway|\broads?\b|motorway|freeway|\broute\b", re.I), "amber"),
    (re.compile(r"\bparks?\b|protected|forest|\bwoods?\b|nature reserve|game reserve|leisure/", re.I), "green"),
    (re.compile(r"quarry|\bmines?\b|mining", re.I), "brown"),
)


def feature_views(d):
    """A features dataset (find_features) as the views the map draws: its icons as places, its lines and outlines as
    shapes, each titled by the kinds it holds. Other datasets are their own view."""
    if d["kind"] != "features":
        return [d]
    return ([{**d, "kind": "places", "features": True, "title": d.get("pointsTitle") or d["title"]}] if d.get("items") else []) \
        + ([{**d, "kind": "shapes", "features": True, "title": d.get("shapesTitle") or d["title"]}] if d.get("shapes") else [])


def kind_look(texts):
    """The usual colour of features of one kind (water blue, rail grey, roads amber), or auto when they differ."""
    looks = {next((color for pattern, color in KIND_LOOKS if pattern.search(t or "")), "auto") for t in texts}
    return looks.pop() if len(looks) == 1 else "auto"


def km_between(a, b):
    """Great-circle distance in km between two (longitude, latitude) points."""
    lon1, lat1, lon2, lat2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 12742.0 * math.asin(min(1.0, math.sqrt(h)))


def km_to_lines(point, lines):
    """Shortest distance in km from a point to lines of (longitude, latitude) points (flat within a region)."""
    best, k = math.inf, math.cos(math.radians(point[1]))
    for line in lines:
        flat = [((p[0] - point[0]) * 111.32 * k, (p[1] - point[1]) * 110.574) for p in line]
        for (ax, ay), (bx, by) in zip(flat, flat[1:] or flat):
            dx, dy = bx - ax, by - ay
            t = max(0.0, min(1.0, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) if dx or dy else 0.0
            best = min(best, math.hypot(ax + t * dx, ay + t * dy))
    return best


def span_km(geometry):
    """The width or height of a geometry in km, whichever is larger."""
    points = []

    def walk(c):
        if c and isinstance(c[0], (int, float)):
            points.append(c)
        else:
            for x in c or []:
                walk(x)
    walk((geometry or {}).get("coordinates"))
    if not points:
        return 0.0
    lat = sum(p[1] for p in points) / len(points)
    return max((max(p[0] for p in points) - min(p[0] for p in points)) * 111.32 * math.cos(math.radians(lat)),
               (max(p[1] for p in points) - min(p[1] for p in points)) * 110.57)


# A mapped outline smaller than this fills a detail shot (a building, a works); a larger one is framed whole.
SITE_KM = 0.8


def km_text(km):
    return str(round(km)) if km >= 10 else f"{round(km, 1):g}"
# The patterns that are mostly about coloured data read best on a quiet base map.
DATA_PATTERNS = {"distribution", "concentration", "change", "number", "contrast", "compare"}
SLUG = re.compile(r"[^a-z0-9-]+")
# "1. Where the water comes from", "Chapter 2: ..." (the contents list numbers chapters itself).
CHAPTER_NUMBER = re.compile(r"^\s*(?:(?:chapter|part)\s+\d{1,2}\b\s*[.:)\-\u2013\u2014]?\s*|\d{1,2}\s*[.:)\-\u2013\u2014]\s+)", re.I)


# On the map's key, under a layer drawn from figures the AI gave from its own knowledge (a live lesson's add_data).
OWN_FIGURES = "The AI teacher's own figures, not checked against a published source."


def own_note(layer, *datasets):
    """Mark a layer whose figures are the AI's own: the learner sees which figures were not checked."""
    if any(d and d.get("own") for d in datasets):
        layer["options"] = {**(layer.get("options") or {}), "howToRead": OWN_FIGURES}
    return layer


class SceneError(ValueError):
    """A scene the engine cannot draw; the message tells the AI how to fix it."""


def slug(text, limit=60):
    return SLUG.sub("-", str(text).lower()).strip("-")[:limit] or "x"


def same_figure(figure, value):
    """Whether a card's figure ('1,709 Ml/day', '44.8%') is the same number as a headline value."""
    digits = re.sub(r"[^\d.]", "", str(figure or "")).strip(".")
    return bool(digits) and isinstance(value, (int, float)) and digits in (f"{value:g}", f"{value:.1f}", str(value))


def chapter_name(text):
    """A chapter name without a number in front of it."""
    name = str(text or "").strip()
    return CHAPTER_NUMBER.sub("", name, count=1).strip() or name


def money(unit):
    return "US$" in unit or "$" in unit


def fmt(value, unit):
    """A value as people read it on a map: $14.4 bn, 35.4%, 4.7 m people."""
    if value is None:
        return "no data"
    unit = unit or ""
    if "%" in unit:
        return f"{value:.1f}%".replace(".0%", "%")
    if money(unit):
        text = "$" + short(value)
        return text + (" per person" if "per person" in unit else "")
    if unit in ("people",):
        return short(value) + " people"
    if unit == "MW":
        return f"{short(value)} MW"
    return short(value) + (" " + unit if unit and len(unit) <= 18 else "")


def words(text):
    return len(str(text).split())


def clip(text, limit):
    """Text within a length limit, cut at a word and marked, never mid-word."""
    text = str(text).strip()
    return text if len(text) <= limit else text[:limit - 1].rsplit(" ", 1)[0].rstrip(",;:") + "…"


def beat_duration(text):
    """Reading time for a narrated sentence: about 3.2 words a second, plus time to look."""
    return int(max(3500, min(45000, 1300 + words(text) / 3.2 * 1000)))


def known_area(ref):
    """A region the map can draw without a data layer: a readable alias or a boundary ID."""
    return ref in ALIAS or ref in AREA_IDS


def line_parts(geometry):
    kind = geometry.get("type") if isinstance(geometry, dict) else None
    parts = [geometry.get("coordinates")] if kind == "LineString" else geometry.get("coordinates") if kind == "MultiLineString" else []
    return [p for p in parts or [] if isinstance(p, list)]


def line_length(geometry):
    """A line's rough length (degrees, east-west scaled by latitude): enough to tell a main from a spur."""
    total = 0.0
    try:
        for part in line_parts(geometry):
            for a, b in zip(part, part[1:]):
                total += math.hypot((b[0] - a[0]) * math.cos(math.radians((a[1] + b[1]) / 2)), b[1] - a[1])
    except (TypeError, IndexError, ValueError):
        pass
    return total


def passes_near(geometry, points):
    """Whether a line passes through the frame around these (longitude, latitude) points, padded by a quarter of its size."""
    xs, ys = [p[0] for p in points], [p[1] for p in points]
    pad = max(0.02, (max(xs) - min(xs) + max(ys) - min(ys)) / 4)
    try:
        return any(min(xs) - pad <= c[0] <= max(xs) + pad and min(ys) - pad <= c[1] <= max(ys) + pad
                   for part in line_parts(geometry) for c in part)
    except (TypeError, IndexError):
        return False


def canon(ref):
    """The boundary ID the map draws (readable IDs such as 'ke-nairobi' are for the AI)."""
    return canonical_ref(ref) if isinstance(ref, str) else ref


def canon_section(section, step):
    """Every map target in a compiled scene and its step, as the map's own IDs."""
    scene = section["scene"]
    scene["camera"]["targets"] = [canon(t) for t in scene["camera"]["targets"]]
    scene["highlights"] = [canon(t) for t in scene["highlights"]]
    scene["spotlight"] = [canon(t) for t in scene["spotlight"]]
    for mark in scene["annotations"]:
        mark["target"], mark["to"] = canon(mark["target"]), canon(mark["to"]) if mark["to"] else ""
    for action in section["teachingActions"]:
        action["targetId"] = canon(action["targetId"])
        args = action["args"]
        if "camera" in args:
            args["camera"]["targets"] = [canon(t) for t in args["camera"]["targets"]]
        if "targets" in args and not args.get("componentId"):
            args["targets"] = [canon(t) for t in args["targets"]]
        if "stops" in args:
            args["stops"] = [canon(t) for t in args["stops"]]
        for mark in args.get("annotations", []):
            mark["target"], mark["to"] = canon(mark["target"]), canon(mark["to"]) if mark["to"] else ""
    for key in ("focus", "fit", "spotlight"):
        step[key] = [canon(t) for t in step[key]]
    return section, step


def camera(targets=(), scale="country", zoom=None, center=None, pitch=0, bearing=0, basemap="keep", duration=1800):
    """A tilted camera over the terrain base map raises the relief (see LearnMap)."""
    return {"targets": list(targets)[:40], "bounds": None, "center": center, "zoom": zoom, "scale": scale,
            "bearing": bearing, "pitch": pitch, "basemap": basemap, "durationMs": duration}


class LessonCompiler:
    """Compiles scenes one by one; keeps shared layers and panels across scenes."""

    def __init__(self, store, shapes, country, known_urls):
        self.store = store
        self.shapes = shapes
        self.country = country
        from backend.teacher import url_key
        self.known = set(known_urls)
        self._url_key = url_key
        self.known_keys = {url_key(u): u for u in self.known}
        self.layers = {}       # id -> layer (set_layer payload)
        self.components = {}   # id -> component
        self.emitted = set()   # layer/component ids already sent
        self.sections = []
        self.steps = []
        self.specs = {}        # scene id -> the visual it showed (for "keep" scenes after it)
        self.scenes = {}       # scene id -> the scene as written (to redraw a keep scene)
        self.warnings = []
        self.patterns = {}     # section id -> pattern
        self.reference = country_reference(country) if country in COUNTRY_CODES else {}

    # ------------------------------------------------------------ helpers
    def researched(self, urls):
        """The scene's cited URLs that research found, as research recorded them (others are dropped)."""
        out = []
        for u in urls or []:
            found = self.known_keys.get(self._url_key(u)) if isinstance(u, str) and u.startswith("http") else None
            if found and found not in out:
                out.append(found)
        return out

    def _sources(self, datasets, urls=()):
        seen, out = set(), []
        for s in [*[x for d in datasets for x in d.get("sources", [])],
                  *({"title": "Source", "url": u, "date": None} for u in urls)]:
            if s and s.get("url") and s["url"] not in seen:
                seen.add(s["url"])
                out.append({"title": (s.get("title") or s["url"])[:240], "url": s["url"], "date": s.get("date")})
        return out[:20]

    def _palette(self, scene, dataset):
        chosen = scene.get("palette") or "auto"
        if chosen != "auto":
            return chosen
        unit, title = dataset.get("unit", "").lower(), dataset.get("title", "").lower()
        if "agricult" in title or "forest" in title or "farm" in title:
            return "greens"
        if "people" in unit or "population" in title or "density" in title:
            return "purples"
        if "poverty" in title or "risk" in title:
            return "reds"
        if money(dataset.get("unit", "")):
            return "blues"
        return "heat"

    def _style(self, dataset):
        values = [v for v in dataset.get("values", {}).values() if v is not None]
        if len(values) < 3:
            return "highlight"  # one or two figures cannot be compared by colour: their areas are picked out instead
        return "diverging" if min(values) < 0 < max(values) else "heat"

    def _emit(self, kind, obj):
        """A command for a new or changed shared object (layers are reused across scenes)."""
        key = (kind, obj["id"])
        previous = self.layers.get(obj["id"]) if kind == "layer" else self.components.get(obj["id"])
        if key in self.emitted and previous == obj:
            return []
        self.emitted.add(key)
        if kind == "layer":
            self.layers[obj["id"]] = obj
            return [{"type": "set_layer", "layer": copy.deepcopy(obj)}]
        self.components[obj["id"]] = obj
        return [{"type": "upsert_component", "component": copy.deepcopy(obj)}]

    # ------------------------------------------------------------- layers
    def areas_layer(self, dataset, scene, style=None, second=None, labels="values"):
        if not style and self._style(dataset) == "highlight":
            self.warnings.append(f"{scene.get('id', '')}: {dataset['id']} has fewer than 3 figures, so its areas are picked out, "
                                 "not coloured by value; add more regions or countries to compare them")
        style = style or self._style(dataset)
        lid = slug(dataset["id"] + "-" + style, 80)
        values = {k: v for k, v in dataset["values"].items() if v is not None}
        latest = dataset.get("period") or ""
        frames = []
        for label, vals in (dataset.get("frames") or {}).items():
            if label != latest and any(v is not None for v in vals.values()):
                frames.append({"label": str(label)[:20], "values": [{"id": canon(k), "value": v} for k, v in vals.items() if k in values or v is not None]})
        if dataset.get("frames"):
            latest = list(dataset["frames"])[-1]
            frames = [f for f in frames if f["label"] != latest]
        layer = {
            "id": lid, "kind": "areas", "title": dataset["title"][:180], "style": style, "unit": dataset.get("unit", "")[:80],
            "palette": self._palette(scene, dataset) if style in ("heat", "diverging") else "auto",
            "labels": labels,
            "areas": [{"id": canon(k), "label": area_name(k)[:180], "detail": "", "value": v, "category": ""} for k, v in values.items()],
            "frames": frames[-11:],
            "sources": self._sources([dataset]), "asOf": (latest or None) and str(latest)[:100],
        }
        if style == "bivariate" and second:
            layer["second"] = {"title": second["title"][:180], "unit": second.get("unit", "")[:80],
                               "values": [{"id": canon(k), "value": v} for k, v in second["values"].items() if k in values]}
            layer["sources"] = self._sources([dataset, second])
        return own_note(layer, dataset, second)

    def highlight_layer(self, ids, title, sources):
        lid = slug("focus-" + "-".join(sorted(ids))[:60], 80)
        return {"id": lid, "kind": "areas", "title": title[:180], "style": "highlight", "unit": "",
                "areas": [{"id": canon(i), "label": area_name(i)[:180], "detail": "", "value": None, "category": ""} for i in ids],
                "sources": sources, "asOf": None}

    def places_layer(self, dataset, display=None, ranked=False, labels=None):
        """ranked: number the bubbles by size (only when the scene points out the largest or smallest).
        labels: none for a city's unnamed assets (the default when places have records); found features keep their names."""
        items = dataset["items"]
        valued = [i for i in items if i.get("value") is not None]
        if display is None:
            display = "heat" if len(items) > 40 else "bubbles" if len(valued) >= max(3, len(items) // 2) else "icons"
        ranked = ranked and display == "bubbles" and len(valued) <= 15
        lid = slug(dataset["id"] + "-" + display + ("-ranked" if ranked else ""), 80)
        # A layer lists at most 20 sources: when the points have more links than that, cite the dataset for each point.
        dataset_url = (dataset.get("sources") or [{}])[0].get("url")
        distinct = {i["sourceUrl"] for i in items[:120]}
        if dataset_url and len(distinct) + len(dataset.get("sources") or []) > 18:
            items = [{**i, "sourceUrl": dataset_url} for i in items]
        places, seen = [], set()
        for i in items[:120]:
            pid = i["id"]
            n = 2
            while pid in seen:
                pid = f"{i['id'][:56]}-{n}"
                n += 1
            seen.add(pid)
            places.append({"id": pid, "label": i["label"][:180], "detail": i.get("detail", "")[:600],
                           "longitude": i["longitude"], "latitude": i["latitude"], "precision": i.get("precision", "approximate"),
                           "category": i.get("category") or "other", "value": i.get("value"), "sourceUrl": i["sourceUrl"]})
            if i.get("asset"):
                places[-1]["asset"] = i["asset"]
            if i.get("status") in ("construction", "planned", "disused"):
                places[-1]["status"] = i["status"]
        sources = self._sources([dataset])
        for p in places:
            if p["sourceUrl"] not in {s["url"] for s in sources}:
                sources.append({"title": "Location · " + p["label"][:200], "url": p["sourceUrl"], "date": None})
        assets = any(p.get("asset") for p in places)
        return own_note({"id": lid, "kind": "places", "title": dataset["title"][:180], "unit": dataset.get("unit", "")[:80],
                         "display": display, "ranked": ranked, "labels": labels or ("none" if assets else "auto"),
                         "places": places, "sources": sources[:20], "asOf": dataset.get("period") or None}, dataset)

    def flows_layer(self, dataset):
        lid = slug(dataset["id"] + "-flows", 80)
        links = []
        for f in dataset["flows"][:30]:
            links.append({"id": slug(f"{f['from']}-{f['to']}", 80), "from": f["from"], "to": f["to"],
                          "label": (f.get("label") or area_name(f["to"]))[:180], "detail": "", "value": f.get("value"),
                          "physical": False, "via": [], "directed": True})
        return own_note({"id": lid, "kind": "links", "title": dataset["title"][:180], "unit": dataset.get("unit", "")[:80],
                         "curved": True, "animated": True, "links": links, "sources": self._sources([dataset]),
                         "asOf": dataset.get("period") or None}, dataset)

    def shapes_layer(self, dataset, ids=None):
        chosen = [s for s in dataset["shapes"] if not ids or s["id"] in ids] or dataset["shapes"]
        if dataset.get("features"):
            # All of a search's lines and outlines, or a few pulled into another bit: never the same ID for both.
            some = hashlib.sha1("|".join(sorted(s["id"] for s in chosen)).encode()).hexdigest()[:6]
            lid = slug(dataset["id"] + "-" + ("shapes" if len(chosen) == len(dataset["shapes"]) else some), 80)
        else:
            lid = slug(dataset["id"] + "-" + "-".join(s["id"] for s in chosen)[:40], 80)
        shapes = []
        for s in chosen:
            stored = self.shapes.get(s["ref"])
            if not stored:
                continue
            shapes.append({"id": s["id"], "label": s["label"][:180], "detail": s.get("detail", "")[:600], "value": None, "ref": s["ref"],
                           "geometry": stored["geometry"] if isinstance(stored, dict) and "geometry" in stored else stored})
            asset = s.get("asset") or (stored.get("asset") if isinstance(stored, dict) else None)
            if asset:
                shapes[-1]["asset"] = asset
            if s.get("look"):
                shapes[-1]["look"] = s["look"]
        if not shapes:
            raise SceneError("The route or outline is not available; call find_shapes and use the returned dataset.")
        # Drawn in the look of their kind: a local network by what it carries, a found shape by its mapped type and name.
        network = dataset["title"] if str(dataset["id"]).endswith("-network") else ""
        looks = [f"{network} {s.get('feature') or ''} {s['label']}" for s in chosen if s["id"] in {x["id"] for x in shapes}]
        layer = {"id": lid, "kind": "shapes", "title": dataset["title"][:180], "unit": "", "style": "auto",
                 "shapes": shapes, "sources": self._sources([dataset]),
                 "asOf": (dataset.get("period") or None) if dataset.get("features") else None}
        if any(x.get("look") for x in shapes):
            return layer  # found features: each in the look of its own kind and status
        color = kind_look(looks)
        return {**layer, "color": color} if color != "auto" else layer

    # ------------------------------------------------------------- panels
    def ranking_panel(self, dataset, highlight=(), pointed=()):
        values = sorted(((k, v) for k, v in dataset["values"].items() if v is not None), key=lambda kv: -kv[1])
        shown = values[:12]
        # Areas the scene points at are listed even when they rank lower (the bottom of a ranking).
        wanted = set(highlight) | set(pointed)
        shown += [(k, v) for k, v in values[12:] if k in wanted][:6]
        rows = [{"id": slug("r-" + k, 80), "cells": [area_name(k)[:300], fmt(v, dataset.get("unit", ""))], "mapRef": canon(k),
                 "value": v, "unit": dataset.get("unit", "")[:80], "year": str(dataset.get("period") or "")[:20]}
                for k, v in shown]
        row_ids = {r["id"] for r in rows}
        return {"id": slug(dataset["id"] + "-ranking", 80), "kind": "ranking", "title": dataset["title"][:180],
                "text": "", "nodes": [], "edges": [], "series": [], "chartType": "bar", "events": [],
                "columns": ["", dataset.get("unit", "")[:80]], "rows": rows, "sources": self._sources([dataset]),
                "asOf": str(dataset.get("period") or "")[:100] or None,
                "highlighted": [slug("r-" + h, 80) for h in highlight if slug("r-" + h, 80) in row_ids][:20], "collapsed": []}

    def chart_panel(self, dataset, chart="bar"):
        if dataset["kind"] == "series":
            points = dataset["points"]
        elif dataset["kind"] == "flows":
            points = [{"label": area_name(f["to"])[:120], "value": f.get("value")} for f in dataset["flows"][:12]]
        else:
            ordered = sorted(((k, v) for k, v in dataset["values"].items() if v is not None), key=lambda kv: -kv[1])
            points = [{"label": area_name(k)[:120], "value": v} for k, v in ordered[:12]]
        return {"id": slug(dataset["id"] + "-chart", 80), "kind": "chart", "title": dataset["title"][:180], "text": "",
                "nodes": [], "edges": [], "chartType": chart,
                "series": [{"name": dataset["title"][:120], "unit": dataset.get("unit", "")[:80],
                            "points": [{"label": p["label"][:120], "value": p["value"]} for p in points[:60]]}],
                "events": [], "columns": [], "rows": [], "sources": self._sources([dataset]),
                "asOf": str(dataset.get("period") or "")[:100] or None, "highlighted": [], "collapsed": []}

    def trend_panel(self, dataset, focus):
        """Lines over the dataset's periods for the focus areas (or the three largest)."""
        frames = dataset.get("frames") or {}
        ordered = sorted(((k, v) for k, v in dataset["values"].items() if v is not None), key=lambda kv: -kv[1])
        areas = [f for f in focus if f in dataset["values"]][:4] or [k for k, _ in ordered[:3]]
        series = [{"name": area_name(a)[:120], "unit": dataset.get("unit", "")[:80],
                   "points": [{"label": str(label)[:120], "value": vals.get(a)} for label, vals in frames.items()]}
                  for a in areas]
        return {"id": slug(dataset["id"] + "-trend", 80), "kind": "chart", "title": dataset["title"][:180], "text": "",
                "nodes": [], "edges": [], "chartType": "line", "series": series, "events": [], "columns": [], "rows": [],
                "sources": self._sources([dataset]), "asOf": str(dataset.get("period") or "")[:100] or None,
                "highlighted": [], "collapsed": []}

    def _drawn(self):
        """Every feature ID on the map's layers (the browser accepts these as targets)."""
        known = {x["id"] for layer in self.layers.values()
                 for x in (layer.get("places") or []) + (layer.get("shapes") or []) + (layer.get("areas") or [])
                 + (layer.get("links") or []) + (layer.get("zones") or []) + (layer.get("polygons") or [])}
        return known | {layer["id"] for layer in self.layers.values() if layer.get("kind") == "grid"}

    def diagram_panel(self, spec, sid, valid_targets, urls=()):
        """The bit's own diagram beside the map: a chain (flow) or researched figures (bar or pie chart), or None."""
        if not isinstance(spec, dict):
            return None
        known = self._drawn()

        def ref(anchor):
            raw = str(anchor or "").strip()
            if not raw or not (raw in valid_targets or known_area(raw)):
                return ""
            target = raw if raw in known else canon(raw)
            return target[:80] if target in known or MAP_TARGET.match(target) else ""

        kind = spec.get("kind") if spec.get("kind") in ("flow", "bar", "pie") else "flow"
        items = [i for i in spec.get("items") or [] if isinstance(i, dict) and str(i.get("label") or "").strip()][:8]
        title = str(spec.get("title") or "").strip()[:180] or "Diagram"
        panel = {"id": slug(f"{sid}-panel", 80), "kind": "flow", "title": title, "text": "", "nodes": [], "edges": [],
                 "series": [], "chartType": "bar", "events": [], "columns": [], "rows": [],
                 "sources": self._sources([], self.researched(urls)),
                 "asOf": None, "highlighted": [], "collapsed": []}
        if kind == "flow":
            if len(items) < 2:
                self.warnings.append(f"{sid}: a flow diagram needs at least two steps")
                return None
            nodes = [{"id": f"n{n + 1}", "label": str(i["label"]).strip()[:180], "detail": str(i.get("detail") or "").strip()[:600],
                      "mapRef": ref(i.get("anchor"))} for n, i in enumerate(items)]
            edges = [{"id": f"e{n + 1}", "source": nodes[n]["id"], "target": nodes[n + 1]["id"], "label": "", "value": None}
                     for n in range(len(nodes) - 1)]
            return {**panel, "nodes": nodes, "edges": edges}
        valued = [i for i in items if isinstance(i.get("value"), (int, float)) and not isinstance(i.get("value"), bool)
                  and math.isfinite(i["value"]) and (kind != "pie" or i["value"] >= 0)]
        if len(valued) < 2:
            self.warnings.append(f"{sid}: a {kind} chart needs at least two figures")
            return None
        points = [{"label": str(i["label"]).strip()[:120], "value": float(i["value"]), "mapRef": ref(i.get("anchor")) or None}
                  for i in valued]
        details = [(str(i["label"]).strip()[:40], str(i.get("detail") or "").strip()[:140]) for i in valued]
        shared = {d for _, d in details}
        # One note under the chart: the shared detail once (often the year), else each figure's own.
        text = shared.pop() if len(shared) == 1 else " · ".join(f"{label}: {d}" for label, d in details if d)
        return {**panel, "kind": "chart", "chartType": kind, "text": text[:1200],
                "series": [{"name": title[:120], "unit": str(spec.get("unit") or "")[:80], "points": points}]}

    # -------------------------------------------------------------- scene
    def _card(self, card, valid_targets, sid):
        """A paragraph's card as a map note pinned to a feature the map can find, or None."""
        if not isinstance(card, dict) or not str(card.get("title") or "").strip():
            return None
        raw = str(card.get("anchor") or "")
        anchor = raw if raw in valid_targets else canon(raw)
        if anchor not in valid_targets and not known_area(raw):
            self.warnings.append(f"{sid}: card '{str(card['title'])[:40]}' is pinned to unknown '{raw[:40]}'")
            return None
        kind = card.get("kind") if card.get("kind") in NOTE_KINDS else "fact"
        return {"kind": "note", "target": anchor[:80], "to": "", "text": str(card.get("text") or "").strip()[:300],
                "color": "auto", "title": str(card["title"]).strip()[:120],
                "figure": str(card.get("figure") or "").strip()[:40] if kind == "stat" else "", "category": kind}

    def prune_targets(self, section, step):
        """Drop map references the browser would reject: it checks every target against the drawn layers.

        A scene the browser rejects stops the rest of the lesson, so the server applies the same rule first."""
        known = self._drawn()
        dropped = set()

        def ok(target):
            return isinstance(target, str) and (target in known or bool(MAP_TARGET.match(target)))

        def keep(ids):
            dropped.update(t for t in ids if not ok(t))
            return [t for t in ids if ok(t)]

        def marks(items):
            good = [m for m in items if ok(m.get("target")) and (not m.get("to") or ok(m["to"]))]
            dropped.update(m.get("target") for m in items if m not in good)
            return good

        scene = section["scene"]
        scene["camera"]["targets"] = keep(scene["camera"]["targets"])
        scene["highlights"] = keep(scene["highlights"])
        scene["spotlight"] = keep(scene["spotlight"])
        scene["annotations"] = marks(scene["annotations"])
        removed = set()
        for a in section["teachingActions"]:
            args, op = a["args"], a["operation"]
            if op == "map.navigate":
                args["camera"]["targets"] = keep(args["camera"]["targets"])
            elif op == "map.teach.spotlight" or (op == "map.teach.highlight" and not args.get("componentId")):
                args["targets"] = keep(args["targets"])
            elif op == "map.teach.annotate":
                args["annotations"] = marks(args["annotations"])
                if not args["annotations"]:
                    removed.add(a["id"])
            elif op == "map.teach.trace":
                args["targets"] = keep(args["targets"])
                if not args["targets"]:
                    removed.add(a["id"])
            elif op == "map.teach.travel":
                args["stops"] = keep(args["stops"])
                if len(args["stops"]) < 2:
                    removed.add(a["id"])
            elif op == "map.teach.headline" and a.get("targetId") and not ok(a["targetId"]):
                dropped.add(a["targetId"])
                a["targetId"] = None
        if removed:
            section["teachingActions"] = [a for a in section["teachingActions"] if a["id"] not in removed]
            for beat in section.get("beats") or []:
                beat["actions"] = [i for i in beat["actions"] if i not in removed]
        step["fit"] = keep(step.get("fit") or [])
        step["focus"] = keep(step.get("focus") or [])
        step["spotlight"] = keep(step.get("spotlight") or [])
        if dropped:
            self.warnings.append(f"{section['id']}: dropped map targets the map cannot find: {', '.join(sorted(map(str, dropped))[:4])}")

    def datasets_holding(self, scene, drawn=()):
        """Place and line datasets holding the features a scene points at (focus, paragraph targets, card anchors),
        those holding most first. The AI sometimes guesses a dataset ID from its features' own IDs instead of copying
        it; a feature ID names one dataset, where an area ID (in every regional dataset) would not, so only these
        are looked up."""
        beats = [b for b in scene.get("beats") or [] if isinstance(b, dict)]
        pointed = {t for t in scene.get("focus") or [] if isinstance(t, str)} \
            | {t for b in beats for t in b.get("targets") or [] if isinstance(t, str)} \
            | {b["card"].get("anchor") for b in beats if isinstance(b.get("card"), dict)}

        def held(d):
            return pointed & ({i["id"] for i in d.get("items") or []} | {s["id"] for s in d.get("shapes") or []})
        found = [d for d in self.store.items.values()
                 if d["kind"] in ("places", "shapes", "features") and all(d is not x for x in drawn) and held(d)]
        return sorted(found, key=lambda d: -len(held(d)))

    def pull_in(self, scene, on_map):
        """Small layers for found places and lines a bit points at outside its datasets: the ends of a drawing, a move's
        targets, a card's anchor, a focus. Research found them, so the map can show them (at most 12 places, 6 lines)."""
        beats = [b for b in scene.get("beats") or [] if isinstance(b, dict)]
        wanted = [t for d in scene.get("drawings") or [] if isinstance(d, dict) for t in d.get("through") or []]
        wanted += [t for b in beats for m in b.get("moves") or [] if isinstance(m, dict)
                   for t in [*(m.get("targets") or []), m.get("to")]]
        wanted += [b["card"].get("anchor") for b in beats if isinstance(b.get("card"), dict)]
        wanted += [t for b in beats for t in b.get("targets") or []] + list(scene.get("focus") or [])
        wanted = [t for t in dict.fromkeys(wanted) if isinstance(t, str) and t and t not in on_map and not known_area(t)]
        layers, places, lines = [], 0, 0
        for d in [v for x in self.store.items.values() for v in feature_views(x)]:
            if not wanted:
                break
            if d["kind"] == "places":
                items = [i for i in d.get("items") or [] if i["id"] in wanted][:12 - places]
                if items:
                    key = hashlib.sha1("|".join(sorted(i["id"] for i in items)).encode()).hexdigest()[:6]
                    layers.append(self.places_layer({**d, "id": f"{d['id'][:50]}-{key}", "items": items}, "icons",
                                                    labels="auto" if d.get("features") else None))
                    places += len(items)
            elif d["kind"] == "shapes":
                ids = [s["id"] for s in d.get("shapes") or [] if s["id"] in wanted][:6 - lines]
                if ids:
                    try:
                        layers.append(self.shapes_layer(d, ids))
                    except SceneError:
                        continue
                    lines += len(ids)
            found = {x["id"] for layer in layers for x in layer.get("places") or layer.get("shapes") or []}
            wanted = [t for t in wanted if t not in found]
        return layers

    def footprints(self):
        """Found places whose real outline (or stretch of line) research mapped, by place ID: {ref, shape}."""
        out = {}
        for d in self.store.items.values():
            for view in feature_views(d):
                if view["kind"] == "places":
                    for i in view.get("items") or []:
                        fp = i.get("footprint")
                        if isinstance(fp, dict) and fp.get("ref") in self.shapes:
                            out.setdefault(i["id"], fp)
        return out

    def sites_layer(self, sites, place_lookup):
        """The mapped outlines of the found places a bit shows (a building, a works, a port, a stretch of road), so the map
        shows the real thing up close; returns (layer, {place ID: outline ID}) or (None, {})."""
        shapes, site_of = [], {}
        for pid, fp in sites.items():
            stored = self.shapes.get(fp["ref"])
            geometry = stored.get("geometry") if isinstance(stored, dict) and "geometry" in stored else stored
            if not isinstance(geometry, dict) or not geometry.get("coordinates"):
                continue
            oid = slug(pid[:74] + "-site", 80)
            place = place_lookup[pid]
            shapes.append({"id": oid, "label": place["label"][:180], "value": None, "ref": fp["ref"], "geometry": geometry,
                           "detail": ("Its line as mapped in OpenStreetMap." if "Line" in geometry["type"]
                                      else "Its outline as mapped in OpenStreetMap.")})
            site_of[pid] = oid
        if not shapes:
            return None, {}
        key = hashlib.sha1("|".join(sorted(site_of.values())).encode()).hexdigest()[:6]
        sources, seen = [], set()
        for pid in site_of:
            url = place_lookup[pid]["sourceUrl"]
            if url not in seen:
                seen.add(url)
                sources.append({"title": "Location · " + place_lookup[pid]["label"][:200], "url": url, "date": None})
        # A bright, glowing edge around the real thing, with no wash over it, so a satellite or street view still shows
        # the building or works inside; the place's own marker carries its name.
        layer = {"id": f"sites-{key}", "kind": "shapes", "title": "As mapped: the real outlines", "unit": "", "style": "outline",
                 "labels": "none", "options": {"emphasis": "glow"}, "color": "amber", "shapes": shapes,
                 "sources": sources[:20], "asOf": None}
        return layer, site_of

    def pen(self, drawings, sid, resolve):
        """The bit's own drawings as illustrative layers: lines and arrows (links), areas, circles, distance rings and
        bands along a line (zones). Each is anchored on things the map can find, never on coordinates.

        Returns (layers, entries) in drawing order (lines first: a band can follow one); entries maps a drawing's own ID
        to {layer, kind, elements, anchors}."""
        raw = [d for d in drawings or [] if isinstance(d, dict)]
        if len(raw) > 4:
            self.warnings.append(f"{sid}: at most four drawings in a bit; dropped {len(raw) - 4}")
            raw = raw[:4]
        order = {"line": 0, "arrow": 0, "band": 2}
        layers, entries = [], {}
        for d in sorted(raw, key=lambda d: order.get(d.get("kind"), 1)):
            name = str(d.get("id") or "").strip()[:60] or f"drawing-{len(entries) + 1}"
            kind = d.get("kind") if d.get("kind") in DRAWINGS else "line"
            label = clip(DISCLAIMER.sub("", str(d.get("label") or "").strip()), 60)
            color = d.get("color") if d.get("color") in PEN_COLORS else "auto"
            dash = d.get("style") if d.get("style") in LINE_STYLES else "solid"
            km = d.get("km")
            km = km if isinstance(km, (int, float)) and not isinstance(km, bool) and math.isfinite(km) and km > 0 else None
            anchors, unknown = [], []
            for t in d.get("through") or []:
                if not isinstance(t, str):
                    continue
                drawn = entries.get(t) if kind == "band" else None
                ref = drawn["elements"][0] if drawn and drawn["kind"] in ("line", "arrow") else resolve(t)
                if ref is None:
                    unknown.append(t)
                elif not anchors or anchors[-1] != ref:
                    anchors.append(ref)
            if unknown:
                self.warnings.append(f"{sid}: drawing '{name}' goes through what the map cannot find: {', '.join(unknown[:3])}")
            need = {"line": 2, "arrow": 2, "area": 3}.get(kind, 1)
            if kind in ("circle", "rings", "band") and km is None:
                self.warnings.append(f"{sid}: drawing '{name}' left out: a {kind} needs a distance (km)")
                continue
            if len(anchors) < need:
                self.warnings.append(f"{sid}: drawing '{name}' left out: a {kind} needs {need} places the map can find")
                continue
            key = hashlib.sha1(json.dumps([kind, anchors, km, label, dash, color]).encode()).hexdigest()[:6]
            lid = slug(f"pen-{name}-{key}", 80)
            title = label or {"line": "Drawn line", "arrow": "Drawn arrow", "area": "Drawn area", "circle": "Drawn circle",
                              "rings": "Distance rings", "band": "Drawn band"}[kind]
            base = {"id": lid, "title": title, "unit": "", "color": color, "drawn": True, "sources": [], "asOf": None}
            if kind in ("line", "arrow"):
                eid = slug(lid[:76] + "-1", 80)
                labels = {"size": "medium", "placement": None, "weight": "bold", "halo": True, "leader": False,
                          "minZoom": 0, "bilingual": False, "alongLine": True}
                layer = {**base, "kind": "links", "dash": dash, "curved": kind == "arrow" and len(anchors) == 2,
                         "animated": kind == "arrow", "options": {"width": 3.5, **({"labels": labels} if label else {})},
                         "links": [{"id": eid, "from": anchors[0], "to": anchors[-1], "label": label, "detail": DRAWN_NOTE,
                                    "value": None, "physical": False, "via": anchors[1:-1][:10], "directed": kind == "arrow"}]}
                elements = [eid]
            elif kind == "area":
                eid = slug(lid[:76] + "-1", 80)
                layer = {**base, "kind": "zones", "style": "fill", "zones": [],
                         "polygons": [{"id": eid, "anchors": anchors[:20], "label": label or "Drawn area",
                                       "detail": DRAWN_NOTE, "value": None}]}
                elements = [eid]
            else:
                radii = [km / 3, 2 * km / 3, km] if kind == "rings" else [km]
                centres = anchors[:6] if kind == "circle" else anchors[:1]

                def written(r):
                    """A drawn zone's label in full, with its distance (inner rings show only theirs)."""
                    if kind == "band":
                        return f"{label or 'Corridor'} · {km_text(r)} km either side"
                    return f"{label} · {km_text(r)} km" if label and r == radii[-1] else f"{km_text(r)} km"
                zones = [{"id": slug(f"{lid[:74]}-{n + 1}", 80), "anchor": c, "radiusKm": round(max(0.1, min(2000.0, r)), 2),
                          "label": written(r), "detail": DRAWN_NOTE, "value": None}
                         for n, (c, r) in enumerate((c, r) for c in centres for r in radii)]
                layer = {**base, "kind": "zones", "unit": "km", "style": "rings" if kind == "rings" else "fill", "zones": zones}
                elements = [z["id"] for z in zones]
            layers.append(layer)
            entries[name] = {"layer": lid, "kind": kind, "elements": elements, "anchors": anchors}
        return layers, entries

    def _default_motion(self, pattern, beats, actions, action, scene, focus, layers, main, place_lookup, valid_targets):
        """A pattern that moves its data moves it from the first paragraph when no paragraph cued it: a route or
        network draws its lines, a value chain travels its stops, a change scene plays its years (it would
        otherwise stay on its first year)."""
        if {a["operation"] for a in actions} & {"map.teach.trace", "map.teach.travel", "map.teach.play"}:
            return
        shape_by_id = {s["id"]: s for lid in layers for s in self.layers.get(lid, {}).get("shapes", [])}
        drawn = [s for s in shape_by_id.values() if s["geometry"]["type"].endswith("LineString")]
        lines = [f for f in focus if f in {s["id"] for s in drawn}]
        if not lines:
            # The longest lines, among those near the places in focus (which the camera frames) when there are any.
            ranked = sorted(drawn, key=lambda s: -line_length(s["geometry"]))
            points = [(place_lookup[t]["longitude"], place_lookup[t]["latitude"]) for t in focus if t in place_lookup]
            lines = [s["id"] for s in ([s for s in ranked if passes_near(s["geometry"], points)] if points else []) or ranked]
        lines = lines[:4]
        # Only lines the learner can see being drawn: a mapped network is often a scatter of short pieces, which
        # would trace invisibly at the scale of a city. The camera frames the focus, or everything drawn.
        framed = []
        for t in focus or list(place_lookup)[:30] + list(shape_by_id)[:30]:
            if t in place_lookup:
                framed.append((place_lookup[t]["longitude"], place_lookup[t]["latitude"]))
            elif t in shape_by_id:
                framed += [c[:2] for part in line_parts(shape_by_id[t]["geometry"]) for c in part]
        try:
            xs, ys = [p[0] for p in framed], [p[1] for p in framed]
            size = max(0.05, max(xs) - min(xs), max(ys) - min(ys)) if framed else 0
            if lines and size and max(line_length(shape_by_id[t]["geometry"]) for t in lines) < size / 20:
                lines = []
        except (TypeError, IndexError):
            pass
        stops = [t for t in focus if t in place_lookup or t in valid_targets][:8]
        if pattern == "value_chain" and len(stops) < 2 and 2 <= len(place_lookup) <= 8:
            stops = list(place_lookup)  # no stops named: the scene's few places, in the order they were found
        if pattern in ("route", "network") and lines:
            beats[0]["actions"].append(action("map.teach.trace", {"targets": lines[:4], "durationMs": 4200}, "onEnter"))
        elif pattern in ("route", "value_chain") and len(stops) >= 2:
            beats[0]["actions"].append(action("map.teach.travel", {"stops": stops, "label": str(scene.get("title") or "")[:60],
                                                                   "durationMs": 5200}, "onEnter"))
        elif pattern == "change" and main and main.get("frames") and layers:
            beats[0]["actions"].append(action("map.teach.play", {"layerId": layers[0], "intervalMs": 1400}, "onEnter"))

    def compile(self, scene, previous=None):
        """Commands for this scene plus the tour so far. Raises SceneError with a fix for the AI.

        previous: the scene a "keep" scene continues (None: the last one compiled; "": none)."""
        sid = slug(scene.get("id") or scene.get("title") or f"scene-{len(self.sections) + 1}", 70)
        existing = {s["id"] for s in self.sections}
        n = 2
        while sid in existing:
            sid = f"{sid[:66]}-{n}"
            n += 1
        self.scenes[sid] = copy.deepcopy(scene)
        pattern = scene.get("pattern") if scene.get("pattern") in PATTERNS else "distribution"
        kept = pattern == "keep"
        inherited = None       # the diagram a keep scene holds on to
        if kept:
            before = (self.sections[-1]["id"] if self.sections else "") if previous is None else previous
            spec = self.specs.get(before)
            if not spec:
                raise SceneError(f"Scene '{scene.get('title', sid)}' keeps the previous map, but no scene comes before it: "
                                 "choose a pattern and datasets.")
            # The same shot: the previous scene's visual (and diagram, unless this bit has its own). Its drawings stay,
            # and this bit can draw more on the same map.
            inherited = spec.get("diagram")
            held = [d for d in spec.get("drawings") or [] if isinstance(d, dict)]
            own = [d for d in scene.get("drawings") or [] if isinstance(d, dict) and d.get("id") not in {h.get("id") for h in held}]
            scene = {**scene, **spec, "focus": [f for f in scene.get("focus") or [] if isinstance(f, str)] or spec["focus"],
                     "panel": scene.get("panel"), "drawings": held + own}
            pattern = spec["pattern"]
        spec = {k: copy.deepcopy(scene.get(k)) for k in ("data", "focus", "palette", "basemap", "years", "number", "drawings")}
        spec["pattern"] = pattern
        wanted = [i for i in scene.get("data") or [] if isinstance(i, str)]
        if len(wanted) > 2:
            self.warnings.append(f"{sid}: only two datasets are shown at once; dropped {', '.join(wanted[2:5])}")
            wanted = wanted[:2]
        datasets = [self.store.get(i) for i in wanted]
        missing = [i for i, d in zip(wanted, datasets) if d is None]
        datasets = [d for d in datasets if d]
        if missing:
            found = self.datasets_holding(scene, datasets)[:len(missing)]
            datasets += found
            self.warnings.append(f"{sid}: unknown datasets {', '.join(missing[:3])}"
                                 + (f"; drew {', '.join(d['id'] for d in found)}, which hold what it points at" if found else ""))
        numeric = [d for d in datasets if d["kind"] in ("regions", "countries")]
        views = [v for d in datasets for v in feature_views(d)]   # a features dataset is drawn as icons and shapes
        places = [d for d in views if d["kind"] == "places"]
        flows = [d for d in datasets if d["kind"] == "flows"]
        shapes = [d for d in views if d["kind"] == "shapes"]
        series = [d for d in datasets if d["kind"] == "series"]
        grids = [d for d in datasets if d["kind"] == "grid"]
        commands, layers, reveal_later = [], [], []
        if pattern == "change" and not any(d.get("frames") for d in numeric):
            dated = [d["id"] for d in self.store.items.values() if d.get("frames")][:6]
            raise SceneError(f"Scene '{scene.get('title', sid)}' uses the change pattern, but none of its datasets has years. "
                             + (f"Use one that does ({', '.join(dated)}) or choose another pattern." if dated
                                else "No dataset with years is available: choose another pattern."))
        # The dataset with years leads a change scene.
        numeric.sort(key=lambda d: not (pattern == "change" and d.get("frames")))
        main = numeric[0] if numeric else None
        panel = None
        focus = [f for f in scene.get("focus") or [] if isinstance(f, str)][:8]
        cue_targets = {}
        comparison = None
        year = ""
        base_basemap = scene.get("basemap") if scene.get("basemap") in BASEMAPS and scene.get("basemap") != "auto" else None

        def up_close(default):
            """The base map for a close look at a physical site: the scene's own if it shows the ground (satellite) or the
            streets (detailed); a terrain or plain data map shows neither the building nor the pit, so it gives way."""
            return base_basemap if base_basemap in ("satellite", "detailed") else default

        # ---- the map layers for this pattern
        if pattern == "contrast" and len(numeric) >= 2:
            layer = self.areas_layer(numeric[0], scene, style="bivariate", second=numeric[1], labels="names")
            commands += self._emit("layer", layer)
            layers.append(layer["id"])
        elif pattern == "compare" and (len(numeric) >= 2 or (main and main.get("frames"))):
            left = self.areas_layer(numeric[0], scene)
            commands += self._emit("layer", left)
            if len(numeric) >= 2:
                right = self.areas_layer(numeric[1], scene)
                commands += self._emit("layer", right)
                years = ["", ""]
            else:
                right = left
                frames = list(main["frames"])
                chosen = [y for y in (scene.get("years") or []) if y in frames]
                years = (chosen + [frames[0], frames[-1]])[:2] if len(chosen) < 2 else chosen[:2]
                latest = frames[-1]
                years = ["" if y == latest else y for y in years]
            layers = [left["id"]] + ([right["id"]] if right is not left else [])
            comparison = {"left": left["id"], "right": right["id"], "leftYear": years[0], "rightYear": years[1], "layout": "swipe"}
        elif main:
            labels = "names" if pattern == "establishing" else "values" if len(main["values"]) <= 12 else "auto"
            layer = self.areas_layer(main, scene, labels=labels)
            commands += self._emit("layer", layer)
            layers.append(layer["id"])
            if pattern == "change" and main.get("frames"):
                frames = list(main["frames"])
                year = (scene.get("years") or [frames[0]])[0] if (scene.get("years") or [None])[0] in frames else frames[0]
                if year == frames[-1]:
                    year = ""
        for d in grids:
            # A population grid lies under everything else drawn: the browser loads its cells from WorldPop.
            layer = {**d["grid"], "id": slug(d["id"], 80), "kind": "grid", "title": d["title"][:120],
                     "options": {"opacity": 0.75}, "sources": self._sources([d]) or d["grid"]["sources"],
                     "asOf": str(d["grid"]["year"])}
            commands += self._emit("layer", layer)
            layers.append(layer["id"])
        cues_used = {b.get("cue") for b in scene.get("beats") or [] if isinstance(b, dict)}
        for d in places:
            display = "icons" if d.get("features") or pattern in ("value_chain", "zoom_in", "route", "network") else None
            layer = self.places_layer(d, display, ranked=bool(cues_used & {"top", "bottom"}),
                                      labels="auto" if d.get("features") else None)
            commands += self._emit("layer", layer)
            # Found features are what the scene shows: on the map from the start.
            (layers if not layers or d.get("features") or pattern in ("places", "network") else reveal_later).append(layer["id"])
        for d in flows:
            if not main:
                partners = [f["to"] for f in d["flows"] if f["to"] in COUNTRY_CODES]
                if partners:
                    hl = self.highlight_layer(partners[:12], "Partner countries", self._sources([d]))
                    commands += self._emit("layer", hl)
                    layers.append(hl["id"])
            layer = self.flows_layer(d)
            commands += self._emit("layer", layer)
            (reveal_later if layers else layers).append(layer["id"])
            cue_targets.setdefault("flows", [layer["id"]])
        for d in shapes:
            # A found route draws only the focused one; a network or a set of found features draws all.
            wanted = [f for f in focus if f in {s["id"] for s in d["shapes"]}] if pattern != "network" and not d.get("features") else []
            layer = self.shapes_layer(d, wanted)
            commands += self._emit("layer", layer)
            layers.append(layer["id"])
            # The longest lines are traced: the mains of a network, the whole of a river or pipeline.
            lines = sorted((s for s in layer["shapes"] if s["geometry"]["type"].endswith("LineString")),
                           key=lambda s: -line_length(s["geometry"]))
            if lines:
                cue_targets.setdefault("trace", [s["id"] for s in lines][:4])
        # Found places and lines the bit points at from other datasets join it as small layers of their own.
        held = {x["id"] for lid in layers + reveal_later for x in (self.layers[lid].get("places") or []) + (self.layers[lid].get("shapes") or [])}
        for layer in self.pull_in(scene, held):
            commands += self._emit("layer", layer)
            if layer["id"] not in layers:
                layers.append(layer["id"])
        if not layers and not kept:
            before = (self.sections[-1]["id"] if self.sections else "") if previous is None else previous
            told = scene.get("panel") or any(isinstance(b, dict) and b.get("number") for b in scene.get("beats") or [])
            if told and before in self.specs:
                self.warnings.append(f"{sid}: no map data, so the previous shot stays while its diagram or figure explains")
                return self.compile({**self.scenes[sid], "pattern": "keep"}, previous)
        if not layers:
            raise SceneError(f"Scene '{scene.get('title', sid)}' has nothing to draw on the map. Give it at least one dataset ID "
                             "from the data pack or research results (regions, countries, places, flows or shapes).")

        main_ids = [k for k in (main or {}).get("values", {}) if k]
        valid_targets = set(main_ids) | {p["id"] for lid in layers + reveal_later for p in self.layers.get(lid, {}).get("places", [])} \
            | {s["id"] for lid in layers for s in self.layers.get(lid, {}).get("shapes", [])} | set(COUNTRY_CODES) \
            | {a["id"] for lid in layers for a in self.layers.get(lid, {}).get("areas", [])}
        unknown = [f for f in focus if not (f in valid_targets or known_area(f))]
        if unknown:
            self.warnings.append(f"{sid}: focus the map cannot find: {', '.join(unknown[:4])}")
            focus = [f for f in focus if f not in unknown]
        place_lookup = {p["id"]: p for lid in layers + reveal_later for p in self.layers.get(lid, {}).get("places", [])}
        shape_list = [s["id"] for lid in layers for s in self.layers.get(lid, {}).get("shapes", [])]
        shape_ids = set(shape_list)
        drawn = list(place_lookup)[:30] + shape_list[:30] + [lid for lid in layers if self.layers.get(lid, {}).get("kind") == "grid"]

        # ---- the real thing: a found building, works, port, plant or stretch of road the bit shows is drawn by its mapped
        # outline or line, and every shot of it frames that outline instead of guessing a distance around a point
        beats_in = [b for b in scene.get("beats") or [] if isinstance(b, dict)]
        pointed = list(dict.fromkeys(
            [*focus, *[t for b in beats_in for t in b.get("targets") or []],
             *[t for b in beats_in for m in b.get("moves") or [] if isinstance(m, dict) for t in [*(m.get("targets") or []), m.get("to")]],
             *[b["card"].get("anchor") for b in beats_in if isinstance(b.get("card"), dict)],
             *[t for d in scene.get("drawings") or [] if isinstance(d, dict) for t in d.get("through") or []]]))
        mapped = self.footprints()
        sites = {}
        for pid in [*[p for p in pointed if p in place_lookup], *place_lookup]:
            if pid in mapped and pid not in sites and len(sites) < 12:
                sites[pid] = mapped[pid]
        sites_layer, site_of = self.sites_layer(sites, place_lookup) if sites else (None, {})
        if sites_layer:
            commands += self._emit("layer", sites_layer)
            layers.append(sites_layer["id"])
            shape_ids |= set(site_of.values())
            valid_targets |= set(site_of.values())
        outline_km = {pid: span_km(next(s["geometry"] for s in sites_layer["shapes"] if s["id"] == oid))
                      for pid, oid in site_of.items()}

        def resolve(ref):
            """The map's ID for something the bit points at, or None when the map cannot find it."""
            raw = str(ref or "").strip()
            if raw in place_lookup or raw in shape_ids:
                return raw
            return canon(raw) if raw in valid_targets or known_area(raw) else None

        # ---- the teacher's pen: drawings appear with the bit, or with the paragraph that shows or traces them
        raw_beats = [b for b in scene.get("beats") or [] if isinstance(b, dict) and str(b.get("text", "")).strip()][:8]
        pen_layers, pen = self.pen(scene.get("drawings"), sid, resolve)
        first = {}
        for index, beat in enumerate(raw_beats):
            for m in beat.get("moves") or []:
                if isinstance(m, dict) and m.get("do") in ("show", "trace"):
                    for t in m.get("targets") or []:
                        if isinstance(t, str) and t in pen:
                            first.setdefault(pen[t]["layer"], index)
        # A band along a drawn line appears with its line.
        follows = {}
        for entry in pen.values():
            line = next((e for e in pen.values() if entry["kind"] == "band" and entry["anchors"][0] in e["elements"]), None)
            if line:
                follows.setdefault(line["layer"], []).append(entry["layer"])
                if line["layer"] in first:
                    first.setdefault(entry["layer"], first[line["layer"]])
        # The outlines appear with their places: when every outlined place waits for a later paragraph, so do they.
        if sites_layer:
            held = lambda lid: {p["id"] for p in self.layers.get(lid, {}).get("places", [])} & site_of.keys()  # noqa: E731
            for lid in reveal_later:
                if held(lid):
                    follows.setdefault(lid, []).append(sites_layer["id"])
            if not any(held(lid) for lid in layers):
                layers.remove(sites_layer["id"])
                reveal_later.append(sites_layer["id"])
        pen_later = []
        for layer in pen_layers:
            commands += self._emit("layer", layer)
            (pen_later if first.get(layer["id"], 0) > 0 else layers).append(layer["id"])
        shape_geometry = {s["id"]: s["geometry"] for lid in [*layers, *([sites_layer["id"]] if sites_layer else [])]
                          for s in self.layers.get(lid, {}).get("shapes", [])}

        def where(ref):
            """Where something is, as lines of (longitude, latitude) points (a place is a line of one point), for
            distances; None for areas, whose outlines only the browser has."""
            if ref in place_lookup:
                return [[(place_lookup[ref]["longitude"], place_lookup[ref]["latitude"])]]
            if ref in shape_geometry:
                g = shape_geometry[ref]
                parts = [[tuple(c[:2]) for c in part] for part in line_parts(g)]
                if parts:
                    return parts
                rings = [g["coordinates"][0]] if g.get("type") == "Polygon" else \
                    [max((p[0] for p in g.get("coordinates") or []), key=len)] if g.get("type") == "MultiPolygon" else []
                points = [c for ring in rings for c in ring]
                return [[(sum(c[0] for c in points) / len(points), sum(c[1] for c in points) / len(points))]] if points else None
            for entry in pen.values():
                if ref in entry["elements"] and entry["kind"] in ("line", "arrow"):
                    ends = [where(a) for a in entry["anchors"]]
                    return [[e[0][0] for e in ends]] if all(ends) else None
            return None

        # ---- companion panel (the map stays primary)
        if series:
            panel = self.chart_panel(series[0], "line" if re.match(r"^\d{4}", series[0]["points"][0]["label"] if series[0]["points"] else "") else "bar")
        elif pattern == "change" and main and main.get("frames"):
            panel = self.trend_panel(main, focus)
        elif flows:
            panel = self.chart_panel(flows[0], "bar")
        elif main and pattern in ("distribution", "concentration", "number", "establishing") and len(main["values"]) >= 4:
            ranked = sorted((k for k, v in main["values"].items() if v is not None), key=lambda k: -main["values"][k])
            beats_in = [b for b in scene.get("beats") or [] if isinstance(b, dict)]
            pointed = [t for b in beats_in for t in b.get("targets") or [] if isinstance(t, str)]
            if any(b.get("cue") == "bottom" for b in beats_in):
                pointed += ranked[-5:]
            panel = self.ranking_panel(main, focus, pointed)
        own = self.diagram_panel(scene.get("panel"), sid, valid_targets, scene.get("sources") or []) or copy.deepcopy(inherited)
        if own:
            panel = own
        spec["diagram"] = copy.deepcopy(own)
        if panel:
            commands += self._emit("component", panel)

        # ---- where the camera starts
        country = self.country
        if pattern == "establishing":
            center = (self.reference.get("mapCenter") or None)
            base_camera = camera([], scale="auto", zoom=3.0, center=center if center and len(center) == 2 else None,
                                 basemap=base_basemap or "keep", duration=900)
        elif pattern == "network" and (focus or drawn):
            base_camera = camera(focus or drawn, scale="region", basemap=base_basemap or "detailed")
        elif pattern in ("route", "value_chain") and (focus or cue_targets.get("trace")):
            base_camera = camera(focus or cue_targets["trace"], scale="region", basemap=base_basemap or "detailed")
        elif pattern == "flows":
            ends = sorted({f["to"] for d in flows for f in d["flows"][:8]} | ({country} if country else set()))
            base_camera = camera(ends, scale="auto", basemap=base_basemap or "plain")
        elif not main and (focus or drawn):
            # Frame what is drawn (the works, the dams, the city's area), not the whole country.
            base_camera = camera(focus or drawn, scale="region",
                                 basemap=base_basemap or ("detailed" if pattern in ("zoom_in", "route", "value_chain") else "keep"))
        elif main and main["kind"] == "countries":
            base_camera = camera(main_ids[:40], scale="auto", basemap=base_basemap or "plain")
        else:
            base_camera = camera([country] if country else main_ids[:40], scale="country",
                                 basemap=base_basemap or ("plain" if pattern in DATA_PATTERNS else "keep"))

        # ---- beats: one per narrated sentence, each with its map actions
        actions, beats = [], []
        counter = [0]

        def action(operation, args, trigger, target=None):
            counter[0] += 1
            item = {"id": f"{sid[:60]}-a{counter[0]}", "operation": operation, "trigger": trigger, "targetId": target, "args": args}
            actions.append(item)
            return item["id"]

        ordered = sorted(((k, v) for k, v in (main or {}).get("values", {}).items() if v is not None), key=lambda kv: -kv[1])

        broad = {i["id"] for d in places for i in d["items"] if i.get("broad") or i.get("category") in ("city", "capital", "town")}

        def close_up(ids):
            """A close view suits a physical site (a works, a dam, a pipeline), not a point standing for a city or a body."""
            return all(t not in broad if t in place_lookup else t in shape_ids for t in ids)

        revealed = set()
        # A region is named once in a lesson: the bits before this one may have named some already.
        before_id = (self.sections[-1]["id"] if self.sections else "") if previous is None else previous
        upto = next((i + 1 for i, s in enumerate(self.sections) if s["id"] == before_id), 0)
        named_regions = {m.get("target") for s in self.sections[:upto] for a in s["teachingActions"]
                         if a["operation"] == "map.teach.annotate" for m in a["args"]["annotations"] if m.get("kind") == "region"}

        def name_of(t):
            """What the map calls a place, shape or area: never its ID (the bit's own layers first, then the lesson's)."""
            found = place_lookup.get(t, {}).get("label") or next(
                (x["label"] for lid in [*layers, *reveal_later, *self.layers] for x in
                 (self.layers.get(lid, {}).get("places") or []) + (self.layers.get(lid, {}).get("shapes") or []) if x["id"] == t), None)
            return (found or area_name(t))[:80]

        def mark(kind, target, text="", to=""):
            return {"kind": kind, "target": target, "to": to, "text": text[:80], "color": "auto"}

        def moves_for(beat, index, trigger, ids):
            """A paragraph's own moves, after its cue: a shot, the pen, motion, emphasis or a measured answer."""
            out = []
            for move in [m for m in beat.get("moves") or [] if isinstance(m, dict) and m.get("do") in MOVES][:3]:
                do, text = move["do"], clip(str(move.get("text") or "").strip(), 60)
                raw = [t for t in [*(move.get("targets") or []), move.get("to")] if isinstance(t, str) and t.strip()]
                drawings = [pen[t] for t in move.get("targets") or [] if isinstance(t, str) and t in pen]
                targets = [r for r in (resolve(t) for t in move.get("targets") or [] if isinstance(t, str) and t not in pen) if r]
                to = resolve(move.get("to")) if isinstance(move.get("to"), str) and move["to"].strip() else ""
                lost = [t for t in raw if t not in pen and resolve(t) is None]
                if lost:
                    self.warnings.append(f"{sid}: a {do} move points at what the map cannot find: {', '.join(lost[:3])}")
                km = move.get("km") if isinstance(move.get("km"), (int, float)) and not isinstance(move.get("km"), bool) else None
                km = km if km is not None and math.isfinite(km) and 0.1 <= km <= 2000 else None
                cost = {"spotlight": 2, "trace": 2, "within": 2, "nearest": 2, "side_by_side": 0}.get(do, 1)
                reserve = PARAGRAPH_RESERVE * (len(raw_beats) - index - 1) + 5
                if len(ids) + len(out) + cost > BEAT_ACTIONS or len(actions) + cost + reserve > SCENE_ACTIONS:
                    self.warnings.append(f"{sid}: paragraph {index + 1} has too much on the map; left out its {do} move")
                    continue

                def reveal(layer_ids):
                    layer_ids = [*layer_ids, *[b for l in layer_ids for b in follows.get(l, [])]]
                    hidden = [l for l in layer_ids if (l in pen_later or l in reveal_later) and l not in revealed]
                    if hidden:
                        out.append(action("map.teach.reveal", {"layerIds": hidden[:6]}, trigger))
                        revealed.update(hidden)
                if do in SHOT_MOVES:
                    framed = list(dict.fromkeys([*targets, *[a for d in drawings for a in d["anchors"] if not a.startswith("pen-")]]))
                    framed = framed or focus or base_camera["targets"]
                    if do == "wide":
                        cam = camera(framed, scale="wide", basemap=base_basemap or "keep", duration=2400)
                    elif do == "medium":
                        cam = camera(framed, scale="region", basemap=base_basemap or "keep", duration=2000)
                    elif do == "close":
                        local = close_up(framed)
                        cam = camera(framed, scale="local" if local else "region", pitch=45 if local else 30,
                                     bearing=-18 if local else -10, basemap=up_close("satellite") if local else base_basemap or "keep",
                                     duration=2400)
                    elif do == "detail":
                        # The thing itself fills the view, tilted: a building, a works, a station, a stretch of road. Its
                        # mapped outline frames it; without one, the closest street view around its point.
                        physical = close_up(framed)
                        whole = physical and all(t in site_of or t in shape_ids for t in framed)
                        if not physical:
                            self.warnings.append(f"{sid}: a detail shot is for a building, works or site; "
                                                 f"{', '.join(name_of(t) for t in framed[:3])[:120]} stands for a city or area, so it is shown whole")
                        elif not whole:
                            self.warnings.append(f"{sid}: no outline is mapped for {', '.join(name_of(t) for t in framed if t not in site_of and t not in shape_ids)[:120]}; "
                                                 "its detail shot shows the streets around its point")
                        cam = camera(framed, scale="site" if whole else "local" if physical else "region",
                                     pitch=55 if physical else 30, bearing=-28 if physical else -10,
                                     basemap=up_close("satellite") if physical else base_basemap or "keep", duration=2800)
                    else:
                        cam = camera(framed, scale="region", pitch=58, bearing=-24, basemap="terrain", duration=2600)
                    out.append(action("map.navigate", {"camera": cam}, trigger))
                elif do == "show":
                    shown = [d["layer"] for d in drawings]
                    shown += [lid for lid in reveal_later if any(t in {x["id"] for x in self.layers[lid].get("places") or []} for t in targets)]
                    reveal(shown)
                elif do == "trace":
                    lines = [e for d in drawings if d["kind"] in ("line", "arrow") for e in d["elements"]]
                    lines += [t for t in targets if t in shape_geometry and line_parts(shape_geometry[t])]
                    reveal([d["layer"] for d in drawings])
                    if lines:
                        out.append(action("map.teach.trace", {"targets": lines[:4], "durationMs": 4200}, trigger))
                elif do == "travel":
                    stops = [t for t in targets][:8]
                    if len(stops) >= 2:
                        out.append(action("map.teach.travel", {"stops": stops, "label": text or str(scene.get("title") or "")[:60],
                                                               "durationMs": 5200}, trigger))
                elif do == "spotlight":
                    lit = list(dict.fromkeys([*targets, *[a for d in drawings for a in d["anchors"] if not a.startswith("pen-")]]))
                    if lit:
                        out.append(action("map.teach.spotlight", {"targets": lit[:12]}, trigger))
                        out.append(action("map.teach.highlight", {"targets": lit[:40], "componentId": None}, trigger))
                elif do in MARK_MOVES:
                    pair = do in ("arrow", "measure", "size")
                    if pair and not (targets and to):
                        self.warnings.append(f"{sid}: a {do} move needs a target and a 'to' the map can find")
                        continue
                    if do == "size" and targets[0] in place_lookup:
                        self.warnings.append(f"{sid}: a size move moves an outline (an area or shape), not a point")
                        continue
                    if do == "label":
                        marks = [mark("label", t, text if len(targets) == 1 and text else name_of(t)) for t in targets[:5]]
                    elif do == "region":
                        if targets and targets[0] in named_regions:
                            # Named again it would only caption the area; the explanation belongs in the paragraph or a card.
                            self.warnings.append(f"{sid}: {name_of(targets[0])} was already named as a region; left out its region move")
                            continue
                        named_regions.update(targets[:1])
                        marks = [mark("region", targets[0], (text or name_of(targets[0]))[:40])] if targets else []
                    elif pair:
                        marks = [mark(do, targets[0], text, to)]
                    elif do == "underline":
                        marks = [mark("underline", targets[0], text, to)] if targets else []
                    else:
                        marks = [mark(do, t, text if n == 0 else "") for n, t in enumerate(targets[:4])]
                    if marks:
                        out.append(action("map.teach.annotate", {"annotations": marks}, trigger))
                elif do == "within":
                    # From a place or a line: a found one, or one of this bit's drawn lines (a corridor along it).
                    centre = targets[0] if targets else next((d["elements"][0] for d in drawings if d["kind"] in ("line", "arrow")), None)
                    lines = where(centre) if centre else None
                    if km is None or not lines:
                        self.warnings.append(f"{sid}: a within move needs a place or line the map can measure from and a distance in km")
                        continue
                    inside = [p for p, x in place_lookup.items() if p != centre
                              and km_to_lines((x["longitude"], x["latitude"]), lines) <= km]
                    if not inside:
                        # "0 places within 30 km" says nothing; the bit's places are simply elsewhere.
                        self.warnings.append(f"{sid}: a within move found none of the bit's places within {km_text(km)} km; left out")
                        continue
                    label = (f"{text} · " if text else "") + f"{len(inside)} {'place' if len(inside) == 1 else 'places'} within {km_text(km)} km"
                    key = hashlib.sha1(json.dumps([centre, km, label]).encode()).hexdigest()[:6]
                    lid = slug(f"pen-within-{centre}"[:70] + f"-{key}", 80)
                    zone = {"id": slug(lid[:76] + "-1", 80), "anchor": centre, "radiusKm": round(km, 2), "label": label,
                            "detail": f"Everything this lesson maps within {km_text(km)} km: {len(inside)} places.", "value": len(inside)}
                    commands.extend(self._emit("layer", {"id": lid, "kind": "zones", "title": label, "unit": "km", "style": "fill",
                                                         "color": "teal", "drawn": True, "zones": [zone], "sources": [], "asOf": None}))
                    if index == 0:
                        layers.append(lid)
                    else:
                        pen_later.append(lid)
                        reveal([lid])
                    out.append(action("map.teach.highlight", {"targets": inside[:40], "componentId": None}, trigger))
                elif do == "nearest":
                    start = targets[0] if targets and (targets[0] in place_lookup or targets[0] in shape_geometry) else None
                    lines = where(start) if start else None
                    pool = [t for t in targets[1:] if t in place_lookup] or [p for p in place_lookup if p != start]
                    if not lines or not pool:
                        self.warnings.append(f"{sid}: a nearest move needs a place or line to start from and places to choose among")
                        continue
                    best = min(pool, key=lambda p: km_to_lines((place_lookup[p]["longitude"], place_lookup[p]["latitude"]), lines))
                    out.append(action("map.teach.annotate", {"annotations": [
                        mark("measure", start, text or f"Nearest: {name_of(best)}", best)]}, trigger))
                    out.append(action("map.teach.highlight", {"targets": [start, best], "componentId": None}, trigger))
                elif do == "side_by_side":
                    if comparison:
                        comparison["layout"] = "split"
                    else:
                        self.warnings.append(f"{sid}: side_by_side needs a compare bit (two datasets, or one in two years)")
            return out

        if not raw_beats:
            raise SceneError(f"Scene '{scene.get('title', sid)}' needs narration: give 2-8 beats, each a paragraph of the explanation.")
        for index, beat in enumerate(raw_beats):
            trigger = "onEnter" if index == 0 else "onNext"
            cue = beat.get("cue") if beat.get("cue") in CUES else "pause"
            targets = [t for t in beat.get("targets") or [] if isinstance(t, str) and (t in valid_targets or known_area(t))][:6]
            ids = []
            if index > 0:
                # One point at a time: the previous paragraph's labels, spotlight and cards go.
                ids.append(action("map.teach.clearTemporary", {}, trigger))
            if index == 0 and pattern == "establishing" and not kept:
                ids.append(action("map.navigate", {"camera": camera([country] if country else main_ids[:20], scale="country",
                                                                     basemap="keep", duration=2600)}, trigger))
            if cue == "overview":
                ids.append(action("map.navigate", {"camera": {**base_camera, "durationMs": 1600}}, trigger))
                if reveal_later and index > 0:
                    ids.append(action("map.teach.reveal", {"layerIds": [l for l in reveal_later if l not in revealed][:6] or reveal_later[:1]}, trigger))
                    revealed.update(reveal_later)
            elif cue in ("focus", "zoom"):
                chosen = targets or focus or (([ordered[0][0]] if ordered else []))
                if chosen:
                    physical = close_up(chosen)
                    if physical and (cue == "zoom" or pattern == "zoom_in"):
                        # Fly close: a small mapped outline (a building, a works) fills the view; a larger site is framed whole.
                        small = all(t in site_of and outline_km.get(t, SITE_KM + 1) <= SITE_KM for t in chosen)
                        cam = camera(chosen, scale="site" if small else "local", pitch=50 if small else 45,
                                     bearing=-24 if small else -18, basemap=up_close("satellite"), duration=2200)
                    elif physical:
                        # Focus on a works, a station or a port goes to it at its own size, not to the region around it.
                        cam = camera(chosen, scale="local", basemap=up_close("detailed"), duration=2200)
                    else:
                        cam = camera(chosen, scale="region", basemap=base_basemap or "keep", duration=2200)
                    ids.append(action("map.navigate", {"camera": cam}, trigger))
                    ids.append(action("map.teach.spotlight", {"targets": chosen[:12]}, trigger))
                    ids.append(action("map.teach.highlight", {"targets": chosen[:40], "componentId": None}, trigger))
            elif cue in ("top", "bottom") and ordered:
                count = max(1, min(5, len(targets) or 3))
                picked = targets or [k for k, _ in (ordered[:count] if cue == "top" else ordered[-count:])]
                unit = main.get("unit", "")
                if main["kind"] == "regions" and len(picked) <= 4:
                    ids.append(action("map.navigate", {"camera": camera(picked, scale="region", basemap="keep", duration=1800)}, trigger))
                ids.append(action("map.teach.highlight", {"targets": picked, "componentId": None}, trigger))
                ids.append(action("map.teach.annotate", {"annotations": [
                    {"kind": "circle" if i == 0 else "label", "target": k, "to": "",
                     "text": (area_name(k) + " · " + fmt(main["values"].get(k), unit))[:80], "color": "auto" if cue == "top" else "blue"}
                    for i, k in enumerate(picked[:4])]}, trigger))
                rows = {r["id"] for r in panel["rows"]} if panel and panel["kind"] == "ranking" else set()
                listed = [slug("r-" + k, 80) for k in picked if slug("r-" + k, 80) in rows]
                if listed:
                    ids.append(action("map.teach.highlight", {"targets": listed, "componentId": panel["id"]}, trigger))
            elif cue == "number":
                value, unit, label, detail = None, "", "", ""
                number = beat.get("number") or scene.get("number") or {}
                if isinstance(number, dict) and isinstance(number.get("value"), (int, float)):
                    value, unit, label = number["value"], str(number.get("unit") or "")[:40], str(number.get("label") or "")[:120]
                elif main and main.get("additive") and ordered:
                    pick = (targets or focus or [ordered[0][0]])[0]
                    total = sum(v for _, v in ordered)
                    share = 100 * main["values"].get(pick, 0) / total if total else 0
                    value, unit = round(share, 1), "%"
                    measure = main["title"].split(" by ")[0]
                    label = f"of {measure[:1].lower() + measure[1:]} comes from {area_name(pick)}"[:120]
                    detail = f"{fmt(main['values'].get(pick), main.get('unit', ''))} of {fmt(total, main.get('unit', ''))}, {main.get('period', '')}"[:160]
                    targets = targets or [pick]
                elif ordered:
                    pick = (targets or focus or [ordered[0][0]])[0]
                    value, unit = main["values"].get(pick), main.get("unit", "")
                    label = f"{area_name(pick)} · {main['title']}"[:120]
                if value is not None:
                    if targets and main and main["kind"] == "regions" and targets[0] in main["values"]:
                        # Fly to the place the number is about, tilted, so the headline scene has its own view.
                        ids.append(action("map.navigate", {"camera": camera(targets[:1], scale="region", pitch=35, bearing=-10,
                                                                             basemap="keep", duration=2200)}, trigger))
                    ids.append(action("map.teach.headline", {"value": value, "unit": unit[:40], "label": label or scene.get("title", "")[:120],
                                                              "detail": detail}, trigger, (targets or [None])[0]))
                    if targets:
                        ids.append(action("map.teach.annotate", {"annotations": [{"kind": "pulse", "target": targets[0], "to": "", "text": "", "color": "auto"}]}, trigger))
            elif cue == "change" and main and main.get("frames"):
                ids.append(action("map.teach.play", {"layerId": layers[0], "intervalMs": 1400}, trigger))
                frames = main["frames"]
                first, last = list(frames)[0], list(frames)[-1]
                gains = sorted(((k, frames[last].get(k), frames[first].get(k)) for k in frames[last]
                                if frames[first].get(k) not in (None, 0) and frames[last].get(k) is not None),
                               key=lambda x: -(x[1] / x[2]))
                # A jump of more than ten times is almost always a break in the series, not real change.
                gains = [g for g in gains if g[1] / g[2] <= 10]
                if gains:
                    k, end, start = gains[0]
                    ids.append(action("map.teach.annotate", {"annotations": [{"kind": "circle", "target": k, "to": "",
                                                                                 "text": f"{area_name(k)}: ×{end / start:.1f} since {first}"[:80],
                                                                                 "color": "good"}]}, trigger))
            elif cue == "flows" and flows:
                hidden = [l for l in reveal_later if l not in revealed and self.layers.get(l, {}).get("kind") == "links"]
                if hidden:
                    ids.append(action("map.teach.reveal", {"layerIds": hidden}, trigger))
                    revealed.update(hidden)
                top = sorted(flows[0]["flows"], key=lambda f: -(f.get("value") or 0))[:3]
                picked = targets or [f["to"] for f in top]
                ids.append(action("map.teach.highlight", {"targets": picked, "componentId": None}, trigger))
                total = flows[0].get("total")
                if top and total:
                    share = 100 * (top[0].get("value") or 0) / total
                    ids.append(action("map.teach.headline", {"value": round(share, 1), "unit": "%",
                                                              "label": f"of exports go to {area_name(top[0]['to'])}"[:120],
                                                              "detail": f"{fmt(top[0].get('value'), 'US$')} of {fmt(total, 'US$')}, {flows[0].get('period', '')}"[:160]},
                                      trigger, top[0]["to"]))
            elif cue == "trace":
                lines = targets or cue_targets.get("trace") or []
                lines = [t for t in lines if t in {s["id"] for lid in layers for s in self.layers.get(lid, {}).get("shapes", [])}]
                if lines:
                    ids.append(action("map.navigate", {"camera": camera(lines, scale="region", basemap=base_basemap or "detailed", duration=1600)}, trigger))
                    ids.append(action("map.teach.trace", {"targets": lines[:4], "durationMs": 4200}, trigger))
            elif cue == "travel":
                stops = [t for t in (targets or focus) if t in place_lookup or t in valid_targets][:8]
                if len(stops) >= 2:
                    ids.append(action("map.navigate", {"camera": camera(stops, scale="region", duration=1600)}, trigger))
                    ids.append(action("map.teach.travel", {"stops": stops, "label": str(scene.get("title") or "")[:60], "durationMs": 5200}, trigger))
            elif cue == "label":
                chosen = targets or focus
                if chosen:
                    ids.append(action("map.teach.annotate", {"annotations": [
                        {"kind": "label", "target": t, "to": "", "text": name_of(t), "color": "auto"} for t in chosen[:5]]}, trigger))
            elif cue == "compare" and comparison:
                ids.append(action("map.teach.annotate", {"annotations": [
                    {"kind": "label", "target": t, "to": "", "text": name_of(t), "color": "auto"} for t in (targets or focus)[:3]]}, trigger)
                    if (targets or focus) else action("map.teach.wait", {"durationMs": 600}, trigger))
            if any(isinstance(m, dict) and m.get("do") in SHOT_MOVES for m in (beat.get("moves") or [])[:3]):
                # The paragraph chose its own shot: the cue's camera move gives way to it.
                moved = {a["id"] for a in actions if a["id"] in ids and a["operation"] == "map.navigate"}
                ids = [i for i in ids if i not in moved]
                actions[:] = [a for a in actions if a["id"] not in moved]
            cued = set(ids)
            ids += moves_for(beat, index, trigger, ids)
            # What the paragraph's own moves do, its cue does not do again: the same action, a second journey (two tokens
            # at once), or a plain name for a feature the paragraph labels itself.
            own = [a for a in actions if a["id"] in ids and a["id"] not in cued]
            same = {(a["operation"], json.dumps(a["args"], sort_keys=True)) for a in own}
            journey = any(a["operation"] == "map.teach.travel" for a in own)
            relabelled = {m["target"] for a in own if a["operation"] == "map.teach.annotate"
                          for m in a["args"]["annotations"] if m["kind"] == "label"}
            for a in [a for a in actions if a["id"] in cued]:
                if a["operation"] == "map.teach.annotate":
                    a["args"]["annotations"] = [m for m in a["args"]["annotations"]
                                                if not (m["kind"] == "label" and m["target"] in relabelled)]
                    gone = not a["args"]["annotations"]
                else:
                    gone = (a["operation"], json.dumps(a["args"], sort_keys=True)) in same or (
                        journey and a["operation"] == "map.teach.travel")
                if gone:
                    ids.remove(a["id"])
                    actions.remove(a)
            note = self._card(beat.get("card"), valid_targets, sid)
            shown = [a["args"]["value"] for a in actions if a["id"] in ids and a["operation"] == "map.teach.headline"]
            if note and note["category"] == "stat" and any(same_figure(note["figure"], v) for v in shown):
                note = None  # the headline already shows this figure
            if note:
                ids.append(action("map.teach.annotate", {"annotations": [note]}, trigger))
            if index == 0 and not kept and not any(a["operation"] == "map.navigate" for a in actions if a["id"] in ids):
                # Every scene opens with a camera move, so the map visibly changes on entry.
                ids.insert(0, action("map.navigate", {"camera": {**base_camera, "durationMs": 1600}}, trigger))
            beats.append({"text": clip(beat["text"], 800), "actions": ids, "durationMs": beat_duration(beat["text"])})
        if not kept:
            self._default_motion(pattern, beats, actions, action, scene, focus, layers, main, place_lookup, valid_targets)
        if site_of:
            # A shot of a found building, works or port frames its mapped outline; spotlight and emphasis light it too.
            for a in actions:
                if a["operation"] == "map.navigate":
                    a["args"]["camera"] = {**a["args"]["camera"],
                                           "targets": list(dict.fromkeys(site_of.get(t, t) for t in a["args"]["camera"]["targets"]))[:40]}
                elif a["operation"] in ("map.teach.spotlight", "map.teach.highlight") and not a["args"].get("componentId"):
                    lit = a["args"]["targets"]
                    a["args"]["targets"] = list(dict.fromkeys([*lit, *[site_of[t] for t in lit if t in site_of]]))[
                        :12 if a["operation"] == "map.teach.spotlight" else 40]
            base_camera = {**base_camera, "targets": list(dict.fromkeys(site_of.get(t, t) for t in base_camera["targets"]))[:40]}
        # Layers waiting for a cue or a move that never came are shown with the first beat.
        unrevealed = [l for l in reveal_later + pen_later if l not in revealed]
        if unrevealed:
            beats[0]["actions"].append(action("map.teach.reveal", {"layerIds": unrevealed[:12]}, "onEnter"))
        # A question pauses the lesson: at most one every three scenes.
        since = next((i for i, sec in enumerate(reversed(self.sections))
                      if any(a["operation"] == "map.teach.checkpoint" for a in sec["teachingActions"])), None)
        if scene.get("check") and (since is None or since >= 2):
            cid = action("map.teach.checkpoint", {"prompt": str(scene["check"])[:300]}, "onNext")
            beats[-1]["actions"].append(cid)
        # The budgets above keep a bit within the browser's limits; if a long bit is still over, its last paragraphs
        # lose some emphasis (highlights, then marks) rather than the whole bit failing.
        operation = {a["id"]: a["operation"] for a in actions}
        for kind in ("map.teach.highlight", "map.teach.spotlight", "map.teach.annotate"):
            for b in reversed(beats):
                while len(b["actions"]) > 12 or sum(len(x["actions"]) for x in beats) > SCENE_ACTIONS:
                    drop = next((i for i in reversed(b["actions"]) if operation[i] == kind), None)
                    if drop is None:
                        break
                    b["actions"].remove(drop)
        kept_ids = {i for b in beats for i in b["actions"]}
        if len(kept_ids) < len(actions):
            self.warnings.append(f"{sid}: too much on the map; dropped {len(actions) - len(kept_ids)} highlights or marks")
            actions[:] = [a for a in actions if a["id"] in kept_ids]
        # Beat 0 actions run on entry; keep the action list in beat order.
        order = [a for b in beats for a in b["actions"]]
        actions.sort(key=lambda a: order.index(a["id"]) if a["id"] in order else len(order))

        text = " ".join(b["text"] for b in beats)
        explanation = text if len(text) <= 700 else text[:697].rsplit(" ", 1)[0] + "…"
        known_urls = self.researched(scene.get("sources"))
        unsourced = [u for u in scene.get("sources") or [] if isinstance(u, str) and u not in known_urls
                     and self.known_keys.get(self._url_key(u) if u.startswith("http") else "") is None]
        if unsourced:
            self.warnings.append(f"{sid}: sources not found in research: {', '.join(u[:80] for u in unsourced[:3])}")
        all_sets = numeric + places + flows + shapes + series
        points = []
        if ordered and pattern in ("distribution", "concentration", "number"):
            points = [f"{area_name(k)}: {fmt(v, main.get('unit', ''))}" for k, v in ordered[:3]]
        elif flows:
            points = [f"{area_name(f['to'])}: {fmt(f.get('value'), 'US$')}" for f in sorted(flows[0]["flows"], key=lambda f: -(f.get('value') or 0))[:3]]
        section = {
            "id": sid, "title": str(scene.get("title") or "Scene")[:180],
            "objective": str(scene.get("claim") or scene.get("title") or "Look at the map")[:180],
            "explanation": explanation or str(scene.get("title", ""))[:700], "detail": "",
            "sourceRefs": self._sources(all_sets, known_urls), "chapter": chapter_name(scene.get("chapter"))[:80],
            "points": [p[:200] for p in points][:6], "recap": False,
            "scene": {"id": "scene-" + sid[:70], "camera": base_camera, "layers": layers[:24], "panelId": panel["id"] if panel else None,
                      "primary": "map", "selection": {"source": None, "element": None}, "filters": [], "hiddenCategories": [],
                      "highlights": [f for f in focus if f in valid_targets][:40] if pattern != "establishing" else [],
                      "spotlight": [country] if pattern == "establishing" and country else [],
                      "annotations": [], "year": year, "layerStyles": [], "componentHighlights": None, "comparison": comparison},
            "teachingActions": actions[:40],
            "interactions": [{"event": "featureClick", "behavior": "inspectFeature", "targetIds": []}],
            "beats": beats,
        }
        step = {"id": sid, "chapter": section["chapter"], "title": section["title"], "text": section["explanation"],
                "goal": section["objective"], "detail": section["detail"], "sources": section["sourceRefs"],
                "points": section["points"], "recap": False, "layers": layers[:24], "focus": section["scene"]["highlights"],
                "fit": base_camera["targets"], "panel": section["scene"]["panelId"], "callouts": [], "spotlight": section["scene"]["spotlight"],
                "marks": [], "basemap": base_camera["basemap"], "scale": base_camera["scale"], "view": "flat",
                # A close look at a city on the detailed map raises its buildings where heights are mapped.
                **({"buildings": True} if any(a["operation"] == "map.navigate" and a["args"]["camera"]["scale"] in ("site", "local")
                                              and a["args"]["camera"]["basemap"] == "detailed" for a in actions) else {}),
                "baseLabels": "few" if pattern in DATA_PATTERNS else "full", "compare": comparison, "reveal": False,
                "year": year, "task": None}
        canon_section(section, step)
        self.sections.append(section)
        self.steps.append(step)
        self.prune_targets(section, step)
        self.patterns[sid] = "keep" if kept else pattern
        self.specs[sid] = spec
        return commands, section

    def finish(self, title):
        """The tour as it stands: set_intelligence (scene tour) then the matching steps."""
        if self.sections:
            self.sections[-1]["recap"] = len(self.sections) > 2
            self.steps[-1]["recap"] = len(self.sections) > 2
        intelligence = {"version": 1, "registry": {"features": [], "datasets": [], "networks": []},
                        "tour": {"version": 1, "id": slug(title or "lesson", 70) or "lesson", "title": (title or "Lesson")[:180],
                                 "sections": copy.deepcopy(self.sections)},
                        "filters": [], "isolated": [], "layerGroups": [], "bookmarks": [], "detailLevel": "overview", "primary": "map"}
        return [{"type": "set_intelligence", "intelligence": intelligence},
                {"type": "set_tour", "steps": copy.deepcopy(self.steps)}]
