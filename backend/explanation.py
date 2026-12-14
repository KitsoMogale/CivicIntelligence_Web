"""A researched teaching script, then a storyboard, then rendering commands.

These are authored lesson artifacts, not private reasoning. They stay server-side;
only the accepted section narration and its sources are sent to the learner.
"""
import copy
import json
import re
from collections import Counter
from jsonschema import Draft202012Validator
from backend.lesson_policy import MIN_TOUR_SECTIONS, MAX_TOUR_SECTIONS, tour_section_bounds


def obj(properties):
    return {"type": "object", "properties": properties, "required": list(properties), "additionalProperties": False}


def string(maximum, minimum=1):
    return {"type": "string", "minLength": minimum, "maxLength": maximum}


def array(item, maximum, minimum=0):
    return {"type": "array", "items": item, "minItems": minimum, "maxItems": maximum}


IDENTIFIER = {"type": "string", "pattern": "^[a-zA-Z0-9_-]{1,80}$"}
SCRIPT = obj({
    "title": string(120),
    "paragraphs": array(obj({
        "id": IDENTIFIER,
        "text": string(650, 20),
        "detail": string(1600, 0),
        "sourceUrls": array(string(2000), 8, 1),
    }), MAX_TOUR_SECTIONS, MIN_TOUR_SECTIONS),
})
STORYBOARD = obj({
    "sections": array(obj({
        "id": IDENTIFIER,
        "title": string(60),
        "goal": string(180),
        "paragraphs": array(IDENTIFIER, 3, 1),
        "visualPurpose": string(300),
        "visualKind": {"type": "string", "enum": ["map", "diagram", "chart", "panel"]},
        "points": array(string(200), 3),
        "recap": {"type": "boolean"},
    }), MAX_TOUR_SECTIONS, MIN_TOUR_SECTIONS),
})
VISUAL_PLAN = obj({
    "objective": string(300),
    "sections": array(obj({
        "id": IDENTIFIER, "title": string(60), "goal": string(180),
        "visualPurpose": string(300),
        "visualKind": {"type": "string", "enum": ["map", "diagram", "chart", "panel"]},
        "dataNeeds": array(string(300), 8), "interaction": string(300, 0),
    }), MAX_TOUR_SECTIONS, MIN_TOUR_SECTIONS),
})
PLAN_LESSON = {
    "type": "function", "name": "plan_lesson", "strict": True,
    "description": "After initial research, jointly plan at least ten meaningful teaching sections and how the learner will see each idea, BEFORE writing final narration. State objective, section sequence, distinct learning goals, visual purposes, required geographic/statistical/network evidence and learner interaction. A diagram or chart can be primary. Quick lessons still need ten concise sections; standard lessons use ten to twelve; auto/in-depth lessons may expand to sixty. Do not repeat or subdivide the same idea to pad the count. Resolve missing visual data after planning, then write_explanation, plan_tour and construct the scenes. This authored outline is not private reasoning and is not displayed as research notes.",
    "parameters": VISUAL_PLAN,
}

for section_schema in (VISUAL_PLAN, STORYBOARD):
    section_schema["properties"]["sections"]["items"]["properties"]["visualPurpose"]["description"] = (
        "Name the relevant canvas object and supported control (such as layer reveal, feature annotation, diagram node highlight, filter or comparison), what the learner should notice, and why it explains this section's goal. Reuse useful objects with a different focus; avoid cosmetic movement."
    )

WRITE_EXPLANATION = {
    "type": "function", "name": "write_explanation", "strict": True,
    "description": "After research and the joint plan_lesson outline, write the ENTIRE coherent explanation in at least ten friendly sequential paragraphs, normally one per planned section, that work with the planned visuals. Each paragraph must teach a distinct idea, practical example, relationship or final synthesis; never split or repeat a sentence to reach ten. Cover the actual subject and every part of the learner's question. Explain unfamiliar words and connect cause to effect. For an economy explain industries, products, business examples, employment and skills as evidenced. Each paragraph has researched sourceUrls. Put optional technical names, figures and qualifications in detail. This does not draw anything. Rewriting invalidates the old storyboard, but keeps the joint outline. Do not include camera commands in narration.",
    "parameters": SCRIPT,
}
PLAN_TOUR = {
    "type": "function", "name": "plan_tour", "strict": True,
    "description": "After write_explanation is accepted, divide that complete script into at least ten ordered, meaningful teaching sections. Reference every paragraph exactly once, in order. Give each section one distinct learning goal and a visualPurpose: what the learner should SEE that helps explain this idea. Choose map, diagram, chart or panel according to the subject. Do not invent geography just to fill a map step. Normally use one paragraph per section; quick lessons still need ten concise sections. Titles should express ideas, not dataset or asset names. Keep points empty except for essential facts or a final three-point recap. Prepare shared objects and panels in manageable calls, then publish with map_teach presentSteps using these section IDs; the server supplies accepted narration and sources.",
    "parameters": STORYBOARD,
}

STORYBOARD_RULES = [
    "Reference every accepted paragraph ID exactly once in the given order across all sections. Do not invent or duplicate paragraph IDs.",
    "Use at least ten meaningful sections and no more sections than accepted paragraphs. Each section contains one to three consecutive paragraphs and must respect the selected lesson depth. Never split or repeat an idea to pad the count.",
    "For three or more sections, mark the final existing section recap=true and give it exactly three short takeaways. Do not append a new recap paragraph or repeat an earlier paragraph.",
    "Only the final section may be a recap.",
]


def storyboard_tool(script):
    """Restrict paragraph references to the script already accepted this turn."""
    tool = copy.deepcopy(PLAN_TOUR)
    if not script:
        return tool
    ids = [paragraph["id"] for paragraph in script["paragraphs"]]
    if len(ids) < MIN_TOUR_SECTIONS:
        raise ValueError("The accepted script must support at least ten meaningful tour sections; write the complete explanation again")
    sections = tool["parameters"]["properties"]["sections"]
    sections["maxItems"] = min(sections["maxItems"], len(ids))
    # The base contract reuses IDENTIFIER for section IDs and paragraph refs.
    # Replace this leaf instead of mutating that shared schema object.
    paragraphs = sections["items"]["properties"]["paragraphs"]
    paragraphs["items"] = {**paragraphs["items"], "enum": ids}
    tool["description"] += " Accepted paragraph order: " + json.dumps(ids) + ". " + " ".join(STORYBOARD_RULES)
    return tool


class ParagraphOrderError(ValueError):
    def __init__(self, expected, received):
        self.expected_order = expected
        self.received_order = received
        counts = Counter(received)
        self.missing = [identity for identity in expected if identity not in counts]
        self.extra = list(dict.fromkeys(identity for identity in received if identity not in expected))
        self.duplicates = [identity for identity, count in counts.items() if count > 1]
        super().__init__("Reference every script paragraph exactly once and in its original order. "
                         "Expected paragraph order: " + json.dumps(expected) + "; missing: " + json.dumps(self.missing)
                         + "; unknown: " + json.dumps(self.extra) + "; repeated: " + json.dumps(self.duplicates))


class UnresearchedSourcesError(ValueError):
    def __init__(self, urls):
        super().__init__("Every script source must have been researched. Use the returned researchedSources URLs or research the missing URLs before writing again.")
        self.urls = urls


class Explanation:
    def __init__(self):
        self.visual_plan = None
        self.script = None
        self.sections = None

    def plan_lesson(self, args, researched, depth="auto"):
        if not researched:
            raise ValueError("Research the requested subject before planning its explanation and visuals")
        Draft202012Validator(VISUAL_PLAN).validate(args)
        if len({s["id"] for s in args["sections"]}) != len(args["sections"]):
            raise ValueError("Joint plan section IDs must be unique")
        self._section_count(args["sections"], depth)
        self._distinct([section["goal"] for section in args["sections"]], "learning goals")
        self.visual_plan = copy.deepcopy(args)
        self.script = self.sections = None
        return {"ok": True, "next": "write_explanation", "minimumSections": MIN_TOUR_SECTIONS,
                "instruction": "Resolve the plan's missing visual data if necessary, then write at least ten distinct, friendly paragraphs with citations, normally one for each planned section. Keep the narrative and visuals aligned; never invent geometry or repeat ideas to satisfy an outline."}

    def write(self, args, sources, url_key, researched):
        Draft202012Validator(SCRIPT).validate(args)
        if not researched:
            raise ValueError("Research the requested subject first with web search or a data tool; source a location-only answer with a location lookup")
        paragraphs = args["paragraphs"]
        if len({p["id"] for p in paragraphs}) != len(paragraphs):
            raise ValueError("Script paragraph IDs must be unique")
        self._distinct([paragraph["text"] for paragraph in paragraphs], "script paragraphs")
        if self.visual_plan and len(paragraphs) < len(self.visual_plan["sections"]):
            raise ValueError("Write at least one meaningful paragraph for each planned section before building the tour")
        known = {url_key(url): source for url, source in sources.items()}
        draft = copy.deepcopy(args)
        missing = list(dict.fromkeys(url for p in paragraphs for url in p["sourceUrls"] if url_key(url) not in known))
        if missing:
            raise UnresearchedSourcesError(missing)
        for paragraph in draft["paragraphs"]:
            paragraph["sources"] = list({known[url_key(url)]["url"]: known[url_key(url)] for url in paragraph.pop("sourceUrls")}.values())
        self.script, self.sections = draft, None
        return {"ok": True, "next": "plan_tour", "paragraphs": [p["id"] for p in paragraphs],
                "instruction": "The full script is saved. Now section it into a storyboard; do not draw yet."}

    def plan(self, args, depth):
        if not self.script:
            raise ValueError("Write and save the complete explanation with write_explanation before planning tour sections")
        Draft202012Validator(STORYBOARD).validate(args)
        sections = copy.deepcopy(args["sections"])
        if len({s["id"] for s in sections}) != len(sections):
            raise ValueError("Tour section IDs must be unique")
        received = [p for section in sections for p in section["paragraphs"]]
        expected = [p["id"] for p in self.script["paragraphs"]]
        if received != expected:
            raise ParagraphOrderError(expected, received)
        self._section_count(sections, depth)
        self._distinct([section["goal"] for section in sections], "learning goals")
        if len(sections) >= 3 and (not sections[-1]["recap"] or len(sections[-1]["points"]) != 3):
            raise ValueError("Finish with a recap section and three short takeaways from the script")
        if any(s["recap"] for s in sections[:-1]):
            raise ValueError("Only the final section should be the recap")
        paragraphs = {p["id"]: p for p in self.script["paragraphs"]}
        for section in sections:
            selected = [paragraphs[p] for p in section.pop("paragraphs")]
            section["text"] = " ".join(p["text"] for p in selected)
            section["detail"] = "\n\n".join(p["detail"] for p in selected if p["detail"])
            if len(section["text"]) > 700 or len(section["detail"]) > 2000:
                raise ValueError("This section is too long. Split it into one idea per section and move extra detail behind Read more")
            section["sources"] = list({s["url"]: s for p in selected for s in p["sources"]}.values())
            if len(section["sources"]) > 20:
                raise ValueError("Use at most 20 sources per section")
        self.sections = sections
        return {"ok": True, "next": "canvas_commands", "sections": sections,
                "instruction": "Prepare reusable objects/layers/panels, then call map_teach presentSteps with these exact section IDs in order and complete declarative scenes, teaching actions and interactions. Narration and evidence come from the saved script. Additional targeted research is allowed. Existing canvas_commands remain compatible for layer/panel preparation."}

    @staticmethod
    def _section_count(sections, depth):
        low, high = tour_section_bounds(depth)
        if not low <= len(sections) <= high:
            raise ValueError(f"Use {low}-{high} meaningful sections for this depth, without padding")

    @staticmethod
    def _distinct(values, label):
        normalized = [" ".join(value.split()).casefold() for value in values]
        if len(set(normalized)) != len(normalized):
            raise ValueError(f"Use distinct {label}; repeated wording cannot pad the ten-section minimum")

    def bind_scene_tour(self, args):
        if not self.visual_plan or not self.sections:
            raise ValueError("Research, plan_lesson, write_explanation and plan_tour before publishing scene sections")
        bound = copy.deepcopy(args)
        sections = bound["sections"]
        if [s["id"] for s in sections] != [s["id"] for s in self.sections]:
            raise ValueError("Scene sections must match the accepted storyboard IDs and order")
        for section, saved in zip(sections, self.sections):
            for target, key in (("title", "title"), ("objective", "goal"), ("explanation", "text"), ("detail", "detail"), ("sourceRefs", "sources"), ("points", "points"), ("recap", "recap")):
                section[target] = copy.deepcopy(saved[key])
            if section["scene"]["primary"] != saved["visualKind"]:
                raise ValueError(f"Section {saved['id']}: scene.primary must match storyboard visualKind '{saved['visualKind']}', received '{section['scene']['primary']}'")
        return bound

    def bind(self, batch, document):
        """Gate new lessons before *any* mutation, including clear_board.

        View changes, restyling existing layers and scoped asset facts can remain
        immediate. A new tour always needs a new authored script/storyboard.
        """
        tours = [c for c in batch if c.get("type") in ("set_tour", "extend_tour")]
        new_content = any(c.get("type") == "clear_board" or
                          c.get("type") == "set_layer" and c.get("layer", {}).get("id") not in {l["id"] for l in document["layers"]} or
                          c.get("type") == "upsert_component" and c.get("component", {}).get("id") not in {p["id"] for p in document["components"]}
                          for c in batch)
        if not tours and not new_content:
            return batch
        if not self.sections:
            raise ValueError("Research first, then write_explanation, then plan_tour before creating a lesson. Your current map has been preserved.")
        if not tours and self.visual_plan:
            return batch
        if len(tours) != 1:
            raise ValueError("Build the planned lesson with exactly one set_tour or extend_tour in this batch")
        tour = tours[0]
        if [s.get("id") for s in tour.get("steps", [])] != [s["id"] for s in self.sections]:
            raise ValueError("Tour steps must use all saved storyboard section IDs in order. Revise plan_tour before changing the lesson structure")
        bound = copy.deepcopy(batch)
        target = next(c for c in bound if c.get("type") in ("set_tour", "extend_tour"))
        for step, section in zip(target["steps"], self.sections):
            for key in ("title", "text", "detail", "goal", "points", "sources", "recap"):
                step[key] = copy.deepcopy(section[key])
            if section["visualKind"] != "map" and not step.get("panel"):
                raise ValueError("A planned diagram, chart or explanation panel needs its panel ID in the corresponding tour step")
        return bound


def review_explanation(doc):
    """Flag cognitive overload, not a quota of tools or camera movements."""
    notes = []
    steps = doc["tour"]["steps"]
    if any(len(re.findall(r"\S+", s["text"])) > 95 or len(s["points"]) > (3 if s.get("recap") else 2) or len(s["callouts"]) > 3 for s in steps):
        notes.append("Reduce reading load: one idea, normally 2-3 friendly sentences, at most two supporting points and three brief callouts per section. Put optional technical data in detail or the click inspector; retain a three-point final recap.")
    if len(steps) >= 3 and len({s["text"].strip().lower() for s in steps}) < len(steps):
        notes.append("Some sections repeat their narration. Revise the full script and storyboard so each section teaches a new idea before the recap.")
    return notes
