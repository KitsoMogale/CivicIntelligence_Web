import {
  emptyIntelligence,
  intelligenceSchema,
  tourSchema,
  type Intelligence,
  type MapScene,
  type SceneTour,
  type TeachingAction,
  type TourSection,
} from "./tour-schema.ts";
import type { TeachingDocument, TourStep } from "./teaching";
import { availableMapYear } from "./lesson-period.ts";
import { isGridCellId } from "./population-grid.ts";

export const cameraDefaults: MapScene["camera"] = {
  targets: [],
  bounds: null,
  center: null,
  zoom: null,
  scale: "auto",
  bearing: 0,
  pitch: 0,
  basemap: "keep",
  durationMs: 700,
};
export function captureScene(
  doc: TeachingDocument,
  id = "saved-scene",
): MapScene {
  const step = doc.tour.steps[doc.tour.current];
  const intelligence = doc.intelligence;
  return {
    id,
    camera: {
      ...cameraDefaults,
      targets: doc.focus.ids.length
        ? doc.focus.ids
        : step?.fit.length
          ? step.fit
          : (step?.focus ?? []),
      scale: doc.mapView?.scale ?? step?.scale ?? "auto",
      bearing: doc.mapView?.bearing ?? step?.bearing ?? 0,
      basemap: doc.mapView?.basemap ?? step?.basemap ?? "keep",
      bounds: doc.mapView?.bounds ?? null,
      center: doc.mapView?.center ?? null,
      zoom: doc.mapView?.zoom ?? null,
      pitch: doc.mapView?.pitch ?? 0,
      durationMs: doc.mapView?.durationMs ?? 700,
    },
    layers:
      doc.mapView?.layers ??
      step?.layers ??
      doc.layers.filter((l) => !doc.hidden.includes(l.id)).map((l) => l.id),
    panelId: step?.panel ?? null,
    primary: intelligence?.primary ?? "map",
    selection: structuredClone(doc.selection),
    filters: structuredClone(intelligence?.filters ?? []),
    hiddenCategories: [...doc.categoryFilters],
    highlights: [...(step?.focus ?? [])],
    spotlight: [...(step?.spotlight ?? [])],
    annotations: (step?.marks ?? []).map((m) => ({
      kind: m.kind,
      target: m.target,
      to: m.to,
      text: m.text,
      color: m.color,
    })),
    year: doc.mapView?.year ?? step?.year ?? "",
    layerStyles: doc.layers.map((l) => ({
      layerId: l.id,
      opacity: l.options?.opacity ?? 1,
      color: "color" in l ? l.color : null,
    })),
    componentHighlights: doc.components.map((c) => ({
      componentId: c.id,
      ids: [...c.highlighted],
    })),
    comparison: step?.compare ?? null,
  };
}
export function sectionToStep(section: TourSection): TourStep {
  const scene = section.scene;
  return {
    id: section.id,
    chapter: section.chapter,
    title: section.title,
    text: section.explanation,
    goal: section.objective,
    detail: section.detail,
    sources: section.sourceRefs,
    points: section.points,
    recap: section.recap,
    layers: scene.layers,
    focus: scene.highlights.slice(0, 40),
    fit: scene.camera.targets,
    panel: scene.panelId,
    callouts: [],
    spotlight: scene.spotlight,
    marks: scene.annotations,
    basemap: scene.camera.basemap,
    scale: scene.camera.scale,
    view: "flat",
    bearing: scene.camera.bearing,
    durationMs: scene.camera.durationMs,
    baseLabels: "few",
    compare: scene.comparison ?? null,
    reveal: false,
    year: scene.year,
    task: null,
  };
}
/** Old examples acquire declarative scenes without duplicating their geometry. */
export function adaptLegacyTour(doc: TeachingDocument): SceneTour | null {
  if (!doc.tour.steps.length) return null;
  if (
    doc.intelligence?.tour &&
    doc.intelligence.tour.sections.map((s) => s.id).join() ===
      doc.tour.steps.map((s) => s.id).join()
  )
    return doc.intelligence.tour;
  return tourSchema.parse({
    version: 1,
    id: "lesson-scenes",
    title: doc.tour.steps[0].title,
    sections: doc.tour.steps.map((step, index) => {
      const scene = captureScene(
        {
          ...doc,
          mapView: null,
          focus: { ids: [], version: 0 },
          tour: { ...doc.tour, current: index },
        },
        "scene-" + step.id,
      );
      scene.primary = step.panel
        ? doc.components.find((c) => c.id === step.panel)?.kind === "chart"
          ? "chart"
          : "diagram"
        : "map";
      scene.highlights = step.focus;
      scene.camera.pitch = step.view === "tilted" ? 42 : 0;
      return {
        id: step.id,
        title: step.title,
        objective: step.goal || step.title,
        explanation: step.text || step.title,
        detail: step.detail,
        sourceRefs: step.sources ?? [],
        chapter: step.chapter,
        points: step.points,
        recap: !!step.recap,
        scene,
        teachingActions: [],
        interactions: [
          { event: "featureClick", behavior: "inspectFeature", targetIds: [] },
        ],
      };
    }),
  });
}
export function currentSection(doc: TeachingDocument): TourSection | undefined {
  return doc.intelligence?.tour?.sections.find(
    (s) => s.id === doc.tour.steps[doc.tour.current]?.id,
  );
}
export function inspectState(doc: TeachingDocument, runtime?: unknown) {
  const section = currentSection(doc);
  return {
    version: 1,
    section: section
      ? { id: section.id, title: section.title, objective: section.objective }
      : { id: doc.tour.steps[doc.tour.current]?.id ?? null },
    camera: runtime ?? doc.mapView,
    selection: doc.selection,
    visibleLayers: (
      doc.mapView?.layers ??
      doc.tour.steps[doc.tour.current]?.layers ??
      doc.layers.map((l) => l.id)
    ).filter((id) => !doc.hidden.includes(id)),
    filters: doc.intelligence?.filters ?? [],
    hiddenCategories: doc.categoryFilters,
    objects: doc.intelligence
      ? {
          features: doc.intelligence.registry.features.map((f) => ({
            id: f.id,
            label: f.label,
            parentId: f.parentId,
            classification: f.classification,
          })),
          datasets: doc.intelligence.registry.datasets.map((d) => ({
            id: d.id,
            title: d.title,
            period: d.period,
            unit: d.unit,
            rows: d.rows.length,
          })),
          networks: doc.intelligence.registry.networks.map((n) => ({
            id: n.id,
            title: n.title,
            nodes: n.nodes.length,
            edges: n.edges.length,
          })),
        }
      : null,
    panels: doc.components.map((c) => ({
      id: c.id,
      title: c.title,
      kind: c.kind,
    })),
    layerGroups: doc.intelligence?.layerGroups ?? [],
    bookmarks:
      doc.intelligence?.bookmarks.map((b) => ({
        id: b.id,
        camera: b.scene.camera,
      })) ?? [],
    primary: doc.intelligence?.primary ?? "map",
    selectedFeature: doc.intelligence?.registry.features.find(
      (f) => f.id === doc.selection.element,
    )
      ? (() => {
          const f = doc.intelligence!.registry.features.find(
            (f) => f.id === doc.selection.element,
          )!;
          return {
            id: f.id,
            label: f.label,
            detail: f.detail,
            attributes: f.attributes,
            sourceRefs: f.sourceRefs,
            classification: f.classification,
            geometryType: f.geometry.type,
          };
        })()
      : null,
  };
}
/** Reproducible entry: reset scene-owned filters, selections and styles. */
export function applyScene(
  doc: TeachingDocument,
  scene: MapScene,
): TeachingDocument {
  const next = structuredClone(doc);
  const state = next.intelligence ?? structuredClone(emptyIntelligence);
  state.filters = structuredClone(scene.filters);
  state.primary = scene.primary;
  state.isolated = [];
  // Effects belong to the scene that started them.
  state.effects = [];
  if (state.playback?.playing)
    state.playback = { ...state.playback, playing: false, version: state.playback.version + 1 };
  next.intelligence = state;
  next.hidden = next.layers
    .filter((l) => !scene.layers.includes(l.id))
    .map((l) => l.id);
  next.categoryFilters = [...scene.hiddenCategories];
  next.selection = structuredClone(scene.selection);
  next.focus = { ids: [], version: next.focus.version + 1 };
  next.mapView = {
    ...scene.camera,
    layers: [...scene.layers],
    // A chart's reporting date is context, not an unavailable map time frame.
    year: availableMapYear(
      next.layers.filter((layer) => scene.layers.includes(layer.id)),
      scene.year,
    ),
  };
  const index = next.tour.current;
  if (index >= 0 && next.tour.steps[index]) {
    next.tour.steps[index] = {
      ...next.tour.steps[index],
      layers: [...scene.layers],
      focus: scene.highlights.slice(0, 40),
      fit: scene.camera.targets,
      spotlight: [...scene.spotlight],
      marks: structuredClone(scene.annotations),
      panel: scene.panelId,
      year: scene.year,
      reveal: currentSection(next)?.teachingActions.length
        ? false
        : next.tour.steps[index].reveal,
      revealOrder: next.tour.steps[index].revealOrder?.filter((id) =>
        scene.layers.includes(id),
      ),
      compare: scene.comparison ?? null,
    };
  }
  next.layers = next.layers.map((l) => {
    const style = scene.layerStyles.find((s) => s.layerId === l.id);
    return style
      ? {
          ...l,
          options: { ...l.options, opacity: style.opacity },
          ...(style.color && "color" in l ? { color: style.color } : {}),
        }
      : l;
  });
  next.components = next.components.map((c) => ({
    ...c,
    highlighted:
      scene.componentHighlights?.find((h) => h.componentId === c.id)?.ids ?? [],
  }));
  return next;
}
export function executeTeachingAction(
  doc: TeachingDocument,
  action: TeachingAction,
): { document: TeachingDocument; checkpoint: string | null; delay: number } {
  let next = structuredClone(doc);
  const state = next.intelligence ?? structuredClone(emptyIntelligence);
  next.intelligence = state;
  const step = next.tour.steps[next.tour.current];
  let checkpoint: string | null = null,
    delay = 0;
  switch (action.operation) {
    case "map.navigate":
      next.mapView = {
        ...action.args.camera,
        layers: next.mapView?.layers ?? step?.layers ?? null,
        year: next.mapView?.year ?? null,
      };
      next.focus.version++;
      break;
    case "map.teach.reveal": {
      const ids = action.args.layerIds;
      if (ids.some((id) => !next.layers.some((l) => l.id === id)))
        throw new Error("Reveal layer missing");
      next.hidden = next.hidden.filter((id) => !ids.includes(id));
      if (next.mapView)
        next.mapView.layers = [
          ...new Set([...(next.mapView.layers ?? step?.layers ?? []), ...ids]),
        ];
      break;
    }
    case "map.teach.annotate":
      if (step)
        step.marks = [...step.marks, ...action.args.annotations].slice(-10);
      break;
    case "map.teach.spotlight":
      if (step) step.spotlight = action.args.targets;
      break;
    case "map.teach.highlight": {
      if (action.args.componentId) {
        const component = next.components.find(
          (c) => c.id === action.args.componentId,
        );
        if (!component) throw new Error("Panel missing");
        component.highlighted = action.args.targets;
      } else if (step) step.focus = action.args.targets.slice(0, 40);
      break;
    }
    case "map.compose.filter":
      state.filters = [
        ...state.filters.filter(
          (f) =>
            f.layerId !== action.args.filter.layerId ||
            f.field !== action.args.filter.field,
        ),
        action.args.filter,
      ];
      break;
    case "map.teach.showPanel":
      if (step) step.panel = action.args.panelId;
      state.primary = action.args.primary;
      break;
    case "map.teach.checkpoint":
      checkpoint = action.args.prompt;
      break;
    case "map.teach.wait":
      delay = action.args.durationMs;
      break;
    case "map.teach.headline":
    case "map.teach.trace":
    case "map.teach.travel":
    case "map.teach.play": {
      const kind = action.operation.slice("map.teach.".length) as
        | "headline"
        | "trace"
        | "travel"
        | "play";
      const effects = state.effects ?? [];
      const version = Math.max(0, ...effects.map((e) => e.version)) + 1;
      const effect =
        action.operation === "map.teach.headline"
          ? { id: action.id, kind: "headline" as const, version, targetId: action.targetId, ...action.args }
          : action.operation === "map.teach.trace"
            ? { id: action.id, kind: "trace" as const, version, ...action.args }
            : action.operation === "map.teach.travel"
              ? { id: action.id, kind: "travel" as const, version, ...action.args }
              : { id: action.id, kind: "play" as const, version, ...action.args };
      if (
        action.operation === "map.teach.play" &&
        !next.layers.some((l) => l.id === action.args.layerId)
      )
        throw new Error("Playback layer missing");
      // One headline and one time-lapse at a time; traces and journeys can add up.
      state.effects = [
        ...effects.filter(
          (e) => !((kind === "headline" || kind === "play") && e.kind === kind),
        ),
        effect,
      ].slice(-12);
      break;
    }
    case "map.teach.clearTemporary":
      if (step) {
        step.marks = [];
        step.spotlight = [];
        step.focus = [];
      }
      break;
  }
  return { document: next, checkpoint, delay };
}
export type SceneReferenceIssue = {
  sectionId: string;
  field: string;
  ids: string[];
};
export class SceneReferenceError extends Error {
  issues: SceneReferenceIssue[];
  constructor(issues: SceneReferenceIssue[]) {
    super(
      issues
        .slice(0, 3)
        .map(
          (issue) =>
            `Scene ${issue.field.includes("layer") ? "layer" : issue.field.includes("panel") ? "panel" : "target"} missing in section ${issue.sectionId} at ${issue.field}: ${issue.ids.join(", ")}`,
        )
        .join("; "),
    );
    this.name = "SceneReferenceError";
    this.issues = issues;
  }
}
export function validateSceneReferences(doc: TeachingDocument) {
  const intel = doc.intelligence;
  if (!intel) return;
  intelligenceSchema.parse(intel);
  const unique = (values: string[]) => {
    if (new Set(values).size !== values.length)
      throw new Error("Registry IDs must be unique");
  };
  unique([
    ...intel.registry.features.map((f) => f.id),
    ...intel.registry.datasets.map((d) => d.id),
    ...intel.registry.networks.map((n) => n.id),
  ]);
  const known = new Set([
    ...intel.registry.features.map((f) => f.id),
    ...doc.layers.flatMap((l) =>
      l.kind === "places"
        ? l.places.map((p) => p.id)
        : l.kind === "shapes"
          ? l.shapes.map((s) => s.id)
          : l.kind === "areas"
            ? l.areas.map((a) => a.id)
            : l.kind === "grid"
              ? [l.id]
              : // Lines and zones, drawn or from data, can be traced and pointed at.
                l.kind === "links"
                ? l.links.map((k) => k.id)
                : l.kind === "zones"
                  ? [...l.zones, ...(l.polygons ?? [])].map((z) => z.id)
                  : [],
    ),
  ]);
  const target = (id: string) =>
    known.has(id) || /^(?:[A-Z]{2}|[a-z]{2}-[a-z0-9-]{1,76})$/.test(id);
  for (const feature of intel.registry.features) {
    if (feature.parentId && !target(feature.parentId))
      throw new Error("Parent feature missing");
    if (
      feature.classification !== "illustrative" &&
      feature.classification !== "scenario" &&
      !feature.sourceRefs.length
    )
      throw new Error("Factual and computed geometry needs evidence");
  }
  for (const dataset of intel.registry.datasets) {
    unique(dataset.rows.map((r) => r.featureId));
    if (dataset.rows.some((r) => !target(r.featureId)))
      throw new Error("Dataset join key is unresolved");
    if (dataset.classification !== "scenario" && !dataset.sourceRefs.length)
      throw new Error("Dataset needs evidence");
  }
  const issues: SceneReferenceIssue[] = [];
  for (const section of intel.tour?.sections ?? []) {
    const check = (
      field: string,
      ids: string[],
      exists: (id: string) => boolean,
    ) => {
      const missing = [...new Set(ids.filter((id) => !exists(id)))];
      if (missing.length)
        issues.push({ sectionId: section.id, field, ids: missing });
    };
    const layer = (field: string, ids: string[]) =>
      check(field, ids, (id) => doc.layers.some((l) => l.id === id));
    const panel = (field: string, id: string | null) =>
      check(field, id ? [id] : [], (value) =>
        doc.components.some((c) => c.id === value),
      );
    const panelElements = (
      field: string,
      componentId: string,
      targets: string[],
    ) => {
      const component = doc.components.find((c) => c.id === componentId);
      panel(`${field}.panel`, componentId);
      if (component) {
        const items = new Set(
          [
            ...component.nodes,
            ...component.edges,
            ...component.rows,
            ...component.events,
            ...component.questions,
          ].map((e) => e.id),
        );
        check(`${field}.targets`, targets, (id) => items.has(id));
      }
    };
    unique(section.teachingActions.map((a) => a.id));
    const actionIds = new Set(section.teachingActions.map((a) => a.id));
    for (const beat of section.beats ?? [])
      check("beats.actions", beat.actions, (id) => actionIds.has(id));
    layer("scene.layers", section.scene.layers);
    layer(
      "scene.layerStyles",
      section.scene.layerStyles.map((s) => s.layerId),
    );
    layer(
      "scene.filters.layerId",
      section.scene.filters.map((f) => f.layerId),
    );
    panel("scene.panelId", section.scene.panelId);
    section.scene.componentHighlights?.forEach((h) =>
      panelElements("scene.componentHighlights", h.componentId, h.ids),
    );
    if (section.scene.primary !== "map" && !section.scene.panelId)
      throw new Error("Primary visual needs a panel");
    check("scene.camera.targets", section.scene.camera.targets, target);
    check("scene.highlights", section.scene.highlights, target);
    check("scene.spotlight", section.scene.spotlight, target);
    check(
      "scene.annotations",
      section.scene.annotations.flatMap((m) => [
        m.target,
        ...(m.to ? [m.to] : []),
      ]),
      target,
    );
    if (
      section.scene.selection.source &&
      !doc.layers.some((l) => l.id === section.scene.selection.source) &&
      !doc.components.some((c) => c.id === section.scene.selection.source)
    )
      issues.push({
        sectionId: section.id,
        field: "scene.selection.source",
        ids: [section.scene.selection.source],
      });
    const selection = section.scene.selection;
    if (selection.element) {
      const selectedLayer = doc.layers.find((l) => l.id === selection.source);
      const selectedPanel = doc.components.find((c) => c.id === selection.source);
      if (selectedLayer) {
        const items =
          selectedLayer.kind === "areas" ? selectedLayer.areas :
          selectedLayer.kind === "places" ? selectedLayer.places :
          selectedLayer.kind === "shapes" ? selectedLayer.shapes :
          selectedLayer.kind === "links" ? selectedLayer.links :
          selectedLayer.kind === "zones" ? [...selectedLayer.zones, ...(selectedLayer.polygons ?? [])] :
          selectedLayer.kind === "notes" ? selectedLayer.notes : [];
        check("scene.selection.element", [selection.element], (id) =>
          selectedLayer.kind === "grid" ? isGridCellId(id) :
          selectedLayer.kind === "features" ? selectedLayer.featureIds.includes(id) :
          items.some((item) => item.id === id),
        );
      } else if (selectedPanel) {
        const items = [...selectedPanel.nodes, ...selectedPanel.edges, ...selectedPanel.rows,
          ...selectedPanel.events, ...selectedPanel.questions];
        check("scene.selection.element", [selection.element], (id) => items.some((item) => item.id === id));
      } else if (!selection.source) {
        check("scene.selection.element", [selection.element], target);
      }
    }
    if (
      section.scene.camera.bounds &&
      (section.scene.camera.bounds[0] >= section.scene.camera.bounds[2] ||
        section.scene.camera.bounds[1] >= section.scene.camera.bounds[3])
    )
      throw new Error("Scene bounds must have positive width and height");
    for (const action of section.teachingActions) {
      if (action.operation === "map.teach.reveal")
        layer(`actions.${action.id}.layerIds`, action.args.layerIds);
      if (action.operation === "map.compose.filter")
        layer(`actions.${action.id}.filter.layerId`, [
          action.args.filter.layerId,
        ]);
      if (action.operation === "map.teach.showPanel")
        panel(`actions.${action.id}.panelId`, action.args.panelId);
      if (action.operation === "map.teach.play")
        layer(`actions.${action.id}.layerId`, [action.args.layerId]);
      if (action.operation === "map.teach.trace")
        check(`actions.${action.id}.targets`, action.args.targets, target);
      if (action.operation === "map.teach.travel")
        check(`actions.${action.id}.stops`, action.args.stops, target);
      if (action.operation === "map.teach.headline" && action.targetId)
        check(`actions.${action.id}.targetId`, [action.targetId], target);
      if (action.operation === "map.navigate")
        check(
          `actions.${action.id}.camera.targets`,
          action.args.camera.targets,
          target,
        );
      if (action.operation === "map.teach.spotlight")
        check(`actions.${action.id}.spotlight`, action.args.targets, target);
      if (action.operation === "map.teach.annotate")
        check(
          `actions.${action.id}.annotations`,
          action.args.annotations.flatMap((m) => [
            m.target,
            ...(m.to ? [m.to] : []),
          ]),
          target,
        );
      if (action.operation === "map.teach.highlight") {
        if (action.args.componentId) {
          panelElements(
            `actions.${action.id}`,
            action.args.componentId,
            action.args.targets,
          );
        } else
          check(`actions.${action.id}.highlights`, action.args.targets, target);
      }
    }
  }
  if (issues.length) throw new SceneReferenceError(issues);
}
export function featurePassesFilters(
  attributes: Record<string, unknown>,
  layerId: string,
  state?: Intelligence,
) {
  return (state?.filters ?? [])
    .filter((f) => f.layerId === layerId)
    .every((f) => {
      const value = attributes[f.field],
        first = f.values[0];
      switch (f.operator) {
        case "eq":
          return value === first;
        case "neq":
          return value !== first;
        case "in":
          return f.values.includes(value as never);
        case "gt":
          return (
            typeof value === "number" &&
            typeof first === "number" &&
            value > first
          );
        case "gte":
          return (
            typeof value === "number" &&
            typeof first === "number" &&
            value >= first
          );
        case "lt":
          return (
            typeof value === "number" &&
            typeof first === "number" &&
            value < first
          );
        case "lte":
          return (
            typeof value === "number" &&
            typeof first === "number" &&
            value <= first
          );
      }
    });
}
