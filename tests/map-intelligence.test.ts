import assert from "node:assert/strict";
import test from "node:test";
import { operateMap } from "../lib/map-intelligence";
import {
  emptyTeachingDocument,
  reduceTeaching,
  validateTeachingDocument,
  newTeachingComponent,
} from "../lib/teaching";
import {
  emptyIntelligence,
  type RegisteredFeature,
  type SceneTour,
} from "../lib/tour-schema";
import {
  applyScene,
  cameraDefaults,
  executeTeachingAction,
  sectionToStep,
  validateSceneReferences,
} from "../lib/tour-runtime";
import { useTeaching } from "../lib/teaching-store";
import { exampleLessonDocument } from "../lib/example-lessons";
import {
  intelligenceGroups,
  intelligenceOperations,
} from "../lib/intelligence-tools";

const source = {
  title: "Synthetic test observations, not real infrastructure",
  url: "https://example.org/test-observations",
  date: "2026",
};
const point = (
  id: string,
  longitude: number,
  value = 1,
): RegisteredFeature => ({
  id,
  label: id,
  detail: "Synthetic test feature",
  geometry: { type: "Point", coordinates: [longitude, -26] },
  attributes: [{ name: "workers", value }],
  parentId: null,
  classification: "estimated",
  sourceRefs: [source],
});
function fixture() {
  const doc = structuredClone(emptyTeachingDocument);
  doc.intelligence = structuredClone(emptyIntelligence);
  doc.intelligence.registry.features = [
    point("hospital", 28),
    point("near", 28.1, 2),
    point("far", 28.5, 3),
    {
      id: "study-area",
      label: "Synthetic study boundary",
      detail: "Test geometry",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [27, -27],
            [29, -27],
            [29, -25],
            [27, -25],
            [27, -27],
          ],
        ],
      },
      attributes: [],
      parentId: null,
      classification: "estimated",
      sourceRefs: [source],
    },
  ];
  return doc;
}
function run(
  doc: ReturnType<typeof fixture>,
  operation: string,
  args: unknown,
) {
  const output = operateMap(doc, { operation, args });
  assert.equal(output.ok, true, output.error);
  return { output, document: reduceTeaching(doc, output.commands) };
}
function tourFixture() {
  let doc = fixture();
  doc = run(doc, "map.addLayer", {
    layer: {
      id: "facilities",
      title: "Test facilities",
      featureIds: ["hospital", "near", "far"],
      style: "auto",
      color: "teal",
      unit: "",
      valueField: null,
    },
  }).document;
  const scene = {
    id: "overview-scene",
    camera: { ...cameraDefaults, targets: ["study-area"] },
    layers: ["facilities"],
    panelId: null,
    primary: "map" as const,
    selection: { source: null, element: null },
    filters: [],
    hiddenCategories: [],
    highlights: [],
    spotlight: [],
    annotations: [],
    year: "",
    layerStyles: [],
  };
  const tour: SceneTour = {
    version: 1,
    id: "test-tour",
    title: "Synthetic local teaching test",
    sections: [
      {
        id: "overview",
        title: "Explore the study area",
        objective: "Understand the supplied points",
        explanation: "These are synthetic test observations.",
        detail: "",
        sourceRefs: [source],
        chapter: "",
        points: [],
        recap: false,
        scene,
        teachingActions: [
          {
            id: "focus-hospital",
            operation: "map.navigate",
            trigger: "onNext",
            targetId: null,
            args: {
              camera: {
                ...cameraDefaults,
                targets: ["hospital"],
                scale: "local",
              },
            },
          },
          {
            id: "pause",
            operation: "map.teach.checkpoint",
            trigger: "onNext",
            targetId: null,
            args: { prompt: "Inspect the selected point before continuing." },
          },
        ],
        interactions: [
          { event: "featureClick", behavior: "inspectFeature", targetIds: [] },
        ],
        beats: [],
      },
      {
        id: "detail",
        title: "Look closer",
        objective: "Inspect a point",
        explanation: "The selected point belongs to the supplied dataset.",
        detail: "",
        sourceRefs: [source],
        chapter: "",
        points: [],
        recap: false,
        scene: {
          ...scene,
          id: "detail-scene",
          camera: { ...cameraDefaults, targets: ["near"], scale: "local" },
          selection: { source: "facilities", element: "near" },
        },
        teachingActions: [],
        interactions: [],
        beats: [],
      },
    ],
  };
  return run(doc, "map.teach.presentSteps", { tour }).document;
}
test("the AI catalogue uses compact groups and rejects arbitrary operations", () => {
  assert.equal(Object.keys(intelligenceGroups).length, 7);
  assert.ok(Object.keys(intelligenceOperations).length > 100);
  assert.equal(
    operateMap(fixture(), {
      operation: "eval",
      args: { code: "process.exit()" },
    }).ok,
    false,
  );
});
test("grouped camera tools preserve the existing content undo history", () => {
  const output = operateMap(fixture(), {
    operation: "map.zoomTo",
    args: { zoom: 8 },
  });
  assert.equal(output.ok, true);
  assert.equal(output.commands.length, 1);
  useTeaching.setState({
    document: fixture(),
    past: [],
    future: [],
    branches: [],
  });
  useTeaching.getState().applyAI(output.commands);
  assert.equal(useTeaching.getState().past.length, 0);
  assert.equal(useTeaching.getState().document.mapView?.zoom, 8);
});
test("relative camera requests preserve the learner's actual camera and basemap", () => {
  const out = operateMap(
    fixture(),
    { operation: "map.zoomTo", args: { zoom: 9 } },
    {
      center: [28.1, -26],
      zoom: 12,
      bearing: 20,
      pitch: 35,
      basemap: "satellite",
      year: null,
    },
  );
  assert.equal(out.ok, true, out.error);
  const doc = reduceTeaching(fixture(), out.commands);
  assert.deepEqual(doc.mapView?.center, [28.1, -26]);
  assert.equal(doc.mapView?.bearing, 20);
  assert.equal(doc.mapView?.pitch, 35);
  assert.equal(doc.mapView?.basemap, "satellite");
  assert.equal(doc.mapView?.zoom, 9);
  const focused = reduceTeaching(doc, [
    { type: "focus_map", ids: ["hospital"] },
  ]);
  assert.equal(focused.mapView?.center, null);
  assert.equal(focused.mapView?.bounds, null);
  assert.equal(focused.mapView?.zoom, null);
  assert.deepEqual(focused.mapView?.targets, ["hospital"]);
  assert.equal(focused.mapView?.basemap, "satellite");
});
test("20 km proximity uses calculated geodesic distances, never a travel-time claim", () => {
  const out = operateMap(fixture(), {
    operation: "geo.withinDistance",
    args: {
      featureIds: ["near", "far"],
      otherIds: ["hospital"],
      distanceKm: 20,
    },
  });
  assert.equal(out.ok, true, out.error);
  const result = out.result as any;
  assert.equal(result.values.length, 1);
  assert.equal(result.values[0].featureId, "near");
  assert.ok(result.values[0].distance > 9 && result.values[0].distance < 11);
  assert.match(result.method, /not road distance or travel time/);
});
test("popup bindings attach details to inspected features", () => {
  let doc = fixture();
  doc = run(doc, "map.addLayer", {
    layer: {
      id: "details-layer",
      title: "Places",
      featureIds: ["hospital", "near"],
      style: "auto",
      color: "teal",
      unit: "",
      valueField: null,
    },
  }).document;
  doc = run(doc, "map.bindPopup", {
    layerId: "details-layer",
    text: "Read this explanation when selecting a point.",
  }).document;
  assert.equal(
    doc.intelligence!.registry.features.find((f) => f.id === "hospital")
      ?.detail,
    "Read this explanation when selecting a point.",
  );
});
test("dataset joins create a renderable dated choropleth with readable value fields", () => {
  let doc = fixture();
  doc = run(doc, "map.registerDataset", {
    dataset: {
      id: "province-data",
      title: "Synthetic counts",
      unit: "test units",
      definition: "Synthetic comparable observations",
      period: "2025",
      boundaryVersion: "test boundaries",
      classification: "observed",
      sourceRefs: [source],
      assumptions: [],
      rows: ["za-gauteng", "za-western-cape", "za-eastern-cape"].map(
        (featureId, i) => ({ featureId, value: i + 1, denominator: null }),
      ),
    },
  }).document;
  const mapped = run(doc, "map.createChoropleth", {
    layerId: "test-choropleth",
    datasetId: "province-data",
  }).document;
  assert.equal(mapped.layers[0].kind, "areas");
  assert.equal(mapped.layers[0].asOf, "2025");
});
test("flow-map graphics use sourced endpoints and remain explicitly schematic", () => {
  const doc = fixture();
  doc.intelligence!.registry.features.push({
    ...point("movement", 28),
    geometry: {
      type: "LineString",
      coordinates: [
        [28, -26],
        [28.1, -26],
      ],
    },
  });
  const mapped = run(doc, "map.createFlowMap", {
    layer: {
      id: "movement-layer",
      title: "Illustrated movement",
      featureIds: ["movement"],
      style: "line",
      color: "teal",
      unit: "",
      valueField: null,
    },
  }).document;
  const layer = mapped.layers[0];
  assert.equal(layer.kind, "links");
  if (layer.kind !== "links") return;
  assert.equal(layer.links[0].physical, false);
  assert.equal(layer.links[0].directed, true);
  assert.match(layer.title, /schematic/);
  assert.deepEqual(
    mapped.intelligence!.registry.features.find(
      (f) => f.id === layer.links[0].to,
    )!.geometry,
    { type: "Point", coordinates: [28.1, -26] },
  );
});
test("spatial joins aggregate actual points and retain missing numeric observations", () => {
  const { output, document } = run(fixture(), "geo.aggregateByRegion", {
    featureIds: ["hospital", "near", "far"],
    regionIds: ["study-area"],
    field: "workers",
    statistic: "sum",
    resultId: "jobs",
  });
  assert.equal((output.result as any).rows[0].value, 6);
  assert.equal(
    document.intelligence!.registry.datasets[0].classification,
    "computed",
  );
  const missing = run(fixture(), "geo.aggregateByRegion", {
    featureIds: ["near"],
    regionIds: ["study-area"],
    field: "missing",
    statistic: "mean",
    resultId: "missing-data",
  });
  assert.equal(
    missing.document.intelligence!.registry.datasets[0].rows[0].value,
    null,
  );
});
test("buffers are renderable computed features with source evidence and explicit assumptions", () => {
  const { output, document } = run(fixture(), "geo.createBuffer", {
    featureIds: ["hospital"],
    otherIds: [],
    distanceKm: 20,
    resultId: "distance-buffer",
  });
  assert.match(output.limitations!.join(), /not.*travel-time/);
  assert.equal(document.layers[0].kind, "features");
  assert.equal(
    document.intelligence!.registry.features.at(-1)!.classification,
    "computed",
  );
  assert.ok((output.result as any).area > 1200);
});
test("invalid geometry and unresolved joins fail transactionally", () => {
  const doc = fixture(),
    original = structuredClone(doc);
  const output = operateMap(doc, {
    operation: "map.addFeature",
    args: {
      feature: {
        ...point("bad", 28),
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1],
            ],
          ],
        },
      },
    },
  });
  assert.equal(output.ok, false);
  assert.deepEqual(output.commands, []);
  assert.deepEqual(doc, original);
  const joined = operateMap(doc, {
    operation: "map.registerDataset",
    args: {
      dataset: {
        id: "bad-data",
        title: "Invalid join",
        unit: "workers",
        definition: "Test",
        period: "2026",
        boundaryVersion: "test",
        classification: "observed",
        sourceRefs: [source],
        assumptions: [],
        rows: [{ featureId: "unresolved", value: 3, denominator: null }],
      },
    },
  });
  assert.equal(joined.ok, false);
  assert.match(joined.error!, /unresolved/);
});
test("change calculations preserve definitions and zero-baseline gaps", () => {
  let doc = fixture();
  const data = {
    id: "before",
    title: "Test count",
    unit: "people",
    definition: "Same test definition",
    period: "2024",
    boundaryVersion: "same-boundary",
    classification: "observed",
    sourceRefs: [source],
    assumptions: [],
    rows: [
      { featureId: "near", value: 0, denominator: 10 },
      { featureId: "far", value: 10, denominator: 20 },
    ],
  };
  doc = run(doc, "map.registerDataset", { dataset: data }).document;
  doc = run(doc, "map.registerDataset", {
    dataset: {
      ...data,
      id: "after",
      period: "2025",
      rows: [
        { featureId: "near", value: 5, denominator: 10 },
        { featureId: "far", value: 15, denominator: 20 },
      ],
    },
  }).document;
  const output = run(doc, "compare.calculateChange", {
    beforeId: "before",
    afterId: "after",
    resultId: "change",
    mode: "percent",
  });
  assert.deepEqual(
    (output.output.result as any).rows.map((r: any) => r.value),
    [null, 50],
  );
  doc.intelligence!.registry.datasets[1].definition = "Different population";
  assert.equal(
    operateMap(doc, {
      operation: "compare.calculateChange",
      args: {
        beforeId: "before",
        afterId: "after",
        resultId: "bad-change",
        mode: "absolute",
      },
    }).ok,
    false,
  );
});
test("network tracing requires topology and preserves original directions", () => {
  let doc = fixture();
  const feature = {
    ...point("pipe", 28),
    geometry: {
      type: "LineString" as const,
      coordinates: [
        [28, -26],
        [28.1, -26],
      ] as [number, number][],
    },
  };
  doc = run(doc, "map.addFeature", { feature }).document;
  const network = {
    id: "water",
    title: "Synthetic network",
    nodes: [
      { id: "a", featureId: "hospital" },
      { id: "b", featureId: "near" },
    ],
    edges: [
      {
        id: "pipe-edge",
        from: "a",
        to: "b",
        directed: true,
        kind: "physical",
        featureId: "pipe",
        weight: 600,
        weightUnit: "seconds",
        connectionType: "test supply",
        sourceRefs: [source],
      },
    ],
    sourceRefs: [source],
  };
  doc = run(doc, "network.create", { network }).document;
  const path = run(doc, "geo.calculateRoute", {
    networkId: "water",
    from: "a",
    to: "b",
    metric: "seconds",
  });
  assert.equal((path.output.result as any).cost, 600);
  assert.ok((path.output.result as any).geometry);
  const reverse = operateMap(doc, {
    operation: "geo.calculateRoute",
    args: { networkId: "water", from: "b", to: "a", metric: "seconds" },
  });
  assert.equal(reverse.ok, false);
  const upstream = run(doc, "network.traceUpstream", {
    networkId: "water",
    nodeId: "b",
  });
  assert.deepEqual((upstream.output.result as any).nodes, ["b", "a"]);
  assert.match(
    (upstream.output.result as any).semantics,
    /original edge meaning/,
  );
  const broken = {
    ...network,
    id: "broken",
    nodes: [
      { id: "a", featureId: "hospital" },
      { id: "b", featureId: "far" },
    ],
  };
  assert.equal(
    operateMap(doc, { operation: "network.create", args: { network: broken } })
      .ok,
    false,
  );
});
test("section entry, reversible actions and exact branch return are local", () => {
  const doc = tourFixture();
  validateSceneReferences(doc);
  useTeaching.setState({
    document: doc,
    past: [],
    future: [],
    branches: [],
    frame: null,
    mapRuntime: null,
  });
  const s = useTeaching.getState();
  s.apply([{ type: "go_to_step", index: 0 }]);
  s.nextAction();
  assert.deepEqual(useTeaching.getState().document.mapView!.targets, [
    "hospital",
  ]);
  s.previousAction();
  assert.deepEqual(useTeaching.getState().document.mapView!.targets, [
    "study-area",
  ]);
  s.nextAction();
  s.nextAction();
  assert.match(useTeaching.getState().checkpoint!, /Inspect/);
  useTeaching.setState({
    mapRuntime: {
      center: [28.07, -26],
      bounds: [28, -26.1, 28.2, -25.9],
      zoom: 11,
      bearing: 20,
      pitch: 0,
      basemap: "plain",
      year: null,
      hiddenCategories: [],
    },
  });
  s.beginBranch("Explain this point");
  s.apply([{ type: "go_to_step", index: 1 }]);
  assert.equal(useTeaching.getState().document.tour.current, 1);
  s.returnFromBranch();
  assert.equal(useTeaching.getState().document.tour.current, 0);
  assert.deepEqual(
    useTeaching.getState().document.mapView!.center,
    [28.07, -26],
  );
  assert.equal(useTeaching.getState().document.mapView!.zoom, 11);
  assert.equal(useTeaching.getState().branches.length, 0);
});
test("missing actions and scene references are rejected before playback", () => {
  const doc = tourFixture();
  doc.intelligence!.tour!.sections[0].scene.layers = ["missing-layer"];
  assert.throws(() => validateTeachingDocument(doc), /Scene layer missing/);
});
test("scene selection must name an element in its own layer before publication", () => {
  const doc = tourFixture();
  const tour = structuredClone(doc.intelligence!.tour!);
  // A plausible geographic ID (even one present in another source) must not
  // bypass membership validation and fail only when the learner reaches it.
  doc.intelligence!.registry.features.push(point("us-california", 28.2));
  tour.sections[1].scene.selection = { source: "facilities", element: "us-california" };
  const before = structuredClone(doc);
  const result = operateMap(doc, { operation: "map.teach.presentSteps", args: { tour } });
  assert.equal(result.ok, false);
  assert.deepEqual(result.commands, []);
  assert.deepEqual(result.validation, [{ sectionId: "detail", field: "scene.selection.element", ids: ["us-california"] }]);
  assert.deepEqual(doc, before);
});
test("canonical area selections can be reached while panel element IDs stay independent", () => {
  const doc = tourFixture();
  const california = "us-area-7ffe7ef33672e058";
  const prepared = reduceTeaching(doc, [{ type: "set_layer", layer: {
    id: "states", kind: "areas", title: "Test state boundary", style: "highlight", unit: "",
    areas: [{ id: california, label: "California", detail: "", value: null, category: "" }],
    sources: [source], asOf: null,
  }}]);
  const panel = newTeachingComponent("hierarchy");
  panel.id = "structure";
  panel.nodes = [{ id: "us-california", label: "A panel idea", detail: "", mapRef: "" }];
  prepared.components.push(panel);
  const tour = structuredClone(prepared.intelligence!.tour!);
  tour.sections[0].scene.selection = { source: panel.id, element: "us-california" };
  tour.sections[1].scene.layers = ["states"];
  tour.sections[1].scene.selection = { source: "states", element: california };
  const result = operateMap(prepared, { operation: "map.teach.presentSteps", args: { tour } });
  assert.equal(result.ok, true, result.error);
  const published = reduceTeaching(prepared, result.commands);
  assert.doesNotThrow(() => validateTeachingDocument(applyScene(published, tour.sections[0].scene)));
  assert.doesNotThrow(() => validateTeachingDocument(applyScene(published, tour.sections[1].scene)));
  assert.equal(applyScene(published, tour.sections[1].scene).selection.element, california);
});
test("a scene can focus a real population grid through the same IDs as the map camera", () => {
  const doc = tourFixture();
  const grid = exampleLessonDocument("nairobi-heatmap").layers.find(
    (l) => l.kind === "grid",
  )!;
  doc.layers.push(grid);
  const tour = structuredClone(doc.intelligence!.tour!);
  const scene = tour.sections[0].scene;
  scene.layers = [grid.id];
  scene.camera.targets = [grid.id];
  scene.spotlight = [grid.id];
  tour.sections[0].teachingActions = [];
  const result = operateMap(doc, {
    operation: "map.teach.presentSteps",
    args: { tour },
  });
  assert.equal(result.ok, true, result.error);
  const published = reduceTeaching(doc, result.commands);
  assert.doesNotThrow(() => validateTeachingDocument(published));
  assert.deepEqual(applyScene(published, scene).mapView?.targets, [grid.id]);
});
test("rejected scenes report every missing reference in one response and preserve the board", () => {
  const doc = tourFixture();
  const before = structuredClone(doc);
  const tour = structuredClone(doc.intelligence!.tour!);
  tour.sections[0].scene.camera.targets = ["invented-reservoir"];
  tour.sections[0].scene.highlights = ["invented-pipe"];
  tour.sections[1].teachingActions = [
    {
      id: "bad-spotlight",
      operation: "map.teach.spotlight",
      trigger: "onEnter",
      targetId: null,
      args: { targets: ["invented-station"] },
    },
  ];
  const result = operateMap(doc, {
    operation: "map.teach.presentSteps",
    args: { tour },
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.commands, []);
  assert.deepEqual(doc, before);
  assert.deepEqual(result.validation, [
    {
      sectionId: "overview",
      field: "scene.camera.targets",
      ids: ["invented-reservoir"],
    },
    {
      sectionId: "overview",
      field: "scene.highlights",
      ids: ["invented-pipe"],
    },
    {
      sectionId: "detail",
      field: "actions.bad-spotlight.spotlight",
      ids: ["invented-station"],
    },
  ]);
});
test("a dated chart scene starts its tour without treating its reporting date as a map frame", () => {
  const old = useTeaching.getState();
  try {
    const doc = tourFixture();
    const chart = newTeachingComponent("chart");
    chart.id = "dated-chart";
    chart.asOf = "2025";
    doc.components.push(chart);
    const section = doc.intelligence!.tour!.sections[0];
    section.scene.year = "2025";
    section.scene.layers = [];
    section.scene.panelId = chart.id;
    section.scene.primary = "chart";
    section.teachingActions = [
      {
        id: "show-chart",
        operation: "map.teach.showPanel",
        trigger: "onEnter",
        targetId: null,
        args: { panelId: chart.id, primary: "chart" },
      },
    ];
    doc.tour.steps = doc.intelligence!.tour!.sections.map(sectionToStep);
    for (const actions of [section.teachingActions, []]) {
      section.teachingActions = actions;
      useTeaching.setState({
        document: structuredClone(emptyTeachingDocument),
        past: [],
        future: [],
      });
      useTeaching.getState().applyAI([
        { type: "set_layer", layer: doc.layers[0] },
        { type: "upsert_component", component: chart },
        { type: "set_intelligence", intelligence: doc.intelligence },
        {
          type: "set_tour",
          steps: doc.tour.steps.map((s) => ({ ...s, layers: [] })),
        },
      ]);
      const accepted = useTeaching.getState().document;
      assert.equal(accepted.tour.current, 0);
      assert.equal(accepted.tour.steps.length, 2);
      assert.equal(accepted.mapView?.year, null);
      assert.equal(accepted.intelligence?.primary, "chart");
      assert.equal(accepted.intelligence?.tour?.sections[0].scene.year, "2025");
      const state = useTeaching.getState();
      state.setMapRuntime({
        center: [37, -1],
        bounds: [36, -2, 38, 0],
        zoom: 6,
        bearing: 0,
        pitch: 0,
        basemap: "plain",
        year: "2025",
        hiddenCategories: [],
      });
      assert.equal(useTeaching.getState().mapRuntime?.year, null);
      state.beginBranch("A follow-up about the chart");
      state.returnFromBranch();
      assert.doesNotThrow(() =>
        validateTeachingDocument(useTeaching.getState().document),
      );
      assert.equal(useTeaching.getState().document.mapView?.year, null);
    }
  } finally {
    useTeaching.setState(old);
  }
});
test("scene playback selects a map period only when a visible layer supplies it", () => {
  const doc = tourFixture();
  doc.layers[0].asOf = "2025";
  const scene = doc.intelligence!.tour!.sections[0].scene;
  scene.year = "2025";
  assert.equal(
    validateTeachingDocument(applyScene(doc, scene)).mapView?.year,
    "2025",
  );
  scene.year = "2099";
  assert.equal(
    validateTeachingDocument(applyScene(doc, scene)).mapView?.year,
    null,
  );
  assert.throws(
    () =>
      reduceTeaching(doc, [
        {
          type: "set_map_view",
          view: { ...cameraDefaults, year: "2099", layers: null },
        },
      ]),
    /year is unavailable/,
  );
});
