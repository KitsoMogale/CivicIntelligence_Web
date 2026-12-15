import { test } from "node:test";
import assert from "node:assert/strict";
import {
  emptyTeachingDocument,
  reduceTeaching,
  tourStepSchema,
  type TeachingCommand,
} from "../lib/teaching";
import { lessonCameraBounds } from "../lib/lesson-camera";
import { annotationSchema, type SceneTour } from "../lib/tour-schema";
import { cameraDefaults, executeTeachingAction } from "../lib/tour-runtime";

const source = {
  title: "Test locations",
  url: "https://example.org/locations",
  date: null,
};
const places = {
  id: "sites",
  kind: "places",
  title: "Test sites",
  unit: "",
  places: [
    { id: "dam", label: "A dam", longitude: 28.12, latitude: -26.88 },
    { id: "works", label: "A works", longitude: 28.0, latitude: -26.6 },
    { id: "city", label: "A city", longitude: 28.04, latitude: -26.2 },
  ].map((p) => ({
    ...p,
    detail: "Test only",
    precision: "approximate",
    category: "water",
    value: null,
    sourceUrl: source.url,
  })),
  sources: [source],
  asOf: null,
};
// The teacher's pen: an arrow through the works, and a band along it.
const arrow = {
  id: "pen-arrow",
  kind: "links",
  title: "Water pumped north",
  unit: "",
  color: "blue",
  dash: "solid",
  curved: false,
  animated: true,
  drawn: true,
  options: { width: 3.5 },
  links: [
    {
      id: "pen-arrow-1",
      from: "dam",
      to: "city",
      via: ["works"],
      label: "Water pumped north",
      detail: "Drawn by the teacher to explain the idea.",
      value: null,
      physical: false,
      directed: true,
    },
  ],
  sources: [],
  asOf: null,
};
const band = {
  id: "pen-band",
  kind: "zones",
  title: "Pipeline corridor",
  unit: "km",
  style: "fill",
  color: "teal",
  drawn: true,
  zones: [
    {
      id: "pen-band-1",
      anchor: "pen-arrow-1",
      radiusKm: 5,
      label: "Pipeline corridor · 5 km either side",
      detail: "",
      value: null,
    },
  ],
  sources: [],
  asOf: null,
};

const tour = (actions: SceneTour["sections"][number]["teachingActions"]) =>
  ({
    version: 1,
    id: "pen",
    title: "The pen",
    sections: [
      {
        id: "supply",
        title: "Where the water goes",
        objective: "Follow the water",
        explanation: "Test only.",
        detail: "",
        sourceRefs: [source],
        chapter: "Supply",
        points: [],
        recap: false,
        scene: {
          id: "supply-scene",
          camera: {
            ...cameraDefaults,
            targets: ["dam", "city"],
            scale: "wide",
          },
          layers: ["sites", "pen-band"],
          panelId: null,
          primary: "map",
          selection: { source: null, element: null },
          filters: [],
          hiddenCategories: [],
          highlights: [],
          spotlight: [],
          annotations: [],
          year: "",
          layerStyles: [],
          componentHighlights: null,
          comparison: null,
        },
        teachingActions: actions,
        interactions: [],
        beats: [
          {
            text: "Test.",
            actions: actions.map((a) => a.id),
            durationMs: 4000,
          },
        ],
      },
    ],
  }) satisfies SceneTour;

const lesson = (actions: SceneTour["sections"][number]["teachingActions"]) =>
  reduceTeaching(emptyTeachingDocument, [
    { type: "set_layer", layer: places },
    { type: "set_layer", layer: arrow },
    { type: "set_layer", layer: band },
    {
      type: "set_intelligence",
      intelligence: {
        version: 1,
        registry: { features: [], datasets: [], networks: [] },
        tour: tour(actions),
        filters: [],
        isolated: [],
        layerGroups: [],
        bookmarks: [],
        detailLevel: "overview",
        primary: "map",
      },
    },
  ] as TeachingCommand[]);

test("a paragraph can reveal and trace a drawn line, and name a region on the map", () => {
  const actions = [
    {
      id: "show",
      operation: "map.teach.reveal" as const,
      trigger: "onEnter" as const,
      targetId: null,
      args: { layerIds: ["pen-arrow"] },
    },
    {
      id: "draw",
      operation: "map.teach.trace" as const,
      trigger: "onEnter" as const,
      targetId: null,
      args: { targets: ["pen-arrow-1"], durationMs: 4200 },
    },
    {
      id: "name",
      operation: "map.teach.annotate" as const,
      trigger: "onEnter" as const,
      targetId: null,
      args: {
        annotations: [
          {
            kind: "region" as const,
            target: "za-gauteng",
            to: "",
            text: "Highveld",
            color: "auto" as const,
          },
        ],
      },
    },
  ];
  // Drawn lines and zones are targets the scene checks accept.
  const doc = lesson(actions);
  assert.equal(doc.layers.find((l) => l.id === "pen-arrow")?.kind, "links");
  let state = doc;
  for (const action of actions)
    state = executeTeachingAction(state, action).document;
  const effect = state.intelligence?.effects?.find((e) => e.kind === "trace");
  assert.deepEqual(effect && "targets" in effect && effect.targets, [
    "pen-arrow-1",
  ]);
  // An unknown target is still refused.
  assert.throws(() =>
    lesson([
      {
        id: "draw",
        operation: "map.teach.trace",
        trigger: "onEnter",
        targetId: null,
        args: { targets: ["made-up"], durationMs: 4200 },
      },
    ]),
  );
});

test("the region mark and the wide shot are part of the contract", () => {
  assert.equal(
    annotationSchema.parse({
      kind: "region",
      target: "za-gauteng",
      to: "",
      text: "Highveld",
      color: "auto",
    }).kind,
    "region",
  );
  const step = tourStepSchema.parse({
    id: "wide",
    title: "In its region",
    text: "Test",
    layers: [],
    focus: [],
    fit: ["dam"],
    panel: null,
    points: [],
    callouts: [],
    spotlight: [],
    marks: [{ kind: "region", target: "za-gauteng", to: "", text: "Highveld" }],
    basemap: "keep",
    scale: "wide",
  });
  assert.equal(step.marks[0].kind, "region");
  // A wide shot shows a site with about 300 km of its surroundings, and never goes close.
  const wide = lessonCameraBounds([28.12, -26.88, 28.12, -26.88], "wide");
  assert.ok(wide.bounds[2] - wide.bounds[0] >= 3);
  assert.ok(wide.bounds[3] - wide.bounds[1] >= 3);
  assert.equal(wide.maxZoom, 8);
  const large = lessonCameraBounds([20, -30, 30, -22], "wide");
  assert.deepEqual(large.bounds, [20, -30, 30, -22]);
});
