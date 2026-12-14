"""A compact, executable-tool guide and checks for authored teaching scenes."""
import json
from collections import defaultdict
from pathlib import Path


from backend.map_intelligence import CONTRACT  # without compiler-only fields


def _operations(schema):
    if isinstance(schema, dict):
        operation = schema.get("properties", {}).get("operation", {}).get("const")
        if operation:
            yield operation
            # Nested section actions use a different player API. They are not
            # callable preparation operations of the surrounding grouped tool.
            return
        for value in schema.values():
            yield from _operations(value)
    elif isinstance(schema, list):
        for value in schema:
            yield from _operations(value)


TOOL_GROUPS = {name: sorted(set(_operations(schema))) for name, schema in CONTRACT["groups"].items()}

# Keep this guide in the instructions even when a forced authoring phase only
# receives its own schema. The complete operation payloads remain in the grouped
# tools during research/preparation; player actions are a separate smaller API.
VISUAL_TOOLKIT = {
    "preparationTools": TOOL_GROUPS,
    "objects": {
        "geography": "Sourced registry Point/LineString/Polygon features, their Multi variants and GeometryCollection; area/place/shape/feature/link layers; dated datasets joined by real feature IDs; physical or conceptual networks with evidenced edges.",
        "thematicMaps": "Choropleth, diverging change, category, outline, dot-density, proportional bubbles, point heatmaps, sourced population grids, and explicitly schematic directional flows. Match the requested measure, dates and units.",
        "panels": "canvas_commands upsert_component: hierarchy, flow, relationships, chart, timeline, table, comparison, stats, ranking, panel, quote, profile, glossary, quiz. Nodes/events/rows/questions can use mapRef to connect to verified geography.",
        "charts": "bar, line, pie, stacked, area, scatter, pyramid, treemap, sankey, waterfall. Use compatible axes and sourced values; a chart reports its observation year independently of map time frames.",
        "scene": "camera, layers, panelId, primary, selection, filters, hiddenCategories, highlights, spotlight, annotations, year, layerStyles, componentHighlights, comparison. Explicit section state restores locally on revisit.",
    },
    "sectionControls": {
        "focusDiagram": "scene.componentHighlights=[{componentId,ids:[node/edge/row/event/question IDs]}]; use different relevant elements as the explanation moves through a shared panel. Geographic IDs belong in scene.highlights, not panel node IDs.",
        "frameAndSelect": "scene.camera.targets/bounds/scale/basemap; scene.selection={source:layer/panel ID,element:existing item ID}. Camera movement supports an explanation; zoom changes alone are not a new teaching visual.",
        "directAttention": "scene.highlights and spotlight point to verified places/areas/features. scene.annotations use circle, arrow, label, bracket, underline, cross, pulse, measure, size or pointer. Keep marks few and readable.",
        "showEvidence": "scene.layers chooses the visible evidence, layerStyles sets opacity/color, filters selects registered feature attributes, hiddenCategories hides categories, year chooses an available layer frame. Split/swipe/small-map comparison uses compatible areas layers and real dates; their cameras and selections stay synchronized.",
        "progression": "Use teachingActions with onEnter/onNext to reveal a connection or focus a diagram node after its explanation. featureClick runActions/onClick needs a matching targetId. Checkpoints ask a concrete observation after the learner has seen the evidence.",
    },
    "playerActions": {
        "map.navigate": "{camera}",
        "map.teach.reveal": "{layerIds}; start these layers hidden from the scene, then reveal at the relevant moment",
        "map.teach.annotate": "{annotations}",
        "map.teach.spotlight": "{targets}",
        "map.teach.highlight": "{targets,componentId:null|panel ID}; panel targets are existing panel elements",
        "map.compose.filter": "{filter:{layerId,field,operator,values}} on registered attributes",
        "map.teach.showPanel": "{panelId,primary:map|diagram|chart|panel}",
        "map.teach.checkpoint": "{prompt}; a useful learner task, not a substitute for a visual",
        "map.teach.clearTemporary": "{}",
        "map.teach.wait": "{durationMs}; timing alone does not explain an idea",
        "map.teach.headline": "{value,unit,label,detail} with targetId; a big sourced number that counts up over the map",
        "map.teach.trace": "{targets,durationMs}; draw route or river lines progressively",
        "map.teach.travel": "{stops,label,durationMs}; a token travels through places in order (value chains, journeys)",
        "map.teach.play": "{layerId,intervalMs}; play an areas layer's dated frames as a time-lapse",
    },
    "teachingPatterns": [
        "Where/distribution: resolve places and appropriate boundaries, then map the actual requested measure or evidenced examples. Focus a real example and compare it to its surroundings.",
        "Structure/responsibility: reusable hierarchy or relationship graph; highlight the responsible nodes/edges per section and connect geographically located institutions to verified mapRef locations.",
        "How something works: a flow/process panel plus sourced geographic endpoints where relevant; reveal stages or highlight a path. Label conceptual links schematic; never invent actual pipe/road alignments.",
        "Quantity/change: sourced chart and corresponding thematic geography if a relevant geographic breakdown exists; shared units, meaningful comparisons, real dated frames, and clearly described gaps.",
        "Access/dependency: use geo/network computations only when valid geometry/topology/weights support the question; show the computed result and its assumptions instead of claiming proximity proves connectivity.",
        "Each section names the object, what changes, what the learner should notice and why that explains its learning goal. Reuse useful objects with different focus; never add unrelated tools or facts for variety.",
    ],
    "limits": [
        "Prepare reusable objects once, with stable IDs and researched sources, before presentSteps. Send complete declarative scenes; accepted narration and citations are supplied by the server.",
        "The operation catalogue lists registered typed calls. Check ok, limitations and required inputs in each result; do not claim a computation or display succeeded when the tool did not support the supplied data.",
        "No arbitrary scripts, invented measurements, live satellite promises, generic raster analysis or contour generation. Detailed population grids use the actual population-grid data tool and its supported coverage.",
        "Use implemented featureClick inspection/highlighting/runActions and linked panel mapRefs. Do not promise custom filterChange/mapClick handlers that the current UI does not execute.",
        "Keep the board readable: normally one primary visual, only relevant layers, short role labels and optional detail in inspectors/Read more. Avoid persistent entity-label cards and piles of annotations. Keep scenes 2D.",
    ],
}
VISUAL_TOOLKIT_INSTRUCTIONS = "\nAVAILABLE CANVAS OBJECTS AND CONTROLS (execution guide, not research evidence)\n" + json.dumps(VISUAL_TOOLKIT, separators=(",", ":"))


class SceneQualityError(ValueError):
    def __init__(self, issues):
        self.issues = issues
        super().__init__("Improve the teaching visuals before publishing: " + "; ".join(
            f"{issue['sectionId']}: {issue['message']}" for issue in issues[:3]))


def _panel_has_content(panel):
    """Match the content required by the existing panel renderers."""
    kind = panel.get("kind")
    if kind in ("hierarchy", "flow", "relationships"):
        return bool(panel.get("nodes"))
    if kind == "chart":
        chart_type, series = panel.get("chartType"), panel.get("series", [])
        if chart_type == "sankey":
            return bool(panel.get("nodes")) and any((edge.get("value") or 0) > 0 for edge in panel.get("edges", []))
        if chart_type == "scatter" and len(series) >= 2:
            x_labels = {point.get("label") for point in series[0].get("points", []) if point.get("value") is not None}
            return any(point.get("label") in x_labels and point.get("value") is not None for point in series[1].get("points", []))
        if chart_type in ("pie", "treemap"):
            series = series[:1]
        return any(point.get("value") is not None and (chart_type != "treemap" or point["value"] > 0)
                   for item in series for point in item.get("points", []))
    if kind == "timeline":
        return bool(panel.get("events"))
    if kind in ("table", "comparison", "stats", "ranking", "profile", "glossary"):
        return bool(panel.get("rows"))
    if kind == "quiz":
        return bool(panel.get("questions"))
    return bool(panel.get("text", "").strip())


def _local_targets(targets):
    return any(len(identity) != 2 for identity in targets)


def _meaningful_action(action):
    """An empty array or a pause cannot disguise an unchanged display."""
    operation, args = action.get("operation"), action.get("args", {})
    if operation == "map.teach.reveal":
        return bool(args.get("layerIds"))
    if operation == "map.teach.annotate":
        return bool(args.get("annotations"))
    if operation in ("map.teach.highlight", "map.teach.spotlight"):
        targets = args.get("targets", [])
        return bool(targets) and (bool(args.get("componentId")) or len(targets) > 1 or _local_targets(targets))
    if operation == "map.compose.filter":
        return bool(args.get("filter", {}).get("values"))
    if operation == "map.teach.showPanel":
        return bool(args.get("panelId"))
    return False


def _unordered(value):
    """Ignore ordering of set-like display lists, while preserving action order."""
    if isinstance(value, dict):
        return {key: _unordered(item) for key, item in value.items()}
    if isinstance(value, list):
        return sorted((_unordered(item) for item in value), key=lambda item: json.dumps(item, sort_keys=True))
    return value


def scene_quality_issues(tour, document):
    """Reject empty/repeated display states, not legitimate reuse of evidence."""
    issues, signatures = [], defaultdict(list)
    panels = {panel["id"]: panel for panel in document.get("components", [])}
    orientation_seen = False
    for section in tour.get("sections", []):
        scene = section.get("scene", {})
        actions = section.get("teachingActions", [])
        substantive = [action for action in actions if _meaningful_action(action)]
        camera = scene.get("camera", {})
        targets = camera.get("targets", [])
        geographic_cue = len(targets) > 1 or _local_targets(targets)
        cues = any(scene.get(key) for key in ("annotations", "filters", "comparison"))
        cues |= any(item.get("ids") for item in scene.get("componentHighlights") or [])
        cues |= _local_targets(scene.get("highlights", [])) or len(scene.get("highlights", [])) > 1
        cues |= _local_targets(scene.get("spotlight", [])) or len(scene.get("spotlight", [])) > 1
        panel_id = scene.get("panelId")
        panel = panels.get(panel_id)
        # Reference/schema problems get their precise errors from the shared engine.
        if scene.get("primary", "map") != "map" and panel is not None:
            if not _panel_has_content(panel):
                issues.append({"sectionId": section["id"], "code": "empty_panel", "requiresPreparation": True,
                               "message": "The primary panel has no teaching content. Prepare its sourced diagram/chart/content before publishing."})
        elif scene.get("primary", "map") == "map" and not (scene.get("layers") or panel_id or cues or substantive or geographic_cue):
            if not orientation_seen and targets:
                orientation_seen = True
            else:
                issues.append({"sectionId": section["id"], "code": "empty_scene", "requiresPreparation": False,
                               "message": "A country backdrop alone does not explain this idea. Show relevant evidence, a focused diagram, real feature, comparison or annotation."})
        signature = {key: scene.get(key) for key in (
            "layers", "panelId", "primary", "selection", "filters", "hiddenCategories", "highlights",
            "spotlight", "annotations", "year", "layerStyles", "componentHighlights", "comparison")}
        signature = _unordered(signature)
        signature["geographicTargets"] = sorted(targets)
        # Different action IDs, durations, zoom or narration must not disguise an
        # unchanged visual. Actual action arguments describe the local progression.
        signature["actions"] = [{"operation": action.get("operation"), "args": _unordered(action.get("args"))}
                                for action in substantive]
        signatures[json.dumps(signature, sort_keys=True)].append(section["id"])
    for section_ids in signatures.values():
        if len(section_ids) > 2:
            for section_id in section_ids[2:]:
                issues.append({"sectionId": section_id, "code": "unchanged_visual", "requiresPreparation": False,
                               "message": "This repeats an unchanged visual used in other sections. Focus the relevant existing nodes/features, reveal a relationship, filter/compare evidence or change the relevant primary visual; avoid cosmetic camera movement."})
    return issues


def validate_teaching_scenes(tour, document):
    issues = scene_quality_issues(tour, document)
    if issues:
        raise SceneQualityError(issues)


def legacy_scene_tour(document):
    """Give compatible legacy publications the same display-quality checks."""
    panels = {panel["id"]: panel for panel in document.get("components", [])}
    sections = []
    for step in document.get("tour", {}).get("steps", []):
        panel = panels.get(step.get("panel"), {})
        primary = "chart" if panel.get("kind") == "chart" else "diagram" if panel.get("kind") in ("hierarchy", "flow", "relationships") else "panel" if panel else "map"
        sections.append({"id": step["id"], "teachingActions": [], "scene": {
            "camera": {"targets": step.get("fit") or step.get("focus") or []},
            "layers": step.get("layers", []), "panelId": step.get("panel"), "primary": primary,
            "highlights": step.get("focus", []), "spotlight": step.get("spotlight", []),
            "annotations": [*step.get("marks", []), *[{"kind": "label", "target": cue["anchor"], "text": cue["title"]}
                                                      for cue in step.get("callouts", [])]],
            "year": step.get("year", ""), "comparison": step.get("compare"),
        }})
    return {"sections": sections}
