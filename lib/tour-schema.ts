import { z } from "zod";

export const objectId = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
export const teachingColor = z.enum([
  "auto",
  "good",
  "bad",
  "neutral",
  "warning",
  "planned",
  "historic",
  "red",
  "orange",
  "amber",
  "yellow",
  "green",
  "teal",
  "blue",
  "indigo",
  "purple",
  "pink",
  "brown",
  "grey",
]);
const ids = z.array(objectId).max(500);
const coord = z.tuple([
  z.number().min(-180).max(180),
  z.number().min(-85).max(85),
]);
const ring = z.array(coord).min(4).max(4000);
const simpleGeometry = z.discriminatedUnion("type", [
  z.object({ type: z.literal("Point"), coordinates: coord }).strict(),
  z
    .object({
      type: z.literal("MultiPoint"),
      coordinates: z.array(coord).min(1).max(1000),
    })
    .strict(),
  z
    .object({
      type: z.literal("LineString"),
      coordinates: z.array(coord).min(2).max(4000),
    })
    .strict(),
  z
    .object({
      type: z.literal("MultiLineString"),
      coordinates: z.array(z.array(coord).min(2).max(4000)).max(100),
    })
    .strict(),
  z
    .object({
      type: z.literal("Polygon"),
      coordinates: z.array(ring).min(1).max(100),
    })
    .strict(),
  z
    .object({
      type: z.literal("MultiPolygon"),
      coordinates: z.array(z.array(ring).min(1).max(100)).max(100),
    })
    .strict(),
]);
export const geometrySchema = z.union([
  simpleGeometry,
  z
    .object({
      type: z.literal("GeometryCollection"),
      geometries: z.array(simpleGeometry).min(1).max(50),
    })
    .strict(),
]);
export const evidenceSource = z
  .object({
    url: z.url().regex(/^https?:\/\//),
    title: z.string().min(1).max(240),
    date: z.string().max(40).nullable(),
  })
  .strict();
const sources = z.array(evidenceSource).max(20);
const scalar = z.union([
  z.string().max(500),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);
export const registeredFeatureSchema = z
  .object({
    id: objectId,
    label: z.string().min(1).max(180),
    detail: z.string().max(1200),
    geometry: geometrySchema,
    attributes: z
      .array(
        z.object({ name: z.string().min(1).max(80), value: scalar }).strict(),
      )
      .max(40),
    parentId: objectId.nullable(),
    classification: z.enum([
      "observed",
      "estimated",
      "computed",
      "illustrative",
      "scenario",
    ]),
    sourceRefs: sources,
  })
  .strict();
export const datasetSchema = z
  .object({
    id: objectId,
    title: z.string().min(1).max(180),
    unit: z.string().min(1).max(80),
    definition: z.string().min(1).max(500),
    period: z.string().min(1).max(80),
    boundaryVersion: z.string().max(120),
    classification: z.enum(["observed", "estimated", "computed", "scenario"]),
    rows: z
      .array(
        z
          .object({
            featureId: objectId,
            value: z.number().finite().nullable(),
            denominator: z.number().finite().nullable(),
          })
          .strict(),
      )
      .max(1000),
    sourceRefs: sources,
    assumptions: z.array(z.string().max(300)).max(12),
  })
  .strict();
export const networkSchema = z
  .object({
    id: objectId,
    title: z.string().min(1).max(180),
    nodes: z
      .array(z.object({ id: objectId, featureId: objectId }).strict())
      .max(500),
    edges: z
      .array(
        z
          .object({
            id: objectId,
            from: objectId,
            to: objectId,
            directed: z.boolean(),
            kind: z.enum(["physical", "conceptual"]),
            featureId: objectId.nullable(),
            weight: z.number().nonnegative().nullable(),
            weightUnit: z.enum(["kilometres", "seconds", "cost"]).nullable(),
            connectionType: z.string().max(80),
            sourceRefs: sources,
            volume: z
              .object({
                value: z.number().nonnegative(),
                unit: z.string().min(1).max(80),
                period: z.string().min(1).max(80),
              })
              .strict()
              .nullish(),
          })
          .strict(),
      )
      .max(1000),
    sourceRefs: sources,
  })
  .strict();
export const featureFilterSchema = z
  .object({
    layerId: objectId,
    field: z.string().min(1).max(80),
    operator: z.enum(["eq", "neq", "gt", "gte", "lt", "lte", "in"]),
    values: z.array(scalar).min(1).max(100),
  })
  .strict();
export const annotationSchema = z
  .object({
    kind: z.enum([
      "circle",
      "arrow",
      "label",
      "measure",
      "cross",
      "pulse",
      "size",
      "underline",
      "bracket",
      "pointer",
      /** A card pinned to the target while a paragraph plays: who is responsible, or a key figure. */
      "note",
      /** An area's or a shape's name in spaced capitals across it ("HIGHVELD"). */
      "region",
    ]),
    target: objectId,
    to: z.string().max(80),
    /** Up to 80 characters on the map; a note card's text can be longer. */
    text: z.string().max(300),
    color: teachingColor,
    /** Note cards: heading, big figure with its unit (stat cards) and what kind of fact it is. */
    title: z.string().max(120).nullish(),
    figure: z.string().max(40).nullish(),
    category: z
      .enum(["fact", "stat", "organisation", "person", "quote"])
      .nullish(),
  })
  .strict();
export const sceneCameraSchema = z
  .object({
    targets: z.array(objectId).max(40),
    bounds: z
      .tuple([
        z.number().min(-180).max(180),
        z.number().min(-85).max(85),
        z.number().min(-180).max(180),
        z.number().min(-85).max(85),
      ])
      .nullable(),
    center: coord.nullable(),
    zoom: z.number().min(1).max(18).nullable(),
    /** wide: the targets with their surroundings (a region around a site). site: one building or works filling the view. */
    scale: z.enum(["auto", "country", "region", "local", "site", "wide"]),
    bearing: z.number().min(-180).max(180),
    pitch: z.number().min(0).max(60),
    basemap: z.enum(["keep", "detailed", "terrain", "satellite", "plain"]),
    durationMs: z.number().int().min(0).max(12000),
  })
  .strict();
export const mapSceneSchema = z
  .object({
    id: objectId,
    camera: sceneCameraSchema,
    layers: z.array(objectId).max(24),
    panelId: objectId.nullable(),
    primary: z.enum(["map", "diagram", "chart", "panel"]),
    selection: z
      .object({ source: objectId.nullable(), element: objectId.nullable() })
      .strict(),
    filters: z.array(featureFilterSchema).max(30),
    hiddenCategories: z.array(z.string().max(170)).max(150),
    highlights: z.array(objectId).max(100),
    spotlight: z.array(objectId).max(12),
    annotations: z.array(annotationSchema).max(10),
    year: z.string().max(40),
    layerStyles: z
      .array(
        z
          .object({
            layerId: objectId,
            opacity: z.number().min(0).max(1),
            color: teachingColor.nullable(),
          })
          .strict(),
      )
      .max(24),
    componentHighlights: z
      .array(
        z
          .object({ componentId: objectId, ids: z.array(objectId).max(160) })
          .strict(),
      )
      .max(16)
      .nullish(),
    comparison: z
      .object({
        left: objectId,
        right: objectId,
        leftYear: z.string().max(20),
        rightYear: z.string().max(20),
        layout: z.enum(["swipe", "split", "small-maps"]).nullish(),
        extra: z
          .array(
            z.object({ layer: objectId, year: z.string().max(20) }).strict(),
          )
          .max(2)
          .nullish(),
      })
      .strict()
      .nullish(),
  })
  .strict();
const action = <const O extends string, T extends z.ZodRawShape>(
  operation: O,
  args: T,
) =>
  z
    .object({
      id: objectId,
      operation: z.literal(operation),
      trigger: z.enum(["onEnter", "onNext", "onClick"]),
      targetId: objectId.nullable(),
      args: z.object(args).strict(),
    })
    .strict();
export const teachingActionSchema = z.union([
  action("map.navigate", { camera: sceneCameraSchema }),
  action("map.teach.reveal", { layerIds: z.array(objectId).max(24) }),
  action("map.teach.annotate", {
    annotations: z.array(annotationSchema).max(10),
  }),
  action("map.teach.spotlight", { targets: z.array(objectId).max(12) }),
  action("map.teach.highlight", {
    targets: z.array(objectId).max(100),
    componentId: objectId.nullable(),
  }),
  action("map.compose.filter", { filter: featureFilterSchema }),
  action("map.teach.showPanel", {
    panelId: objectId,
    primary: z.enum(["map", "diagram", "chart", "panel"]),
  }),
  action("map.teach.checkpoint", { prompt: z.string().min(1).max(300) }),
  action("map.teach.clearTemporary", {}),
  action("map.teach.wait", { durationMs: z.number().int().min(0).max(12000) }),
  /** A big number over the map that counts up, with what it means (targetId pulses). */
  action("map.teach.headline", {
    value: z.number().finite(),
    unit: z.string().max(40),
    label: z.string().min(1).max(120),
    detail: z.string().max(160),
  }),
  /** Draw a route or river progressively, as if traced with a pen. */
  action("map.teach.trace", {
    targets: z.array(objectId).min(1).max(6),
    durationMs: z.number().int().min(500).max(12000),
  }),
  /** A token travelling through places in order: a value chain, a journey. */
  action("map.teach.travel", {
    stops: z.array(objectId).min(2).max(8),
    label: z.string().max(60),
    durationMs: z.number().int().min(500).max(12000),
  }),
  /** Play an areas layer's years as a time-lapse. */
  action("map.teach.play", {
    layerId: objectId,
    intervalMs: z.number().int().min(400).max(5000),
  }),
]);
/** Map effects started by teaching actions; entering a scene clears them. */
export const mapEffectSchema = z.discriminatedUnion("kind", [
  z
    .object({
      id: objectId,
      kind: z.literal("headline"),
      version: z.number().int().nonnegative(),
      targetId: objectId.nullable(),
      value: z.number().finite(),
      unit: z.string().max(40),
      label: z.string().min(1).max(120),
      detail: z.string().max(160),
    })
    .strict(),
  z
    .object({
      id: objectId,
      kind: z.literal("trace"),
      version: z.number().int().nonnegative(),
      targets: z.array(objectId).min(1).max(6),
      durationMs: z.number().int().min(500).max(12000),
    })
    .strict(),
  z
    .object({
      id: objectId,
      kind: z.literal("travel"),
      version: z.number().int().nonnegative(),
      stops: z.array(objectId).min(2).max(8),
      label: z.string().max(60),
      durationMs: z.number().int().min(500).max(12000),
    })
    .strict(),
  z
    .object({
      id: objectId,
      kind: z.literal("play"),
      version: z.number().int().nonnegative(),
      layerId: objectId,
      intervalMs: z.number().int().min(400).max(5000),
    })
    .strict(),
]);
export type MapEffect = z.infer<typeof mapEffectSchema>;
/**
 * A narrated beat: one or two sentences and the actions that show them.
 * Watch mode plays beats in order; the learner can step or jump between them.
 */
export const sceneBeatSchema = z
  .object({
    text: z.string().min(1).max(800),
    actions: z.array(objectId).max(12),
    durationMs: z.number().int().min(1000).max(60000),
  })
  .strict();
export type SceneBeat = z.infer<typeof sceneBeatSchema>;
export const tourSectionSchema = z
  .object({
    id: objectId,
    title: z.string().min(1).max(180),
    objective: z.string().min(1).max(180),
    explanation: z.string().min(1).max(700),
    detail: z.string().max(2000),
    sourceRefs: sources,
    chapter: z.string().max(80),
    points: z.array(z.string().max(200)).max(6),
    recap: z.boolean(),
    scene: mapSceneSchema,
    teachingActions: z.array(teachingActionSchema).max(40),
    interactions: z
      .array(
        z
          .object({
            event: z.enum(["featureClick", "filterChange", "mapClick"]),
            behavior: z.enum([
              "inspectFeature",
              "highlight",
              "filter",
              "openDetails",
              "runActions",
            ]),
            targetIds: z.array(objectId).max(100),
          })
          .strict(),
      )
      .max(12),
    beats: z.array(sceneBeatSchema).max(12).optional(),
  })
  .strict();
export const tourSchema = z
  .object({
    version: z.literal(1),
    id: objectId,
    title: z.string().min(1).max(180),
    sections: z.array(tourSectionSchema).min(1).max(60),
  })
  .strict();
export const registrySchema = z
  .object({
    features: z.array(registeredFeatureSchema).max(1000),
    datasets: z.array(datasetSchema).max(20),
    networks: z.array(networkSchema).max(12),
  })
  .strict();
export const intelligenceSchema = z
  .object({
    version: z.literal(1),
    registry: registrySchema,
    tour: tourSchema.nullable(),
    filters: z.array(featureFilterSchema).max(30),
    isolated: ids,
    layerGroups: z
      .array(
        z
          .object({
            id: objectId,
            title: z.string().max(180),
            layerIds: z.array(objectId).max(24),
          })
          .strict(),
      )
      .max(20),
    bookmarks: z
      .array(z.object({ id: objectId, scene: mapSceneSchema }).strict())
      .max(20),
    detailLevel: z.enum(["overview", "regional", "local"]),
    primary: z.enum(["map", "diagram", "chart", "panel"]),
    playback: z
      .object({
        layerId: objectId,
        playing: z.boolean(),
        version: z.number().int().nonnegative(),
      })
      .strict()
      .optional(),
    effects: z.array(mapEffectSchema).max(12).optional(),
  })
  .strict();
export type MapScene = z.infer<typeof mapSceneSchema>;
export type TourSection = z.infer<typeof tourSectionSchema>;
export type SceneTour = z.infer<typeof tourSchema>;
export type TeachingAction = z.infer<typeof teachingActionSchema>;
export type RegisteredFeature = z.infer<typeof registeredFeatureSchema>;
export type Registry = z.infer<typeof registrySchema>;
export type Intelligence = z.infer<typeof intelligenceSchema>;
export const emptyIntelligence: Intelligence = {
  version: 1,
  registry: { features: [], datasets: [], networks: [] },
  tour: null,
  filters: [],
  isolated: [],
  layerGroups: [],
  bookmarks: [],
  detailLevel: "overview",
  primary: "map",
  effects: [],
};
