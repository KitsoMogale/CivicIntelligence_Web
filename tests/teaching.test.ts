import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { teachingContract } from "../lib/teaching-contract";
import { headlineText } from "../lib/headline";
import {
  emphasisIds,
  emptyTeachingDocument,
  framingIds,
  newTeachingComponent,
  reduceTeaching,
  teachingDocumentSchema,
  visibleLayers,
  type TeachingComponent,
} from "../lib/teaching";
import { useTeaching } from "../lib/teaching-store";
import {
  isChain,
  layoutChain,
  layoutLayers,
  layoutTree,
} from "../lib/diagram-layout";
import { splitFollowups } from "../lib/followups";
import { chapters, stepSeconds } from "../components/TourBar";
import {
  DIVERGING,
  distanceKm,
  placeSpots,
  pointInGeometry,
  bearing,
  categoryColors,
  circlePolygon,
  divergingColor,
  shortNumber,
  geometryAnchor,
  heatColor,
  HEAT,
} from "../lib/map-geometry";

const src = {
  title: "Census",
  url: "https://example.org/census",
  date: "2019",
};
const osm = {
  title: "OSM",
  url: "https://www.openstreetmap.org/node/1",
  date: null,
};
const heat = {
  id: "people",
  kind: "areas",
  title: "People per county",
  style: "heat",
  unit: "people",
  areas: [
    {
      id: "ke-area-3334e6308f208c14",
      label: "Baringo",
      detail: "",
      value: 666763,
      category: "",
    },
    {
      id: "TZ",
      label: "Tanzania",
      detail: "Neighbour",
      value: null,
      category: "",
    },
  ],
  sources: [src],
  asOf: "2019 census",
};
const cities = {
  id: "cities",
  kind: "places",
  title: "Cities",
  unit: "",
  places: [
    {
      id: "nairobi",
      label: "Nairobi",
      detail: "Capital",
      longitude: 36.82,
      latitude: -1.29,
      precision: "approximate",
      category: "capital",
      value: null,
      sourceUrl: osm.url,
    },
  ],
  sources: [osm],
  asOf: null,
};
const notes = {
  id: "notes",
  kind: "notes",
  title: "Key ideas",
  notes: [
    {
      id: "n1",
      anchor: "nairobi",
      title: "Capital",
      text: "Seat of government.",
    },
  ],
  sources: [],
  asOf: null,
};
function structure(): TeachingComponent {
  const c = newTeachingComponent("hierarchy");
  return {
    ...c,
    id: "government",
    nodes: [
      { id: "president", label: "President", detail: "", mapRef: "nairobi" },
      {
        id: "county",
        label: "County governments",
        detail: "",
        mapRef: "ke-area-3334e6308f208c14",
      },
    ],
    edges: [
      {
        id: "e1",
        source: "president",
        target: "county",
        label: "",
        value: null,
      },
    ],
  };
}
function lesson() {
  return reduceTeaching(emptyTeachingDocument, [
    { type: "set_layer", layer: heat },
    { type: "set_layer", layer: cities },
    { type: "set_layer", layer: notes },
    { type: "upsert_component", component: structure() },
    {
      type: "set_tour",
      steps: [
        {
          id: "where",
          title: "Where",
          text: "Kenya.",
          layers: ["cities"],
          focus: ["nairobi"],
          fit: ["KE"],
          panel: null,
          points: [],
          callouts: [],
          spotlight: [],
          basemap: "keep",
          scale: "auto",
        },
        {
          id: "people",
          title: "People",
          text: "Counties.",
          layers: ["people", "cities", "notes"],
          focus: [],
          fit: [],
          panel: "government",
          points: [],
          callouts: [],
          spotlight: [],
          basemap: "keep",
          scale: "auto",
        },
      ],
    },
  ]);
}

test("a lesson is map layers, docked panels and a tour that reveals them step by step", () => {
  const doc = lesson();
  assert.equal(doc.tour.current, 0);
  assert.deepEqual(
    visibleLayers(doc).map((l) => l.id),
    ["cities"],
  );
  assert.deepEqual(framingIds(doc), ["KE"]);
  const second = reduceTeaching(doc, [{ type: "go_to_step", index: 1 }]);
  assert.deepEqual(
    visibleLayers(second).map((l) => l.id),
    ["people", "cities", "notes"],
  );
  // With no fit or focus, the step frames what it shows.
  assert.deepEqual(framingIds(second), [
    "ke-area-3334e6308f208c14",
    "TZ",
    "nairobi",
  ]);
  const everything = reduceTeaching(doc, [{ type: "go_to_step", index: -1 }]);
  assert.equal(visibleLayers(everything).length, 3);
  // The learner can switch a layer off.
  const hidden = reduceTeaching(everything, [
    { type: "toggle_layer", id: "people", visible: false },
  ]);
  assert.deepEqual(
    visibleLayers(hidden).map((l) => l.id),
    ["cities", "notes"],
  );
  // A panel item linked to the map frames that spot.
  const focused = reduceTeaching(doc, [
    { type: "focus_map", ids: ["ke-area-3334e6308f208c14"] },
  ]);
  assert.deepEqual(framingIds(focused), ["ke-area-3334e6308f208c14"]);
  assert.ok(focused.focus.version > doc.focus.version);
});

test("lessons can only point at things that exist", () => {
  const doc = lesson();
  const fails = (commands: unknown[]) =>
    assert.throws(() => reduceTeaching(doc, commands));
  fails([
    {
      type: "set_tour",
      steps: [
        {
          id: "x",
          title: "X",
          text: "",
          layers: ["missing"],
          focus: [],
          fit: [],
          panel: null,
          points: [],
          callouts: [],
          spotlight: [],
          basemap: "keep",
          scale: "auto",
        },
      ],
    },
  ]);
  fails([
    {
      type: "set_tour",
      steps: [
        {
          id: "x",
          title: "X",
          text: "",
          layers: [],
          focus: ["atlantis"],
          fit: [],
          panel: null,
          points: [],
          callouts: [],
          spotlight: [],
          basemap: "keep",
          scale: "auto",
        },
      ],
    },
  ]);
  fails([
    {
      type: "set_tour",
      steps: [
        {
          id: "x",
          title: "X",
          text: "",
          layers: [],
          focus: [],
          fit: [],
          panel: "missing",
          points: [],
          callouts: [],
          spotlight: [],
          basemap: "keep",
          scale: "auto",
        },
      ],
    },
  ]);
  fails([{ type: "set_layer", layer: { ...cities, sources: [] } }]);
  fails([
    {
      type: "set_layer",
      layer: {
        ...notes,
        notes: [{ id: "n", anchor: "nowhere", title: "T", text: "" }],
      },
    },
  ]);
  fails([
    {
      type: "set_layer",
      layer: {
        id: "trade",
        kind: "links",
        title: "Trade",
        unit: "",
        sources: [],
        asOf: null,
        links: [
          {
            id: "l",
            from: "nairobi",
            to: "mombasa",
            label: "",
            detail: "",
            value: null,
            physical: false,
            via: [],
            directed: false,
          },
        ],
      },
    },
  ]);
  fails([
    {
      type: "upsert_component",
      component: {
        ...structure(),
        nodes: [{ id: "p", label: "P", detail: "", mapRef: "<b>" }],
        edges: [],
      },
    },
  ]);
  fails([
    {
      type: "set_layer",
      layer: {
        ...heat,
        areas: [
          { id: "<script>", label: "x", detail: "", value: null, category: "" },
        ],
      },
    },
  ]);
  // Removing a layer keeps the tour pointing at real layers.
  const removed = reduceTeaching(doc, [{ type: "remove_layer", id: "people" }]);
  assert.deepEqual(removed.tour.steps[1].layers, ["cities", "notes"]);
  const cleared = reduceTeaching(doc, [{ type: "clear_board" }]);
  assert.equal(
    cleared.layers.length +
      cleared.components.length +
      cleared.tour.steps.length,
    0,
  );
});

test("touring, selecting and switching layers are not undo steps; an AI lesson is one", () => {
  useTeaching.setState({
    document: structuredClone(emptyTeachingDocument),
    revision: 0,
    past: [],
    future: [],
  });
  const s = useTeaching.getState();
  s.applyAI([
    { type: "set_layer", layer: cities },
    { type: "set_layer", layer: heat },
    {
      type: "set_tour",
      steps: [
        {
          id: "a",
          title: "A",
          text: "",
          layers: ["cities"],
          focus: [],
          fit: [],
          panel: null,
          points: [],
          callouts: [],
          spotlight: [],
          basemap: "keep",
          scale: "auto",
        },
      ],
    },
  ]);
  const revision = useTeaching.getState().revision;
  // The only part shows cities; "Show everything" brings every layer back.
  assert.deepEqual(useTeaching.getState().document.hidden, ["people"]);
  s.apply([{ type: "go_to_step", index: -1 }]);
  assert.deepEqual(
    visibleLayers(useTeaching.getState().document).map((l) => l.id),
    ["cities", "people"],
  );
  s.apply([{ type: "select", source: "cities", element: "nairobi" }]);
  s.apply([{ type: "toggle_layer", id: "people", visible: false }]);
  assert.deepEqual(
    visibleLayers(useTeaching.getState().document).map((l) => l.id),
    ["cities"],
  );
  assert.equal(useTeaching.getState().revision, revision);
  assert.equal(useTeaching.getState().past.length, 1);
  // A follow-up applies on top of what the learner is looking at.
  s.applyAI([{ type: "set_layer", layer: notes }]);
  assert.equal(useTeaching.getState().document.selection.element, "nairobi");
  assert.equal(useTeaching.getState().document.layers.length, 3);
  s.undo();
  assert.equal(useTeaching.getState().document.layers.length, 2);
  s.undo();
  assert.equal(useTeaching.getState().document.layers.length, 0);
  s.redo();
  assert.equal(useTeaching.getState().document.layers.length, 2);
  // A batch that no longer fits fails as a whole.
  assert.throws(() =>
    s.applyAI([
      { type: "set_layer", layer: notes },
      { type: "remove_layer", id: "missing" },
    ]),
  );
  assert.equal(useTeaching.getState().document.layers.length, 2);
});

test("map colours and anchors are predictable", () => {
  const range = { min: 0, max: 100 };
  assert.equal(heatColor(0, range), HEAT[0]);
  assert.equal(heatColor(100, range), HEAT.at(-1));
  assert.equal(heatColor(null, range), "#56615f");
  const colors = categoryColors(["Party A", "Party B", "Party A", ""]);
  assert.equal(colors.size, 2);
  assert.notEqual(colors.get("Party A"), colors.get("Party B"));
  const square = {
    type: "Polygon" as const,
    coordinates: [
      [
        [0, 0],
        [2, 0],
        [2, 2],
        [0, 2],
        [0, 0],
      ],
    ],
  };
  assert.deepEqual(geometryAnchor(square), [1, 1]);
  // Saved lessons are validated when they load.
  assert.throws(() =>
    teachingDocumentSchema.parse({
      ...emptyTeachingDocument,
      layers: [{ id: "x" }],
    }),
  );
});

test("process steps follow their edges instead of a fixed grid", () => {
  const steps = ["bill", "first", "committee", "second", "assent"];
  const placed = layoutLayers(
    steps.map((id) => ({ id, label: id })),
    [
      ...steps.slice(1).map((id, i) => ({ source: steps[i], target: id })),
      { source: "assent", target: "committee" }, // a loop back
    ],
  );
  const at = Object.fromEntries(placed.map((p) => [p.id, p]));
  for (let i = 1; i < steps.length; i++) {
    const before = at[steps[i - 1]],
      after = at[steps[i]];
    // Read down a column, then on to the next column.
    assert.ok(
      after.x > before.x || (after.x === before.x && after.y > before.y),
      steps[i] + " follows its step",
    );
  }
  // A hierarchy puts siblings side by side on one level.
  const tree = layoutLayers(
    ["root", "a", "b", "c"].map((id) => ({ id, label: id })),
    ["a", "b", "c"].map((id) => ({ source: "root", target: id })),
  );
  const level = tree.filter((p) => p.id !== "root").map((p) => p.y);
  assert.equal(new Set(level).size, 1);
  assert.equal(new Set(tree.map((p) => p.x + "," + p.y)).size, 4);
});
test("a short chain in a docked panel reads as one column; a long one continues in columns", () => {
  const chain = (n: number) => {
    const ids = Array.from({ length: n }, (_, i) => "step" + i);
    return layoutLayers(
      ids.map((id) => ({ id, label: id })),
      ids.slice(1).map((id, i) => ({ source: ids[i], target: id })),
      0.85,
    );
  };
  assert.equal(new Set(chain(4).map((p) => p.x)).size, 1);
  assert.ok(new Set(chain(9).map((p) => p.x)).size > 1);
});
test("a docked chain of steps is one column of wide boxes, in order", () => {
  const ids = ["a", "b", "c", "d"];
  const nodes = ids.map((id) => ({ id, label: id + " with a short role" }));
  const edges = [
    { source: "c", target: "d" },
    { source: "a", target: "b" },
    { source: "b", target: "c" },
  ];
  assert.ok(isChain(nodes, edges));
  const placed = layoutChain(nodes, edges);
  assert.deepEqual(
    placed.map((p) => p.id),
    ids,
  );
  assert.equal(new Set(placed.map((p) => p.x)).size, 1);
  for (let i = 1; i < placed.length; i++)
    assert.ok(placed[i].y > placed[i - 1].y + placed[i - 1].height);
  // A branch or a loop is not a chain.
  assert.equal(isChain(nodes, [...edges, { source: "a", target: "c" }]), false);
  assert.equal(
    isChain(nodes, [
      { source: "a", target: "b" },
      { source: "b", target: "a" },
      { source: "c", target: "d" },
    ]),
    false,
  );
});
test("FastAPI receives the same generated contract as the browser", () => {
  const contract = JSON.parse(
    readFileSync("backend/canvas-contract.json", "utf8"),
  );
  assert.deepEqual(contract, teachingContract());
});
test("a reply's next questions become buttons and leave the explanation", () => {
  const { body, questions } = splitFollowups(
    "Kenya has 47 counties.\n\n**Next questions:**\n- What do county governors do?\n- How is money shared?\n* [Who elects senators?](https://example.org)\n- A fourth one",
  );
  assert.equal(body, "Kenya has 47 counties.");
  assert.deepEqual(questions, [
    "What do county governors do?",
    "How is money shared?",
    "Who elects senators?",
  ]);
  assert.deepEqual(splitFollowups("No list here.").questions, []);
});
test("a structure in a narrow panel is an outline with children under their parent", () => {
  const tree = layoutTree(
    ["exec", "president", "cabinet", "courts", "supreme"].map((id) => ({
      id,
      label: id,
    })),
    [
      { source: "exec", target: "president" },
      { source: "exec", target: "cabinet" },
      { source: "courts", target: "supreme" },
    ],
  );
  assert.deepEqual(
    tree.map((p) => p.id),
    ["exec", "president", "cabinet", "courts", "supreme"],
  );
  const at = Object.fromEntries(tree.map((p) => [p.id, p]));
  assert.ok(at.president.x > at.exec.x && at.courts.x === at.exec.x);
  assert.ok(tree.every((p, i) => !i || p.y > tree[i - 1].y));
});
test("tour steps carry checked callouts, a spotlight and new map tools", () => {
  const doc = lesson();
  const step = {
    id: "detail",
    title: "Detail",
    text: "",
    layers: ["cities"],
    focus: [],
    fit: [],
    panel: null,
    points: ["Nairobi is the capital"],
    callouts: [{ anchor: "nairobi", title: "Nairobi", text: "Capital." }],
    spotlight: ["KE"],
    basemap: "terrain" as const,
    scale: "local" as const,
  };
  const toured = reduceTeaching(doc, [{ type: "set_tour", steps: [step] }]);
  assert.deepEqual([...emphasisIds(toured)], ["nairobi"]);
  assert.throws(() =>
    reduceTeaching(doc, [
      {
        type: "set_tour",
        steps: [
          { ...step, callouts: [{ anchor: "nowhere", title: "X", text: "" }] },
        ],
      },
    ]),
  );
  assert.throws(() =>
    reduceTeaching(doc, [
      { type: "set_tour", steps: [{ ...step, spotlight: ["kenya"] }] },
    ]),
  );
  const zones = {
    id: "zones",
    kind: "zones",
    title: "Around Nairobi",
    unit: "",
    zones: [
      {
        id: "z",
        anchor: "nairobi",
        radiusKm: 50,
        label: "50 km",
        detail: "",
        value: null,
      },
    ],
    sources: [],
    asOf: null,
  };
  const route = {
    id: "rail",
    kind: "links",
    title: "Railway",
    unit: "",
    links: [
      {
        id: "sgr",
        from: "nairobi",
        to: "KE",
        label: "",
        detail: "",
        value: null,
        physical: true,
        via: ["TZ"],
        directed: true,
      },
    ],
    sources: [],
    asOf: null,
  };
  const withTools = reduceTeaching(doc, [
    { type: "set_layer", layer: zones },
    { type: "set_layer", layer: route },
  ]);
  assert.equal(withTools.layers.length, 5);
  assert.throws(() =>
    reduceTeaching(doc, [
      {
        type: "set_layer",
        layer: { ...zones, zones: [{ ...zones.zones[0], anchor: "nowhere" }] },
      },
    ]),
  );
});
test("diverging colours, zone circles, arrow bearings and short numbers", () => {
  assert.equal(divergingColor(0, 10), DIVERGING[2]);
  assert.equal(divergingColor(-10, 10), DIVERGING[0]);
  assert.equal(divergingColor(10, 10), DIVERGING[4]);
  const ring = circlePolygon([0, 0], 111.32, 4);
  assert.equal(ring.length, 5);
  assert.ok(
    Math.abs(ring[0][0] - 1) < 1e-9 &&
      Math.abs(ring[1][1] - 111.32 / 110.574) < 1e-9,
  );
  assert.equal(Math.round(bearing([0, 0], [0, 1])), 0);
  assert.equal(Math.round(bearing([0, 0], [1, 0])), 90);
  assert.equal(shortNumber(15_230_000), "15.2 m");
  assert.equal(shortNumber(2_000_000_000), "2 bn");
});
test("headline figures put a currency before the number and keep a price's cents", () => {
  // Decimal marks follow the reader's locale, so the expected numbers are formatted the same way.
  const one = (n: number) =>
    n.toLocaleString(undefined, { maximumFractionDigits: 1 });
  const cents = (n: number) =>
    n.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  assert.equal(
    headlineText(18.072, "R billion"),
    "R" + one(18.072) + " billion",
  );
  assert.equal(headlineText(3.2, "US$ billion"), "US$" + one(3.2) + " billion");
  assert.equal(headlineText(14.4e9, "US$"), "US$14.4 bn");
  assert.equal(headlineText(7.8, "R per kL"), "R" + cents(7.8) + " per kL");
  assert.equal(headlineText(165.41, "R/kL"), "R" + cents(165.41) + "/kL");
  assert.equal(headlineText(12.5, "R per m³"), "R" + cents(12.5) + " per m³");
  assert.equal(headlineText(-5.2, "R billion"), "-R" + one(5.2) + " billion");
  assert.equal(headlineText(44.79, "%"), one(44.79) + "%");
  assert.equal(headlineText(1725, "ML/day"), one(1725) + " ML/day");
  assert.equal(headlineText(120, "Rands"), one(120) + " Rands");
  // A scale run into the currency, as reports write it.
  assert.equal(headlineText(8.566, "Rbn"), "R" + one(8.566) + " bn");
  assert.equal(headlineText(450, "Rm"), "R" + one(450) + " m");
  assert.equal(headlineText(2.1, "US$bn"), "US$" + one(2.1) + " bn");
  // A large figure carries its own scale: never "bn bn" or "m million".
  assert.equal(headlineText(427184325997.3, "US$ bn"), "US$427.2 bn");
  assert.equal(headlineText(25000, "US$ million"), "US$25 bn");
  assert.equal(headlineText(62e6, "million people"), "62 m people");
  assert.equal(headlineText(4.2e9, "US$ bn per year"), "US$4.2 bn per year");
  assert.equal(headlineText(2.5e6, "m³"), "2.5 m m³");
  assert.equal(headlineText(3, "Rooms"), one(3) + " Rooms");
  // While a headline counts up, its decimals are those of the number it ends on.
  assert.equal(
    headlineText(3.3, "R per kL", 7.8),
    "R" + cents(3.3) + " per kL",
  );
  assert.equal(
    headlineText(125.5, "R per month", 250),
    "R" + one(125.5) + " per month",
  );
});
test("a tour can grow: go deeper inserts steps after one, in chapters", () => {
  const base = {
    text: "",
    layers: ["cities"],
    focus: [],
    fit: [],
    panel: null,
    points: [],
    callouts: [],
    spotlight: [],
    basemap: "keep" as const,
    scale: "auto" as const,
  };
  const doc = reduceTeaching(lesson(), [
    {
      type: "set_tour",
      steps: [
        { ...base, id: "land", title: "Land", chapter: "Land", detail: "" },
        {
          ...base,
          id: "money",
          title: "Money",
          chapter: "Economy",
          detail: "",
        },
      ],
    },
  ]);
  const deeper = reduceTeaching(doc, [
    {
      type: "extend_tour",
      after: "land",
      steps: [
        {
          ...base,
          id: "rivers",
          title: "Rivers",
          chapter: "Land",
          detail: "A longer explanation.",
        },
      ],
    },
  ]);
  assert.deepEqual(
    deeper.tour.steps.map((s) => s.id),
    ["land", "rivers", "money"],
  );
  assert.equal(deeper.tour.current, 1);
  assert.deepEqual(
    chapters(deeper.tour.steps).map((g) => [g.chapter, g.steps.length]),
    [
      ["Land", 2],
      ["Economy", 1],
    ],
  );
  assert.throws(() =>
    reduceTeaching(doc, [
      {
        type: "extend_tour",
        after: "missing",
        steps: [{ ...base, id: "x", title: "X", chapter: "", detail: "" }],
      },
    ]),
  );
  // Steps saved before chapters existed still load.
  const { chapter: _c, detail: _d, ...old } = deeper.tour.steps[0];
  assert.equal(
    teachingDocumentSchema.parse({
      ...deeper,
      tour: { steps: [old], current: 0 },
    }).tour.steps[0].chapter,
    "",
  );
  // Reading time grows with the longer explanation when it is open.
  assert.ok(
    stepSeconds(deeper.tour.steps[1], true) >=
      stepSeconds(deeper.tour.steps[1]),
  );
});
test("a new tour starts at step 1 even when the same answer extends it", () => {
  const step = (id: string) => ({
    id,
    title: id,
    text: "",
    layers: ["cities"],
    focus: [],
    fit: [],
    panel: null,
    points: [],
    callouts: [],
    spotlight: [],
    basemap: "keep" as const,
    scale: "auto" as const,
    chapter: "",
    detail: "",
  });
  const doc = reduceTeaching(lesson(), [
    { type: "set_tour", steps: [step("a"), step("b")] },
    { type: "extend_tour", after: "b", steps: [step("c")] },
  ]);
  assert.equal(doc.tour.current, 0);
  assert.equal(doc.tour.steps.length, 3);
});
test("steps can circle, point arrows at and label real places and regions", () => {
  const base = {
    id: "s",
    title: "S",
    text: "",
    chapter: "",
    detail: "",
    layers: ["cities"],
    focus: [],
    fit: [],
    panel: null,
    points: [],
    callouts: [],
    basemap: "keep" as const,
    scale: "auto" as const,
  };
  const doc = reduceTeaching(lesson(), [
    {
      type: "set_tour",
      steps: [
        {
          ...base,
          spotlight: ["ke-area-3334e6308f208c14", "nairobi"],
          marks: [
            {
              kind: "circle",
              target: "ke-area-3334e6308f208c14",
              to: "",
              text: "Baringo",
            },
            { kind: "arrow", target: "nairobi", to: "TZ", text: "Trade" },
          ],
        },
      ],
    },
  ]);
  assert.ok(
    emphasisIds(doc).has("TZ") &&
      emphasisIds(doc).has("ke-area-3334e6308f208c14"),
  );
  assert.throws(() =>
    reduceTeaching(lesson(), [
      {
        type: "set_tour",
        steps: [
          {
            ...base,
            spotlight: [],
            marks: [
              { kind: "arrow", target: "nairobi", to: "nowhere", text: "" },
            ],
          },
        ],
      },
    ]),
  );
});
test("spotlight circles never overlap: nearby places merge, places inside an area need none", () => {
  const square = {
    type: "Polygon" as const,
    coordinates: [
      [
        [36, -2],
        [38, -2],
        [38, 0],
        [36, 0],
        [36, -2],
      ],
    ],
  };
  assert.ok(
    pointInGeometry([37, -1], square) && !pointInGeometry([39, -1], square),
  );
  const spots = placeSpots(
    [
      [37, -1], // inside the area: no circle
      [40, -1],
      [40.1, -1.05], // about 12 km away: same circle
      [45, 5],
    ],
    [square],
  );
  assert.equal(spots.length, 2);
  assert.ok(spots[0].radiusKm > 25);
  assert.ok(
    distanceKm(spots[0].center, spots[1].center) >
      spots[0].radiusKm + spots[1].radiusKm,
  );
});

test("compare, true size, classes and real shapes follow the contract", async () => {
  const {
    clipToSide,
    atTrueSize,
    classColor,
    bivariateColor,
    geometryAnchor,
    geometryBounds,
  } = await import("../lib/map-geometry");
  const square = {
    type: "Polygon" as const,
    coordinates: [
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [0, 0],
      ],
    ],
  };
  // The compare swipe keeps each side of the divider.
  const west = clipToSide(square, 4, "west")!;
  const east = clipToSide(square, 4, "east")!;
  const xs = (g: typeof west) =>
    g.type === "MultiPolygon" ? g.coordinates.flat(2).map((p) => p[0]) : [];
  assert.ok(Math.max(...xs(west)) <= 4 && Math.min(...xs(east)) >= 4);
  assert.equal(clipToSide(square, -5, "west"), null);
  // A shape moved to another latitude keeps its size in km (wider on the map nearer the poles).
  const moved = atTrueSize(square, [5, 5], [5, 60])!;
  const b = geometryBounds(moved)!;
  assert.ok(b[2] - b[0] > 15 && Math.abs(b[3] - b[1] - 10) < 0.5);
  // Class breaks step the colour; two figures pick a cell of the 3 x 3 key.
  assert.equal(classColor(1, [10, 20], ["#000000", "#ffffff"]), "#000000");
  assert.equal(classColor(25, [10, 20], ["#000000", "#ffffff"]), "#ffffff");
  assert.notEqual(
    bivariateColor(1, 9, { min: 0, max: 10 }, { min: 0, max: 10 }),
    bivariateColor(9, 1, { min: 0, max: 10 }, { min: 0, max: 10 }),
  );
  // Lines anchor on the route itself.
  const line = {
    type: "LineString" as const,
    coordinates: [
      [0, 0],
      [1, 1],
      [2, 2],
    ],
  };
  assert.deepEqual(geometryAnchor(line), [1, 1]);

  const doc = lesson();
  const rail = {
    id: "rail",
    kind: "shapes",
    title: "Railway",
    unit: "",
    shapes: [
      {
        id: "sgr",
        label: "Standard gauge railway",
        detail: "",
        value: null,
        ref: "shape-1",
        geometry: line,
      },
    ],
    sources: [],
    asOf: null,
  };
  const step = { ...doc.tour.steps[0], id: "rail-step", layers: ["rail"] };
  const withRail = reduceTeaching(doc, [
    { type: "set_layer", layer: rail },
    {
      type: "set_tour",
      steps: [
        {
          ...step,
          callouts: [{ anchor: "sgr", title: "Railway", text: "" }],
          marks: [{ kind: "size", target: "KE", to: "sgr", text: "" }],
          compare: {
            left: "people",
            right: "people",
            leftYear: "",
            rightYear: "",
          },
        },
      ],
    },
  ]);
  assert.equal(withRail.tour.steps[0].callouts[0].anchor, "sgr");
  assert.throws(() =>
    reduceTeaching(withRail, [
      {
        type: "set_tour",
        steps: [
          {
            ...step,
            compare: {
              left: "rail",
              right: "people",
              leftYear: "",
              rightYear: "",
            },
          },
        ],
      },
    ]),
  );
  assert.throws(() =>
    reduceTeaching(doc, [
      { type: "set_layer", layer: { ...heat, id: "two", style: "bivariate" } },
    ]),
  );
});
