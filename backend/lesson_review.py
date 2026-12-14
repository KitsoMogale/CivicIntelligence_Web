"""Review what changes on the map, independently of narration length or topic."""
from collections import Counter
import json


def map_scene_report(doc):
    steps = doc["tour"]["steps"]
    scopes, close_studies = [], set()
    for step in steps:
        targets = step["fit"] or step["focus"] or [c["anchor"] for c in step["callouts"]]
        scopes.append((tuple(sorted(set(targets))), step["scale"], step.get("year", "")))
        if step["scale"] in ("region", "local") and 1 <= len(set(targets)) <= 2 and all(len(t) != 2 for t in targets):
            close_studies.add(tuple(sorted(set(targets))))
    return {
        "steps": len(steps),
        "distinctFrames": len(set(scopes)),
        "closeStudies": len(close_studies),
        "mostRepeatedFrame": max(Counter(scopes).values(), default=0),
        "pointedSteps": sum(bool(s["marks"] or s["callouts"] or any(len(r) != 2 for r in s["spotlight"])) for s in steps),
    }


def review_map_scenes(doc, depth):
    steps = doc["tour"]["steps"]
    if depth == "quick" or len(steps) < 3:
        return []
    notes = []
    # A useful diagram/chart is a distinct visual even when the map stays still.
    visuals = [json.dumps({key: s.get(key) for key in ("layers", "panel", "fit", "focus", "year", "spotlight", "marks", "callouts", "compare")}, sort_keys=True) for s in steps]
    if max(Counter(visuals).values(), default=0) > max(2, len(steps) // 2):
        notes.append("Most steps repeat the same map frame and visible evidence. Make each visual serve its section's learning goal: "
                     "reveal relevant data, explain a connection, highlight an example or open a useful diagram/chart. Keep the map still when that helps; do not add arbitrary movement.")
    data_layers = {l['id'] for l in doc['layers'] if l['kind'] == 'grid' or l['kind'] == 'areas' and l['style'] not in ('highlight', 'outline')}
    supported = sum(bool(s['panel'] or data_layers.intersection(s['layers']) or s['marks'] or s['callouts'] or any(len(r) != 2 for r in s['spotlight'])) for s in steps)
    if supported < (len(steps) + 1) // 2:
        notes.append("A country spotlight alone does not explain the idea. Show relevant evidence through a useful map cue, data layer or diagram/chart. "
                     "Use a few clear labels instead of filling the map with facility names.")
    return notes
