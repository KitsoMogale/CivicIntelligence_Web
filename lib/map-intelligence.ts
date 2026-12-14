import * as turf from "@turf/turf";
import type { Feature, Geometry, Point, Polygon, MultiPolygon } from "geojson";
import { intelligenceOperations } from "./intelligence-tools.ts";
import {
  emptyIntelligence,
  intelligenceSchema,
  type RegisteredFeature,
  type Intelligence,
  type MapScene,
} from "./tour-schema.ts";
import {
  applyScene,
  cameraDefaults,
  captureScene,
  inspectState,
  sectionToStep,
  SceneReferenceError,
  validateSceneReferences,
} from "./tour-runtime.ts";
import type { MapLayer, TeachingDocument } from "./teaching";

type Result = {
  ok: boolean;
  commands: unknown[];
  result?: unknown;
  error?: string;
  limitations?: string[];
  validation?: { sectionId: string; field: string; ids: string[] }[];
};
const sourceUnion = (
  sources: { url: string; title: string; date: string | null }[][],
) => [...new Map(sources.flat().map((s) => [s.url, s])).values()];
const put = <T extends { id: string }>(items: T[], item: T) => {
  const i = items.findIndex((x) => x.id === item.id);
  if (i < 0) items.push(item);
  else items[i] = item;
};
const attributes = (f: RegisteredFeature) =>
  Object.fromEntries(f.attributes.map((a) => [a.name, a.value]));
const asFeature = (f: RegisteredFeature): Feature => ({
  type: "Feature",
  id: f.id,
  geometry: f.geometry as Geometry,
  properties: { ...attributes(f), id: f.id, label: f.label },
});

export function registryFeatures(doc: TeachingDocument): RegisteredFeature[] {
  const found = new Map(
    (doc.intelligence?.registry.features ?? []).map((f) => [f.id, f]),
  );
  for (const layer of doc.layers) {
    if (layer.kind === "places")
      for (const p of layer.places)
        if (!found.has(p.id))
          found.set(p.id, {
            id: p.id,
            label: p.label,
            detail: p.detail,
            geometry: { type: "Point", coordinates: [p.longitude, p.latitude] },
            attributes: [
              { name: "value", value: p.value },
              { name: "category", value: p.category },
            ],
            parentId: null,
            classification: p.precision === "exact" ? "observed" : "estimated",
            sourceRefs: layer.sources,
          });
    if (layer.kind === "shapes")
      for (const f of layer.shapes)
        if (!found.has(f.id))
          found.set(f.id, {
            id: f.id,
            label: f.label,
            detail: f.detail,
            geometry: f.geometry,
            attributes: [{ name: "value", value: f.value }],
            parentId: null,
            classification: "observed",
            sourceRefs: layer.sources,
          });
  }
  return [...found.values()];
}

function checkGeometry(feature: RegisteredFeature) {
  const f = asFeature(feature);
  let count = 0;
  turf.coordEach(f, () => {
    if (++count > 12000) throw new Error("Feature has too many coordinates");
  });
  turf.flattenEach(f, (piece) => {
    if (
      (piece.geometry.type === "Polygon" ||
        piece.geometry.type === "MultiPolygon") &&
      !turf.booleanValid(piece)
    )
      throw new Error("Invalid polygon rings or topology");
  });
  if (
    feature.classification !== "illustrative" &&
    feature.classification !== "scenario" &&
    !feature.sourceRefs.length
  )
    throw new Error("Factual geometry requires evidence");
}
function buildGraph(
  network: Intelligence["registry"]["networks"][number],
  features: Map<string, RegisteredFeature>,
  physicalOnly = false,
) {
  const nodes = new Map(network.nodes.map((n) => [n.id, n]));
  if (
    nodes.size !== network.nodes.length ||
    new Set(network.edges.map((e) => e.id)).size !== network.edges.length
  )
    throw new Error("Duplicate network node or edge ID");
  const graph = new Map<
    string,
    { to: string; edge: (typeof network.edges)[number] }[]
  >(network.nodes.map((n) => [n.id, []]));
  for (const n of network.nodes)
    if (!features.has(n.featureId))
      throw new Error("Network node has no resolved geographic feature");
  for (const edge of network.edges) {
    if (!nodes.has(edge.from) || !nodes.has(edge.to) || edge.from === edge.to)
      throw new Error("Network endpoint is missing or identical");
    if (!edge.sourceRefs.length)
      throw new Error("Network connectivity needs evidence");
    if (edge.kind === "physical") {
      const line = features.get(edge.featureId ?? "");
      const a = features.get(nodes.get(edge.from)!.featureId)!,
        b = features.get(nodes.get(edge.to)!.featureId)!;
      if (
        !line ||
        line.geometry.type !== "LineString" ||
        a.geometry.type !== "Point" ||
        b.geometry.type !== "Point"
      )
        throw new Error(
          "A physical edge needs actual continuous LineString geometry and point junctions",
        );
      const coords = line.geometry.coordinates;
      const forward =
        turf.distance(a.geometry.coordinates, coords[0]) <= 0.05 &&
        turf.distance(b.geometry.coordinates, coords.at(-1)!) <= 0.05;
      const backward =
        turf.distance(b.geometry.coordinates, coords[0]) <= 0.05 &&
        turf.distance(a.geometry.coordinates, coords.at(-1)!) <= 0.05;
      if (!forward && !backward)
        throw new Error(
          "Physical geometry endpoints do not match recorded junctions within 50 m; connectivity cannot be inferred from proximity",
        );
      if (
        line.classification === "illustrative" ||
        line.classification === "scenario"
      )
        throw new Error(
          "Illustrative geometry cannot establish physical topology",
        );
    } else if (physicalOnly) continue;
    graph.get(edge.from)!.push({ to: edge.to, edge });
    if (!edge.directed) graph.get(edge.to)!.push({ to: edge.from, edge });
  }
  return graph;
}
function weight(
  edge: Intelligence["registry"]["networks"][number]["edges"][number],
  metric: string,
  features: Map<string, RegisteredFeature>,
) {
  if (metric === "hops") return 1;
  if (metric === "kilometres" && edge.kind === "physical" && edge.featureId)
    return turf.length(
      asFeature(features.get(edge.featureId)!) as Feature<Geometry>,
    );
  if (edge.weight === null || edge.weightUnit !== metric)
    throw new Error(
      "Every traversed edge requires a recorded weight in " + metric,
    );
  return edge.weight;
}
function shortest(
  graph: ReturnType<typeof buildGraph>,
  start: string,
  metric: string,
  features: Map<string, RegisteredFeature>,
) {
  if (!graph.has(start)) throw new Error("Network start node missing");
  const costs = new Map([...graph.keys()].map((id) => [id, Infinity]));
  costs.set(start, 0);
  const previous = new Map<string, { node: string; edge: string }>(),
    remaining = new Set(graph.keys());
  while (remaining.size) {
    let current: string | undefined,
      cost = Infinity;
    for (const id of remaining)
      if (costs.get(id)! < cost) {
        current = id;
        cost = costs.get(id)!;
      }
    if (!current) break;
    remaining.delete(current);
    for (const item of graph.get(current)!) {
      const next = cost + weight(item.edge, metric, features);
      if (next < costs.get(item.to)!) {
        costs.set(item.to, next);
        previous.set(item.to, { node: current, edge: item.edge.id });
      }
    }
  }
  return { costs, previous };
}

/** Pure, bounded engine used by the browser and the FastAPI Node adapter. */
export function operateMap(
  document: TeachingDocument,
  raw: unknown,
  runtime?: unknown,
  reference?: {
    children?: { id: string; label: string }[];
    sources?: Intelligence["registry"]["features"][number]["sourceRefs"];
    year?: string;
  },
): Result {
  try {
    if (!raw || typeof raw !== "object")
      throw new Error("Operation is required");
    const operation = (raw as { operation: string }).operation;
    const schema = intelligenceOperations[operation];
    if (!schema) throw new Error("Unsupported operation");
    const { args: a } = schema.parse(raw) as { args: any };
    const doc = structuredClone(document);
    const intel = (doc.intelligence = structuredClone(
      doc.intelligence ?? emptyIntelligence,
    ));
    const features = new Map(registryFeatures(doc).map((f) => [f.id, f]));
    const get = (id: string) => {
      const f = features.get(id);
      if (!f) throw new Error("Resolved feature missing: " + id);
      return f;
    };
    const many = (ids: string[]) => ids.map(get);
    const layer = (id: string) => {
      const l = doc.layers.find((l) => l.id === id);
      if (!l) throw new Error("Layer missing: " + id);
      return l;
    };
    const dataset = (id: string) => {
      const d = intel.registry.datasets.find((d) => d.id === id);
      if (!d) throw new Error("Dataset missing: " + id);
      return d;
    };
    const network = (id: string) => {
      const n = intel.registry.networks.find((n) => n.id === id);
      if (!n) throw new Error("Network missing: " + id);
      return n;
    };
    const commands: any[] = [];
    let result: any = { operation },
      limitations: string[] = [];
    const setLayer = (l: MapLayer) => {
      put(doc.layers, l);
      commands.push({ type: "set_layer", layer: l });
    };
    const setView = (
      view: Partial<NonNullable<TeachingDocument["mapView"]>>,
    ) => {
      const actual = runtime as import("./teaching").MapRuntime | undefined;
      const preserve =
        actual?.center &&
        !("targets" in view || "bounds" in view || "center" in view)
          ? {
              targets: [],
              bounds: null,
              center: actual.center,
              zoom: actual.zoom,
              bearing: actual.bearing,
              pitch: actual.pitch,
              basemap:
                actual.basemap === "simple"
                  ? ("plain" as const)
                  : actual.basemap,
              year: actual.year,
            }
          : {};
      doc.mapView = {
        ...cameraDefaults,
        layers: null,
        year: null,
        ...doc.mapView,
        ...preserve,
        ...view,
      };
      commands.push({ type: "set_map_view", view: doc.mapView });
    };
    const changeStep = (patch: Record<string, unknown>) => {
      const step = doc.tour.steps[doc.tour.current];
      if (!step)
        throw new Error("This teaching action needs an active tour section");
      Object.assign(step, patch);
      commands.push(
        { type: "set_tour", steps: doc.tour.steps },
        { type: "go_to_step", index: doc.tour.current },
      );
    };
    const register = (f: RegisteredFeature) => {
      checkGeometry(f);
      put(intel.registry.features, f);
      features.set(f.id, f);
    };
    const resultFeature = (
      id: string,
      geometry: Geometry,
      inputs: RegisteredFeature[],
      label: string,
      attrs: Record<string, any> = {},
    ) => {
      register({
        id,
        label,
        detail:
          "Computed from the cited input features. " + limitations.join(" "),
        geometry: geometry as RegisteredFeature["geometry"],
        attributes: Object.entries(attrs).map(([name, value]) => ({
          name,
          value,
        })),
        parentId: null,
        classification: "computed",
        sourceRefs: sourceUnion(inputs.map((f) => f.sourceRefs)),
      });
    };
    const featureLayer = (spec: any, style = spec.style): MapLayer => {
      const records = many(spec.featureIds);
      for (const f of records)
        if (!intel.registry.features.some((r) => r.id === f.id)) register(f);
      return {
        id: spec.id,
        kind: "features",
        title: spec.title,
        unit: spec.unit,
        featureIds: spec.featureIds,
        style,
        color: spec.color,
        valueField: spec.valueField,
        options: {},
        sources: sourceUnion(records.map((f) => f.sourceRefs)),
        asOf: null,
      };
    };
    const publishResult = (id: string, generated: RegisteredFeature[]) => {
      setLayer(
        featureLayer({
          id,
          title: result.title ?? "Computed result",
          unit: result.unit ?? "",
          featureIds: generated.map((f) => f.id),
          style: "auto",
          color: "teal",
          valueField: null,
        }),
      );
      commands.push({ type: "toggle_layer", id, visible: true });
      if (generated.length)
        commands.push({
          type: "focus_map",
          ids: generated.slice(0, 40).map((f) => f.id),
        });
    };
    const save = (id: string) => {
      const scene = captureScene(doc, id);
      const actual = runtime as
        | {
            center?: [number, number];
            zoom?: number;
            bearing?: number;
            pitch?: number;
          }
        | undefined;
      if (actual?.center)
        scene.camera = {
          ...scene.camera,
          targets: [],
          bounds: null,
          center: actual.center,
          zoom: actual.zoom ?? scene.camera.zoom,
          bearing: actual.bearing ?? 0,
          pitch: actual.pitch ?? 0,
        };
      put(intel.bookmarks, { id, scene });
      result.bookmarkId = id;
    };
    const restore = (id: string) => {
      const bookmark = intel.bookmarks.find((b) => b.id === id);
      if (!bookmark) throw new Error("Scene bookmark missing");
      const restored = applyScene(doc, bookmark.scene);
      Object.assign(intel, restored.intelligence);
      commands.push({ type: "select", ...restored.selection });
      for (const l of restored.layers) setLayer(l);
      for (const l of restored.layers)
        commands.push({
          type: "toggle_layer",
          id: l.id,
          visible: !restored.hidden.includes(l.id),
        });
      if (doc.tour.current >= 0)
        changeStep(restored.tour.steps[doc.tour.current]);
      setView(restored.mapView!);
    };
    if (
      [
        "map.inspectState",
        "map.getViewport",
        "map.getVisibleFeatures",
      ].includes(operation)
    ) {
      const state = inspectState(doc, runtime);
      let visible = registryFeatures(doc);
      const bounds = (runtime as { bounds?: number[] } | undefined)?.bounds;
      if (bounds)
        visible = visible.filter((f) =>
          turf.booleanIntersects(
            asFeature(f),
            turf.bboxPolygon(bounds as [number, number, number, number]),
          ),
        );
      return {
        ok: true,
        commands: [],
        result:
          operation === "map.getViewport"
            ? state.camera
            : operation === "map.getVisibleFeatures"
              ? {
                  features: visible.map((f) => ({ id: f.id, label: f.label })),
                  coverage:
                    "Registered lesson features within viewport, not every basemap object",
                }
              : state,
      };
    }
    if (operation === "map.addFeatures") {
      for (const f of a.features) register(f);
      result.objectIds = a.features.map((f: RegisteredFeature) => f.id);
    } else if (["map.addFeature", "map.updateFeature"].includes(operation)) {
      if (operation === "map.updateFeature") get(a.feature.id);
      register(a.feature);
      result.objectId = a.feature.id;
    } else if (operation === "map.removeFeature") {
      get(a.featureId);
      if (
        doc.layers.some(
          (l) => l.kind === "features" && l.featureIds.includes(a.featureId),
        ) ||
        intel.registry.networks.some(
          (n) =>
            n.nodes.some((x) => x.featureId === a.featureId) ||
            n.edges.some((e) => e.featureId === a.featureId),
        )
      )
        throw new Error(
          "Remove feature references from layers and networks first",
        );
      intel.registry.features = intel.registry.features.filter(
        (f) => f.id !== a.featureId,
      );
    } else if (
      [
        "map.addLayer",
        "map.updateLayer",
        "map.createHeatmap",
        "map.createBubbleMap",
        "map.createFlowMap",
      ].includes(operation)
    ) {
      if (operation === "map.updateLayer") layer(a.layer.id);
      const style =
        operation === "map.createHeatmap"
          ? "heat"
          : operation === "map.createBubbleMap"
            ? "bubbles"
            : operation === "map.createFlowMap"
              ? "line"
              : a.layer.style;
      if (
        ["heat", "bubbles"].includes(style) &&
        many(a.layer.featureIds).some(
          (f) => !["Point", "MultiPoint"].includes(f.geometry.type),
        )
      )
        throw new Error("Heat and bubble layers require point features");
      if (operation === "map.createFlowMap") {
        const records = many(a.layer.featureIds);
        const links = records.map((f) => {
          if (f.geometry.type !== "LineString")
            throw new Error(
              "A flow map needs a separate continuous line per illustrated movement",
            );
          const coordinates = f.geometry.coordinates;
          const ends = [coordinates[0], coordinates[coordinates.length - 1]];
          const names = ["origin", "destination"];
          const refs = ends.map((at, i) => {
            const id = f.id.slice(0, 65) + "-" + names[i];
            register({
              id,
              label: f.label + " " + names[i],
              detail: "Endpoint of the supplied flow graphic",
              geometry: { type: "Point", coordinates: at },
              attributes: [],
              parentId: null,
              classification: f.sourceRefs.length ? "computed" : "illustrative",
              sourceRefs: f.sourceRefs,
            });
            return id;
          });
          const amount = a.layer.valueField
            ? attributes(f)[a.layer.valueField]
            : null;
          return {
            id: f.id,
            from: refs[0],
            to: refs[1],
            label: f.label,
            detail:
              "Schematic movement in the supplied coordinate order; this graphic does not establish a physical route or operational flow.",
            physical: false,
            directed: true,
            via: [],
            value: typeof amount === "number" ? amount : null,
          };
        });
        setLayer({
          id: a.layer.id,
          kind: "links",
          title: a.layer.title + " (schematic)",
          unit: a.layer.unit,
          links,
          color: a.layer.color,
          dash: "dashed",
          curved: true,
          animated: true,
          options: { arrows: "end", widthByValue: !!a.layer.valueField },
          sources: sourceUnion(records.map((f) => f.sourceRefs)).slice(0, 20),
          asOf: null,
        });
      } else setLayer(featureLayer(a.layer, style));
      result.layerId = a.layer.id;
    } else if (operation === "map.removeLayer") {
      layer(a.layerId);
      commands.push({ type: "remove_layer", id: a.layerId });
    } else if (operation === "map.groupLayers") {
      a.layerIds.forEach(layer);
      put(intel.layerGroups, a);
    } else if (operation === "map.reorderLayers") {
      if (
        new Set(a.layerIds).size !== doc.layers.length ||
        a.layerIds.some((id: string) => !doc.layers.some((l) => l.id === id))
      )
        throw new Error("Reordering must include each layer exactly once");
      result.layerOrder = a.layerIds;
      intel.layerGroups = [
        { id: "display-order", title: "Display order", layerIds: a.layerIds },
        ...intel.layerGroups.filter((g) => g.id !== "display-order"),
      ];
    } else if (operation === "map.setLayerVisibility") {
      layer(a.layerId);
      commands.push({
        type: "toggle_layer",
        id: a.layerId,
        visible: a.visible,
      });
    } else if (
      ["map.setLayerOpacity", "map.setLayerStyle"].includes(operation)
    ) {
      const l = layer(a.layerId);
      setLayer({
        ...l,
        ...(a.color && "color" in l ? { color: a.color } : {}),
        options: {
          ...l.options,
          opacity: a.opacity,
          ...(a.width ? { width: a.width } : {}),
        },
      });
    } else if (operation === "map.filterLayer") {
      layer(a.filter.layerId);
      intel.filters = [
        ...intel.filters.filter(
          (f) => f.layerId !== a.filter.layerId || f.field !== a.filter.field,
        ),
        a.filter,
      ];
    } else if (operation === "map.isolateFeatures") {
      a.featureIds.forEach(get);
      intel.isolated = a.featureIds;
    } else if (
      [
        "map.highlightFeatures",
        "map.highlightBoundary",
        "map.teach.highlight",
        "map.teach.focus",
        "map.teach.spotlight",
      ].includes(operation)
    ) {
      const targets = a.featureIds ?? a.targets ?? [a.featureId];
      if (operation.endsWith("spotlight")) changeStep({ spotlight: targets });
      else commands.push({ type: "focus_map", ids: targets });
    } else if (operation === "map.clusterMarkers") {
      const l = layer(a.layerId);
      if (l.kind !== "features")
        throw new Error("Clustering uses a registered-feature point layer");
      if (many(l.featureIds).some((f) => f.geometry.type !== "Point"))
        throw new Error("Only points can be clustered");
      setLayer({ ...l, clusterRadius: a.radius });
    } else if (
      ["map.addLabels", "map.addLegend", "map.bindPopup"].includes(operation)
    ) {
      const l = layer(a.layerId);
      if (operation === "map.bindPopup") {
        if (l.kind === "features")
          for (const f of many(l.featureIds))
            register({ ...f, detail: a.text });
        else if (l.kind === "places")
          setLayer({
            ...l,
            places: l.places.map((f) => ({ ...f, detail: a.text })),
          });
        else if (l.kind === "shapes")
          setLayer({
            ...l,
            shapes: l.shapes.map((f) => ({ ...f, detail: a.text })),
          });
        else
          throw new Error("Popup details require an inspectable feature layer");
        result.detail = a.text;
      } else
        setLayer({
          ...l,
          options: {
            ...l.options,
            howToRead: a.text,
            ...(operation === "map.addLabels"
              ? {
                  labels: {
                    weight: "normal",
                    halo: true,
                    leader: false,
                    minZoom: 0,
                    bilingual: false,
                    alongLine: l.kind === "features" && l.style === "line",
                  },
                }
              : {}),
          },
        });
    } else if (
      ["map.registerDataset", "compare.showScenario"].includes(operation)
    ) {
      if (
        operation === "compare.showScenario" &&
        a.dataset.classification !== "scenario"
      )
        throw new Error("A scenario dataset must be explicitly hypothetical");
      put(intel.registry.datasets, a.dataset);
      result.datasetId = a.dataset.id;
      if (operation === "compare.showScenario") {
        const shown = operateMap(doc, {
          operation: "map.createChoropleth",
          args: { layerId: a.dataset.id + "-map", datasetId: a.dataset.id },
        });
        if (!shown.ok) return shown;
        return {
          ...shown,
          commands: [
            { type: "set_intelligence", intelligence: intel },
            ...shown.commands,
            { type: "toggle_layer", id: a.dataset.id + "-map", visible: true },
          ],
          result: {
            datasetId: a.dataset.id,
            classification: "scenario",
            assumptions: a.dataset.assumptions,
          },
        };
      }
    } else if (
      ["map.joinData", "map.createChoropleth", "map.createDotDensity"].includes(
        operation,
      )
    ) {
      const d = dataset(a.datasetId);
      const records = d.rows.map((r) => ({
        id: r.featureId,
        label: features.get(r.featureId)?.label ?? r.featureId,
        detail: d.definition,
        value: r.value,
        category: "",
        approximate: d.classification === "estimated",
      }));
      if (records.every((r) => /^(?:[A-Z]{2}|[a-z]{2}-[a-z0-9-]+)$/.test(r.id)))
        setLayer({
          id: a.layerId,
          kind: "areas",
          title:
            (d.classification === "scenario" ? "Hypothetical scenario: " : "") +
            d.title,
          unit: d.unit,
          style:
            operation === "map.createDotDensity"
              ? "dots"
              : records.filter((r) => r.value !== null).length >= 3
                ? "heat"
                : "highlight",
          color: "teal",
          palette: "greens",
          dash: "solid",
          areas: records,
          frames: [],
          breaks: [],
          labels: "values",
          hatched: [],
          borders: [],
          options: { howToRead: d.definition },
          sources: d.sourceRefs,
          asOf: d.period,
        } as any);
      else {
        for (const row of d.rows) {
          const f = get(row.featureId);
          register({
            ...f,
            attributes: [
              ...f.attributes.filter(
                (a) =>
                  ![
                    "value",
                    "measure_classification",
                    "measure_period",
                  ].includes(a.name),
              ),
              { name: "value", value: row.value },
              { name: "measure_classification", value: d.classification },
              { name: "measure_period", value: d.period },
            ],
            sourceRefs: sourceUnion([f.sourceRefs, d.sourceRefs]),
          });
        }
        const joined = featureLayer({
          id: a.layerId,
          title:
            (d.classification === "scenario" ? "Hypothetical scenario: " : "") +
            d.title,
          unit: d.unit,
          featureIds: d.rows.map((r) => r.featureId),
          style: "fill",
          color: "teal",
          valueField: "value",
        });
        setLayer({
          ...joined,
          asOf: d.period,
          sources: sourceUnion([joined.sources, d.sourceRefs]),
          options: { howToRead: d.definition },
        });
      }
      result.joined = records.length;
      result.period = d.period;
    } else if (operation === "map.setFeatureInteraction") {
      const section = intel.tour?.sections.find(
        (s) => s.id === doc.tour.steps[doc.tour.current]?.id,
      );
      if (!section) throw new Error("Active scene tour required");
      section.interactions = [
        ...section.interactions.filter((i) => i.event !== a.event),
        a,
      ];
    } else if (
      operation === "map.focusPlace" ||
      operation === "map.drillDown" ||
      operation === "map.drillUp"
    ) {
      let id = a.featureId;
      if (operation === "map.drillUp") {
        const parent = get(id).parentId;
        if (!parent) throw new Error("Parent boundary has not been resolved");
        id = parent;
      }
      if (operation === "map.drillDown") {
        const children = reference?.children?.length
          ? reference.children
          : [...features.values()]
              .filter((f) => f.parentId === id)
              .map((f) => ({ id: f.id, label: f.label }));
        if (!children.length)
          throw new Error("Load verified child divisions before drilling down");
        result.children = children;
        if (reference?.children?.length) {
          const layerId = "divisions-" + id.slice(0, 65);
          setLayer({
            id: layerId,
            kind: "areas",
            title: "Geographical divisions",
            unit: "",
            style: "outline",
            color: "teal",
            palette: "auto",
            dash: "solid",
            colors: [],
            hatched: [],
            labels: "names",
            labelSize: "small",
            breaks: [],
            second: null,
            frames: [],
            options: {},
            asOf: reference.year || null,
            sources: reference.sources ?? [],
            areas: children.map((f) => ({
              id: f.id,
              label: f.label,
              detail: "Sourced administrative reference boundary",
              value: null,
              category: "",
            })),
          } as any);
          commands.push({ type: "toggle_layer", id: layerId, visible: true });
        }
        setView({
          targets: children.length > 40 ? [id] : children.map((f) => f.id),
          scale: "region",
          center: null,
          bounds: null,
        });
      } else setView({ targets: [id], center: null, bounds: null });
    } else if (operation === "map.selectPlace")
      commands.push({ type: "select", source: null, element: a.featureId });
    else if (
      operation === "map.flyTo" ||
      operation === "compare.animateTransition"
    )
      setView(a.camera);
    else if (operation === "map.fitBounds") {
      if (a.bounds[0] >= a.bounds[2] || a.bounds[1] >= a.bounds[3])
        throw new Error("Bounds must have positive width and height");
      setView({ bounds: a.bounds, center: null, targets: [] });
    } else if (operation === "map.zoomTo") setView({ zoom: a.zoom });
    else if (operation === "map.panTo")
      setView({ center: a.center, bounds: null, targets: [] });
    else if (operation === "map.rotateTo") setView({ bearing: a.bearing });
    else if (operation === "map.setPitch") setView({ pitch: a.pitch });
    else if (operation === "map.setStyle") setView({ basemap: a.basemap });
    else if (operation === "map.setDetailLevel") {
      intel.detailLevel = a.level;
      setView({
        scale:
          a.level === "overview"
            ? "country"
            : a.level === "regional"
              ? "region"
              : "local",
        baseLabels: a.level === "local" ? "full" : "few",
      });
    } else if (
      [
        "map.saveView",
        "time.createSnapshot",
        "compare.setBaseline",
        "map.teach.saveScene",
      ].includes(operation)
    )
      save(a.bookmarkId);
    else if (["map.restoreView", "map.teach.restoreScene"].includes(operation))
      restore(a.bookmarkId);
    else if (
      operation.startsWith("network.") ||
      ["geo.calculateRoute", "geo.calculateIsochrone"].includes(operation)
    ) {
      if (operation === "network.create") {
        buildGraph(a.network, features);
        put(intel.registry.networks, a.network);
        result.networkId = a.network.id;
      } else {
        const n = network(a.networkId),
          route = operation.startsWith("geo.");
        if (operation === "network.addNode") {
          put(n.nodes, a.node);
          buildGraph(n, features);
        } else if (operation === "network.addEdge") {
          put(n.edges, a.edge);
          buildGraph(n, features);
        } else if (operation === "network.removeNode") {
          n.nodes = n.nodes.filter((x) => x.id !== a.elementId);
          n.edges = n.edges.filter(
            (e) => e.from !== a.elementId && e.to !== a.elementId,
          );
        } else if (operation === "network.removeEdge")
          n.edges = n.edges.filter((e) => e.id !== a.elementId);
        else if (operation === "network.inspectConnection") {
          const e = n.edges.find((e) => e.id === a.elementId);
          if (!e) throw new Error("Connection missing");
          result = { ...e, networkId: n.id };
        } else if (
          [
            "network.findPath",
            "network.shortestPath",
            "network.highlightPath",
            "network.comparePaths",
            "geo.calculateRoute",
            "geo.calculateIsochrone",
          ].includes(operation)
        ) {
          const graph = buildGraph(n, features, route),
            metric =
              operation === "geo.calculateIsochrone" ? "seconds" : a.metric;
          const search = shortest(graph, a.from, metric, features);
          if (operation === "geo.calculateIsochrone") {
            const reachable = [...search.costs]
              .filter(([, cost]) => cost <= a.seconds)
              .map(([id, seconds]) => ({ id, seconds }));
            result = {
              reachable,
              seconds: a.seconds,
              geometry: null,
              coverage:
                "Reachable recorded network nodes. No polygon service area is inferred.",
              sourceRefs: n.sourceRefs,
            };
            limitations.push(
              "A continuous travel-time polygon requires a configured routing engine; network-node reachability is returned instead.",
            );
          } else {
            if (!Number.isFinite(search.costs.get(a.to)))
              throw new Error("No valid path connects these nodes");
            const nodes = [a.to],
              edges: string[] = [];
            let cursor = a.to;
            while (cursor !== a.from) {
              const prev = search.previous.get(cursor)!;
              edges.unshift(prev.edge);
              nodes.unshift(prev.node);
              cursor = prev.node;
            }
            result = {
              nodes,
              edges,
              cost: search.costs.get(a.to),
              unit: metric,
              kind: route ? "physical" : "recorded-connectivity",
              sourceRefs: sourceUnion(
                n.edges
                  .filter((e) => edges.includes(e.id))
                  .map((e) => e.sourceRefs),
              ),
            };
            if (route)
              result.geometry = turf.featureCollection(
                edges.map((id) =>
                  asFeature(get(n.edges.find((e) => e.id === id)!.featureId!)),
                ),
              );
            if (operation === "network.highlightPath")
              commands.push({
                type: "focus_map",
                ids: nodes.map(
                  (id) => n.nodes.find((x) => x.id === id)!.featureId,
                ),
              });
            if (operation === "network.comparePaths") {
              result.hopPath = shortest(
                graph,
                a.from,
                "hops",
                features,
              ).costs.get(a.to);
              result.comparison =
                "Weighted route compared with minimum connection count";
            }
          }
        } else if (
          [
            "network.traceUpstream",
            "network.traceDownstream",
            "network.findConnected",
            "network.findDisconnected",
            "network.expandNode",
            "network.collapseNode",
          ].includes(operation)
        ) {
          buildGraph(n, features);
          if (!n.nodes.some((x) => x.id === a.nodeId))
            throw new Error("Node missing");
          const seen = new Set<string>([a.nodeId]),
            edges = new Set<string>(),
            pending = [a.nodeId];
          while (pending.length) {
            const id = pending.shift()!;
            for (const e of n.edges) {
              const upstream = operation === "network.traceUpstream",
                both = /Connected|Disconnected/.test(operation);
              const next =
                e.from === id && (!upstream || !e.directed || both)
                  ? e.to
                  : e.to === id && (upstream || !e.directed || both)
                    ? e.from
                    : null;
              if (next && !seen.has(next)) {
                seen.add(next);
                edges.add(e.id);
                pending.push(next);
              }
            }
          }
          const selected =
            operation === "network.findDisconnected"
              ? n.nodes.filter((x) => !seen.has(x.id)).map((x) => x.id)
              : [...seen];
          result = {
            nodes: selected,
            edges: [...edges],
            semantics:
              operation === "network.traceUpstream"
                ? "Reverse traversal of recorded directed edges; original edge meaning is preserved"
                : "Recorded graph connectivity only",
            sourceRefs: n.sourceRefs,
          };
          if (
            operation.endsWith("expandNode") ||
            operation.endsWith("collapseNode")
          )
            intel.isolated = operation.endsWith("expandNode")
              ? selected.map(
                  (id) => n.nodes.find((x) => x.id === id)!.featureId,
                )
              : [n.nodes.find((x) => x.id === a.nodeId)!.featureId];
        } else if (operation === "network.filterConnections") {
          const edges = n.edges.filter(
            (e) => e.connectionType === a.connectionType,
          );
          intel.isolated = [
            ...new Set(
              edges.flatMap((e) => [
                e.id,
                ...(e.featureId ? [e.featureId] : []),
                ...n.nodes
                  .filter((node) => node.id === e.from || node.id === e.to)
                  .map((node) => node.featureId),
              ]),
            ),
          ];
          result = { edges, sourceRefs: n.sourceRefs };
        } else {
          buildGraph(n, features);
          const physical = operation === "network.drawRoute";
          const edges = n.edges.filter((e) =>
            physical
              ? e.kind === "physical"
              : operation === "network.drawSchematicLink"
                ? e.kind === "conceptual"
                : true,
          );
          if (physical)
            setLayer(
              featureLayer({
                id: a.layerId,
                title: n.title,
                unit: "",
                featureIds: edges.map((e) => e.featureId!),
                style: "line",
                color: "blue",
                valueField: null,
              }),
            );
          else {
            if (
              operation === "network.scaleByVolume" &&
              (edges.some((e) => !e.volume) ||
                new Set(
                  edges.map((e) => e.volume!.unit + ":" + e.volume!.period),
                ).size > 1)
            )
              throw new Error(
                "Flow widths require recorded volumes with matching units and periods",
              );
            const links = edges.map((e) => ({
              id: e.id,
              from: n.nodes.find((x) => x.id === e.from)!.featureId,
              to: n.nodes.find((x) => x.id === e.to)!.featureId,
              label: e.connectionType || "Conceptual connection",
              detail:
                "Schematic relationship; this line does not show a verified physical alignment.",
              physical: false,
              directed: e.directed,
              value:
                operation === "network.scaleByVolume"
                  ? (e.volume?.value ?? null)
                  : null,
              via: [],
            }));
            setLayer({
              id: a.layerId,
              kind: "links",
              title: n.title + " — schematic",
              unit: "",
              links,
              color: "teal",
              dash: "dashed",
              curved: true,
              animated: operation === "network.animateFlow",
              options: {
                arrows: "end",
                widthByValue: operation === "network.scaleByVolume",
              },
              sources: sourceUnion(edges.map((e) => e.sourceRefs)),
              asOf: null,
            });
          }
          result.edgeCount = edges.length;
          commands.push({ type: "toggle_layer", id: a.layerId, visible: true });
        }
      }
    } else if (operation.startsWith("geo.")) {
      const left: RegisteredFeature[] = a.featureIds ? many(a.featureIds) : [],
        right: RegisteredFeature[] = a.otherIds ? many(a.otherIds) : [];
      if (
        [
          "geo.within",
          "geo.contains",
          "geo.intersects",
          "geo.overlaps",
        ].includes(operation)
      ) {
        if (left.length * right.length > 10000)
          throw new Error("Spatial query is too large");
        const fn =
          operation === "geo.within"
            ? turf.booleanWithin
            : operation === "geo.contains"
              ? turf.booleanContains
              : operation === "geo.overlaps"
                ? turf.booleanOverlap
                : turf.booleanIntersects;
        result = {
          matches: left.flatMap((f) =>
            right.map((g) => ({
              featureId: f.id,
              otherId: g.id,
              matches: fn(asFeature(f) as any, asFeature(g) as any),
            })),
          ),
          method: "Turf vector predicate",
          sourceRefs: sourceUnion([...left, ...right].map((f) => f.sourceRefs)),
        };
      } else if (operation === "geo.measureArea")
        result = {
          values: left.map((f) => ({
            id: f.id,
            value: turf.area(asFeature(f)) / 1e6,
          })),
          unit: "km²",
          method: "Spherical area of supplied geometry",
          sourceRefs: sourceUnion(left.map((f) => f.sourceRefs)),
        };
      else if (operation === "geo.measureDistance" && !right.length) {
        if (
          !left.length ||
          left.some(
            (f) => !["LineString", "MultiLineString"].includes(f.geometry.type),
          )
        )
          throw new Error(
            "Select a line to measure its length, or provide two point features",
          );
        result = {
          values: left.map((f) => ({
            id: f.id,
            value: turf.length(asFeature(f)),
          })),
          unit: "km",
          method:
            "Length along the supplied line geometry; source simplification limits apply",
          sourceRefs: sourceUnion(left.map((f) => f.sourceRefs)),
        };
      } else if (
        ["geo.measureDistance", "geo.nearest", "geo.withinDistance"].includes(
          operation,
        )
      ) {
        if (left.length * right.length > 10000)
          throw new Error("Proximity query is too large");
        const pointDistance = (f: RegisteredFeature, g: RegisteredFeature) => {
          if (f.geometry.type !== "Point" || g.geometry.type !== "Point")
            throw new Error(
              "This proximity tool currently measures point-to-point geodesic distances; use explicit sample points for lines or areas",
            );
          return turf.distance(f.geometry.coordinates, g.geometry.coordinates);
        };
        result = {
          values: left.flatMap((f) => {
            const distances = right
              .map((g) => ({
                featureId: f.id,
                otherId: g.id,
                distance: pointDistance(f, g),
              }))
              .sort((a, b) => a.distance - b.distance);
            return operation === "geo.nearest"
              ? distances.slice(0, 1)
              : operation === "geo.withinDistance"
                ? distances.filter((r) => r.distance <= a.distanceKm)
                : distances;
          }),
          unit: "km",
          method:
            "Geodesic straight-line distance, not road distance or travel time",
          sourceRefs: sourceUnion([...left, ...right].map((f) => f.sourceRefs)),
        };
      } else if (
        ["geo.union", "geo.difference", "geo.clip"].includes(operation)
      ) {
        const polys = [...left, ...right].map(
          (f) => asFeature(f) as Feature<Polygon | MultiPolygon>,
        );
        if (
          polys.length < 2 ||
          polys.some(
            (f) => !["Polygon", "MultiPolygon"].includes(f.geometry.type),
          )
        )
          throw new Error(
            "Polygon operation needs at least two polygon geometries",
          );
        const collection = turf.featureCollection(polys);
        const output =
          operation === "geo.union"
            ? turf.union(collection)
            : operation === "geo.difference"
              ? turf.difference(collection)
              : turf.intersect(collection);
        result = {
          geometry: output?.geometry ?? null,
          method: "Turf polygon operation",
          sourceRefs: sourceUnion([...left, ...right].map((f) => f.sourceRefs)),
        };
      } else if (
        ["geo.createBuffer", "geo.calculateCoverage", "geo.findGaps"].includes(
          operation,
        )
      ) {
        limitations.push(
          "Coverage is a geometric distance buffer, not a verified service boundary or travel-time area.",
        );
        const buffered = turf.buffer(
          turf.featureCollection(left.map(asFeature)),
          a.distanceKm,
          { units: "kilometers", steps: 24 },
        );
        if (!buffered || !buffered.features.length)
          throw new Error("No buffer could be calculated");
        const merged =
          buffered.features.length === 1
            ? buffered.features[0]
            : turf.union(buffered as any)!;
        let output = merged;
        if (operation === "geo.findGaps") {
          if (!right.length)
            throw new Error("Gap analysis requires an explicit study boundary");
          const study =
            right.length === 1
              ? asFeature(right[0])
              : turf.union(
                  turf.featureCollection(right.map(asFeature)) as any,
                )!;
          output = turf.difference(
            turf.featureCollection([study, merged]) as any,
          ) as any;
        } else if (right.length)
          output = turf.intersect(
            turf.featureCollection([asFeature(right[0]), merged]) as any,
          ) as any;
        result = {
          unit: "km²",
          area: output ? turf.area(output) / 1e6 : 0,
          geometry: output?.geometry ?? null,
          method: "Geometric buffer and polygon operation",
          radiusKm: a.distanceKm,
        };
        if (output) {
          resultFeature(
            a.resultId + "-feature",
            output.geometry,
            [...left, ...right],
            "Computed distance coverage",
          );
          publishResult(a.resultId, [get(a.resultId + "-feature")]);
        }
      } else if (
        ["geo.spatialJoin", "geo.aggregateByRegion"].includes(operation)
      ) {
        const regions = many(a.regionIds);
        if (regions.length * left.length > 10000)
          throw new Error("Spatial join is too large");
        const rows = regions.map((region) => {
          const contained = left.filter((f) => {
            if (f.geometry.type !== "Point")
              throw new Error(
                "Regional aggregation requires point observations, so overlapping areas are not double-counted",
              );
            return turf.booleanPointInPolygon(
              asFeature(f) as Feature<Point>,
              asFeature(region) as Feature<Polygon | MultiPolygon>,
            );
          });
          const values = contained
            .map((f) => attributes(f)[a.field])
            .filter((v) => typeof v === "number") as number[];
          return {
            featureId: region.id,
            value:
              a.statistic === "count"
                ? contained.length
                : values.length
                  ? values.reduce((x, y) => x + y, 0) /
                    (a.statistic === "mean" ? values.length : 1)
                  : null,
            denominator: null,
            members: contained.map((f) => f.id),
          };
        });
        put(intel.registry.datasets, {
          id: a.resultId,
          title: "Spatial " + a.statistic,
          unit: a.statistic === "count" ? "features" : "input units",
          definition:
            "Point observations within each supplied boundary; missing numeric observations are excluded",
          period: "input observation periods",
          boundaryVersion: "supplied boundaries",
          classification: "computed",
          rows: rows.map(({ members, ...row }) => row),
          sourceRefs: sourceUnion(
            [...left, ...regions].map((f) => f.sourceRefs),
          ),
          assumptions: [
            "Coverage is limited to the supplied features; this is not a complete population count.",
          ],
        });
        result = {
          datasetId: a.resultId,
          rows,
          method: "Point-in-polygon join",
        };
      } else if (operation === "geo.createGrid") {
        const area = turf.area(turf.bboxPolygon(a.bounds)) / 1e6;
        if (area / (a.cellKm * a.cellKm) > 500)
          throw new Error("Choose larger cells: at most 500 grid cells");
        const grid =
          a.shape === "hex"
            ? turf.hexGrid(a.bounds, a.cellKm, { units: "kilometers" })
            : turf.squareGrid(a.bounds, a.cellKm, { units: "kilometers" });
        const inputs = [...features.values()]
          .filter((f) => f.sourceRefs.length)
          .slice(0, 1);
        if (!inputs.length)
          throw new Error("A generated grid needs sourced geographic context");
        grid.features
          .slice(0, 500)
          .forEach((f, i) =>
            resultFeature(
              a.resultId + "-" + i,
              f.geometry,
              inputs,
              "Analysis grid cell " + (i + 1),
            ),
          );
        const generated = intel.registry.features.filter((f) =>
          f.id.startsWith(a.resultId + "-"),
        );
        publishResult(a.resultId, generated);
        result.cells = generated.length;
      } else if (["geo.cluster", "geo.calculateDensity"].includes(operation)) {
        if (left.some((f) => f.geometry.type !== "Point"))
          throw new Error("Clustering requires point observations");
        const points = turf.featureCollection(
          left.map((f) => asFeature(f) as Feature<Point>),
        );
        const clustered = turf.clustersDbscan(points, a.distanceKm, {
          units: "kilometers",
          minPoints: 2,
        });
        result = {
          clusters: clustered.features.map((f) => ({
            id: f.properties?.id,
            cluster: f.properties?.cluster ?? null,
            type: f.properties?.dbscan,
          })),
          radiusKm: a.distanceKm,
          method: "DBSCAN of supplied points",
        };
        if (operation === "geo.calculateDensity") {
          limitations.push(
            "Kernel heat is a visual concentration estimate of supplied points, not a measured continuous surface.",
          );
          setLayer(
            featureLayer({
              id: a.resultId,
              title: "Point concentration",
              unit: "supplied observations",
              featureIds: left.map((f) => f.id),
              style: "heat",
              color: "orange",
              valueField: null,
            }),
          );
        }
      } else if (operation === "geo.compareRegions") {
        const d = dataset(a.datasetId);
        result = {
          ...d,
          rows: d.rows.filter((r) => a.featureIds.includes(r.featureId)),
        };
      } else if (operation === "geo.elevationProfile") {
        const path = get(a.pathId),
          samples = many(a.sampleIds);
        if (
          path.geometry.type !== "LineString" ||
          samples.some(
            (s) =>
              s.geometry.type !== "Point" ||
              typeof attributes(s).elevation_m !== "number",
          )
        )
          throw new Error(
            "Elevation profile needs a real path and sourced point samples with elevation_m",
          );
        result = {
          values: samples
            .map((s) => ({
              id: s.id,
              distanceKm: turf.nearestPointOnLine(
                asFeature(path) as any,
                asFeature(s) as any,
              ).properties.location,
              elevationMetres: attributes(s).elevation_m,
            }))
            .sort((x, y) => (x.distanceKm ?? 0) - (y.distanceKm ?? 0)),
          sourceRefs: sourceUnion([path, ...samples].map((f) => f.sourceRefs)),
          method:
            "Supplied elevation samples projected to path; gaps are not interpolated",
        };
      } else throw new Error("Unsupported geographical operation");
    } else if (
      operation.startsWith("compare.") ||
      operation.startsWith("time.")
    ) {
      if (
        [
          "compare.calculateChange",
          "compare.createDifferenceMap",
          "compare.highlightChanges",
        ].includes(operation)
      ) {
        const before = dataset(a.beforeId),
          after = dataset(a.afterId);
        if (
          before.unit !== after.unit ||
          before.definition !== after.definition ||
          before.boundaryVersion !== after.boundaryVersion
        )
          throw new Error(
            "Change requires matching units, definitions and boundary versions",
          );
        const rows = after.rows.map((row) => {
          const old = before.rows.find(
            (r) => r.featureId === row.featureId,
          )?.value;
          return {
            ...row,
            denominator: null,
            value:
              old == null ||
              row.value == null ||
              (a.mode === "percent" && old === 0)
                ? null
                : a.mode === "percent"
                  ? ((row.value - old) / Math.abs(old)) * 100
                  : row.value - old,
          };
        });
        const d = {
          ...after,
          id: a.resultId,
          title: after.title + " change",
          period: before.period + " → " + after.period,
          unit: a.mode === "percent" ? "% change" : after.unit,
          rows,
          classification: "computed" as const,
          sourceRefs: sourceUnion([before.sourceRefs, after.sourceRefs]),
          assumptions: [
            "Only matched observations are compared; zero-baseline percentage changes remain missing.",
          ],
        };
        put(intel.registry.datasets, d);
        result = d;
        if (operation !== "compare.calculateChange")
          setLayer({
            id: a.resultId,
            kind: "areas",
            title: d.title,
            unit: d.unit,
            style: "diverging",
            color: "teal",
            palette: "greens",
            dash: "solid",
            areas: rows.map((r) => ({
              id: r.featureId,
              label: r.featureId,
              value: r.value,
              detail: d.definition,
              category: null,
            })),
            frames: [],
            breaks: [],
            labels: "auto",
            hatched: [],
            borders: [],
            options: {},
            sources: d.sourceRefs,
            asOf: d.period,
          } as any);
      } else if (operation === "compare.normalizeValues") {
        const d = dataset(a.datasetId);
        const rows = d.rows.map((r) => ({
          ...r,
          value:
            r.value == null || r.denominator == null || r.denominator <= 0
              ? null
              : (r.value / r.denominator) * a.multiplier,
        }));
        const output = {
          ...d,
          id: a.resultId,
          title: d.title + " normalized",
          unit: "per " + a.multiplier + " denominator units",
          classification: "computed" as const,
          rows,
          assumptions: [
            ...d.assumptions,
            "Uses explicitly supplied positive denominators; missing or zero denominators remain missing.",
          ],
        };
        put(intel.registry.datasets, output);
        result = output;
      } else if (
        ["compare.rankRegions", "compare.compareEntities"].includes(operation)
      ) {
        const d = dataset(a.datasetId);
        result = {
          unit: d.unit,
          period: d.period,
          sourceRefs: d.sourceRefs,
          rows: d.rows
            .filter(
              (r) => !a.featureIds.length || a.featureIds.includes(r.featureId),
            )
            .sort((x, y) => (y.value ?? -Infinity) - (x.value ?? -Infinity)),
        };
      } else if (
        ["compare.createSplitView", "compare.createSwipeView"].includes(
          operation,
        )
      ) {
        const l = layer(a.left),
          r = layer(a.right);
        if (l.kind !== "areas" || r.kind !== "areas" || l.unit !== r.unit)
          throw new Error(
            "Comparison needs two area layers with comparable units",
          );
        changeStep({
          compare: {
            left: a.left,
            right: a.right,
            leftYear: a.leftYear,
            rightYear: a.rightYear,
            layout: operation === "compare.createSplitView" ? "split" : "swipe",
          },
          layers: [
            ...new Set([
              ...(doc.tour.steps[doc.tour.current]?.layers ?? []),
              a.left,
              a.right,
            ]),
          ],
        });
      } else if (
        operation === "compare.syncCameras" ||
        operation === "compare.syncSelections"
      ) {
        if (!a.enabled)
          throw new Error(
            "Comparison maps currently require synchronized cameras and selections",
          );
        result.enabled = true;
      } else if (operation === "time.setDate") {
        if (
          !doc.layers.some(
            (l) =>
              l.asOf === a.date ||
              (l.kind === "areas" && l.frames.some((f) => f.label === a.date)),
          )
        )
          throw new Error("Requested observation period is unavailable");
        setView({ year: a.date });
      } else if (
        operation === "time.setRange" ||
        operation === "compare.compareTimePeriods"
      ) {
        const l = layer(a.layerId);
        if (l.kind !== "areas")
          throw new Error(
            "Temporal observations require an area layer with dated frames",
          );
        const periods = [l.asOf, ...l.frames.map((f) => f.label)];
        if (!periods.includes(a.from) || !periods.includes(a.to))
          throw new Error("Both requested periods must exist");
        if (operation === "compare.compareTimePeriods")
          changeStep({
            compare: {
              left: l.id,
              right: l.id,
              leftYear: a.from,
              rightYear: a.to,
              layout: "swipe",
            },
          });
        result = {
          periods: periods.filter((p) => p && p >= a.from && p <= a.to),
          method: "Observed frames only; no intermediate years are fabricated",
        };
      } else if (
        [
          "time.createSlider",
          "time.play",
          "time.pause",
          "time.setSpeed",
        ].includes(operation)
      ) {
        const l = layer(a.layerId);
        if (l.kind !== "areas" || !l.frames.length)
          throw new Error("Time controls need actual dated observations");
        if (operation === "time.setSpeed")
          setLayer({
            ...l,
            options: { ...l.options, playSpeedMs: a.milliseconds },
          });
        else {
          intel.playback = {
            layerId: l.id,
            playing: operation === "time.play",
            version: (intel.playback?.version ?? 0) + 1,
          };
        }
      } else throw new Error("Unsupported time operation");
    } else if (operation === "map.teach.presentSteps") {
      intel.tour = a.tour;
      const steps = a.tour.sections.map(sectionToStep);
      doc.tour = { steps, current: 0 };
      commands.push({ type: "set_tour", steps });
      result.tourId = a.tour.id;
    } else if (operation === "map.teach.annotate")
      changeStep({ marks: a.annotations });
    else if (operation === "map.teach.clearTemporary")
      changeStep({ marks: [], spotlight: [], focus: [] });
    else if (operation === "map.teach.reveal")
      for (const id of a.layerIds) {
        layer(id);
        commands.push({ type: "toggle_layer", id, visible: true });
      }
    else if (operation === "map.teach.pauseAtCheckpoint")
      result = { checkpoint: a.prompt, requiresLearner: true };
    else if (operation === "map.teach.applyScene") {
      const applied = applyScene(doc, a.scene);
      Object.assign(intel, applied.intelligence);
      if (doc.tour.current >= 0)
        changeStep(applied.tour.steps[doc.tour.current]);
      commands.push({ type: "select", ...applied.selection });
      setView(applied.mapView!);
    } else throw new Error("Operation is not implemented");
    intelligenceSchema.parse(intel);
    validateSceneReferences(doc);
    for (const n of intel.registry.networks) buildGraph(n, features);
    if (JSON.stringify(intel).length > 500000)
      throw new Error(
        "Active tour data exceeds 500 KB; reduce the geographic scope",
      );
    const registryChanged =
      JSON.stringify(intel) !==
      JSON.stringify(document.intelligence ?? emptyIntelligence);
    return {
      ok: true,
      commands: [
        ...(registryChanged
          ? [{ type: "set_intelligence", intelligence: intel }]
          : []),
        ...commands,
      ],
      result,
      limitations,
    };
  } catch (error) {
    return {
      ok: false,
      commands: [],
      ...(error instanceof SceneReferenceError
        ? { validation: error.issues }
        : {}),
      error:
        error instanceof Error
          ? error.message.slice(0, 350)
          : "Map operation failed",
    };
  }
}
