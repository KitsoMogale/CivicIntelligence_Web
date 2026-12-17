/**
 * The shared learning document. The AI and the learner change it with the
 * same checked commands. The map is the stage: lessons are map layers plus a
 * guided tour, with charts and diagrams docked beside the map.
 */
import { z } from "zod";
import { intelligenceSchema } from "./tour-schema";
import { validateSceneReferences } from "./tour-runtime";
import { layerOptionsSchema } from "./map-tool-options";
import { layerHasYear as hasYear } from "./lesson-period";
import {
  gridRequestSchema,
  validateGridRequest,
  isGridCellId,
  WORLDPOP_SOURCE,
} from "./population-grid";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
/** A country (ISO alpha-2, e.g. "KE") or a first-level area ID from get_country_reference. */
export const areaId = z
  .string()
  .regex(/^(?:[A-Z]{2}|[a-z]{2}-[a-z0-9-]{1,76})$/);
export const isCountryCode = (value: string) => /^[A-Z]{2}$/.test(value);
const text = z.string().max(1200);
const label = z.string().min(1).max(180);
const value = z.number().finite().nullable();
export const sourceSchema = z
  .object({
    title: z.string().min(1).max(240),
    url: z
      .url()
      .max(2000)
      .refine((s) => /^https?:\/\//.test(s), "Use an HTTP source"),
    date: z.string().max(80).nullable(),
  })
  .strict();
export const citationSchema = sourceSchema.extend({
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
});
export type WebSource = z.infer<typeof sourceSchema>;
export type Citation = z.infer<typeof citationSchema>;
const sources = z.array(sourceSchema).max(20);
const asOf = z.string().max(100).nullable();
export const assetEvidenceSchema = z
  .object({
    label: z.string().min(1).max(100),
    value: z.string().min(1).max(600),
    scope: z.enum(["asset", "scheme", "area"]),
    source: sourceSchema,
  })
  .strict();
/** Imported feature attributes retain their source and observation date. */
export const assetRecordSchema = z
  .object({
    kind: z.string().min(1).max(80),
    source: sourceSchema,
    retrievedAt: z.string().max(40),
    fields: z
      .array(
        z
          .object({
            label: z.string().min(1).max(80),
            value: z.string().max(500),
          })
          .strict(),
      )
      .max(24),
    missing: z.array(z.string().max(160)).max(8),
  })
  .strict();
const longitude = z.number().min(-180).max(180),
  latitude = z.number().min(-85).max(85);

// ---------------------------------------------------------- Shared style kit
/**
 * Named colours instead of raw codes, so every lesson stays readable on the
 * dark map. Meanings first (good, bad...), then plain hues for known colours
 * such as a party's. "auto" lets the map choose.
 */
export const colorNames = [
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
] as const;
export type ColorName = (typeof colorNames)[number];
const color = z.enum(colorNames).default("auto");
/** Colour scales for numbers: sequential for heat, two-sided for diverging. */
export const palettes = [
  "auto",
  "heat",
  "blues",
  "greens",
  "oranges",
  "purples",
  "reds",
  "red-green",
  "red-blue",
  "brown-teal",
] as const;
export type Palette = (typeof palettes)[number];
const dash = z.enum(["auto", "solid", "dashed", "dotted"]).default("auto");
/** How big labels are written. */
const labelSize = z.enum(["small", "medium", "large"]).default("medium");

// ---------------------------------------------------------------- Map layers
export const areasLayerSchema = z
  .object({
    id,
    kind: z.literal("areas"),
    options: layerOptionsSchema,
    title: label,
    /**
     * heat: colour by value. diverging: below zero vs above zero (change, growth).
     * categories: colour by category. highlight: emphasise. outline: a strong
     * border only. dots: one dot per share of the value, spread inside each area.
     */
    style: z.enum([
      "heat",
      "diverging",
      "categories",
      "highlight",
      "outline",
      "dots",
      "bivariate",
    ]),
    unit: z.string().max(80),
    /** Colour scale for heat and diverging; "auto" picks the usual one. */
    palette: z.enum(palettes).default("auto"),
    /** Colour for highlight, outline and dots. */
    color,
    /** Border style for outline and highlight (dashed: disputed or planned). */
    dash,
    /** Colours for named categories (party colours, sectors); the rest are automatic. */
    colors: z
      .array(
        z
          .object({ category: z.string().max(80), color: z.enum(colorNames) })
          .strict(),
      )
      .max(12)
      .default([]),
    /** Area IDs or category names drawn hatched: disputed, planned, no data. */
    hatched: z.array(z.string().max(80)).max(60).default([]),
    /** What is written on each area: auto, names, values or nothing. */
    labels: z.enum(["auto", "names", "values", "none"]).default("auto"),
    labelSize,
    /** Class breaks for heat: colours step at these values instead of a smooth scale. */
    borders: z
      .array(z.object({ from: areaId, to: areaId }).strict())
      .max(30)
      .nullish(),
    breaks: z.array(z.number().finite()).max(8).default([]),
    /** The second figure for a bivariate map (colour shows both), or null. */
    second: z
      .object({
        title: label,
        unit: z.string().max(80),
        values: z.array(z.object({ id: areaId, value }).strict()).max(250),
      })
      .strict()
      .nullable()
      .default(null),
    /** Values for other years or periods; the learner moves between them with a slider. */
    frames: z
      .array(
        z
          .object({
            label: z.string().min(1).max(20),
            values: z.array(z.object({ id: areaId, value }).strict()).max(250),
          })
          .strict(),
      )
      .max(12)
      .default([]),
    areas: z
      .array(
        z
          .object({
            id: areaId,
            label,
            detail: text,
            value,
            category: z.string().max(80),
            localName: z.string().max(180).nullish(),
            englishName: z.string().max(180).nullish(),
            approximate: z.boolean().nullish(),
          })
          .strict(),
      )
      .max(250),
    sources,
    asOf,
  })
  .strict();
/** Each category has its own icon and colour on the map. */
export const placeCategories = [
  "capital",
  "city",
  "town",
  "government",
  "parliament",
  "court",
  "police",
  "military",
  "embassy",
  "border",
  "port",
  "airport",
  "rail",
  "road",
  "power",
  "substation",
  "coal",
  "gas",
  "hydro",
  "nuclear",
  "solar",
  "wind",
  "dam",
  "water",
  "treatment",
  "wastewater",
  "pump",
  "storage",
  "mine",
  "oil-gas",
  "refinery",
  "factory",
  "farm",
  "fishing",
  "company",
  "bank",
  "market",
  "telecoms",
  "school",
  "university",
  "health",
  "landmark",
  "religious",
  "stadium",
  "tourism",
  "nature",
  "peak",
  "protest",
  "election",
  "disaster",
  "other",
] as const;
/** The status of a real feature as mapped: in use, being built, planned, or out of use. */
export const featureStatuses = [
  "existing",
  "construction",
  "planned",
  "disused",
] as const;
/**
 * How a found feature (find_features) is drawn: the look of its kind (water
 * blue, power lines yellow and wider by voltage, railways grey with sleepers)
 * and its status (planned dashed, under construction hatched, disused grey).
 */
export const featureLookSchema = z
  .object({
    /** The kind as the legend names it: "River", "Power line (400 kV)". */
    kind: z.string().max(60),
    status: z.enum(featureStatuses),
    color: z.enum(colorNames),
    width: z.number().min(0.5).max(8),
    dash: z.enum(["solid", "dashed", "dotted"]),
    /** Cross ticks along the line, like a railway's sleepers. */
    ticks: z.boolean(),
  })
  .strict();
export type FeatureLook = z.infer<typeof featureLookSchema>;
export const placesLayerSchema = z
  .object({
    id,
    kind: z.literal("places"),
    dataRef: id.nullish(),
    options: layerOptionsSchema,
    title: label,
    unit: z.string().max(80),
    /**
     * icons: a category icon per place. dots: plain dots. bubbles: circles
     * sized by value. heat: a glow where places cluster (weighted by value).
     */
    display: z.enum(["icons", "dots", "bubbles", "heat"]).default("icons"),
    /** Number the places by value, 1 = largest. */
    ranked: z.boolean().default(false),
    /** auto: names as space allows. all: always. none: icons only. */
    labels: z.enum(["auto", "all", "none"]).default("auto"),
    labelSize,
    /** Where names sit around the marker. */
    labelPlace: z
      .enum(["auto", "above", "below", "left", "right"])
      .default("auto"),
    /** One colour for the whole layer instead of colours by category. */
    color,
    second: z
      .object({
        title: label,
        unit: z.string().max(80),
        values: z.array(z.object({ id, value }).strict()).max(120),
      })
      .strict()
      .nullish(),
    places: z
      .array(
        z
          .object({
            id,
            label,
            detail: text,
            longitude,
            latitude,
            precision: z.enum(["exact", "approximate"]),
            category: z.enum(placeCategories),
            badge: z.string().max(3).nullish(),
            localName: z.string().max(180).nullish(),
            englishName: z.string().max(180).nullish(),
            approximate: z.boolean().nullish(),
            value,
            sourceUrl: sourceSchema.shape.url,
            asset: assetRecordSchema.nullish(),
            evidence: z.array(assetEvidenceSchema).max(12).nullish(),
            /** A found feature that is not (or no longer) in use is drawn faded. */
            status: z.enum(featureStatuses).nullish(),
          })
          .strict(),
      )
      .max(120),
    sources,
    asOf,
  })
  .strict();
export const linksLayerSchema = z
  .object({
    id,
    kind: z.literal("links"),
    options: layerOptionsSchema,
    title: label,
    unit: z.string().max(80),
    color,
    /** auto: solid for routes, dashed for relationships. dashed also reads as planned. */
    dash,
    /** Draw arcs instead of straight lines (flows between countries). */
    curved: z.boolean().default(false),
    /** Animate the direction of flow. */
    animated: z.boolean().default(false),
    /** The teacher's own drawing, to explain an idea: never a mapped route. */
    drawn: z.boolean().nullish(),
    links: z
      .array(
        z
          .object({
            id,
            /** A place ID from a places layer, or an area ID. */
            from: z.string().max(80),
            to: z.string().max(80),
            label: z.string().max(180),
            detail: text,
            value,
            /** true: a real route (pipeline, rail line). false: a relationship (exports, ownership). */
            physical: z.boolean(),
            /** Places or areas the line passes through, in order (a railway through towns). */
            via: z.array(z.string().max(80)).max(10),
            /** Draw an arrow towards "to" (exports, migration, money flowing). */
            directed: z.boolean(),
          })
          .strict(),
      )
      .max(120),
    sources,
    asOf,
  })
  .strict();
export const zonesLayerSchema = z
  .object({
    id,
    kind: z.literal("zones"),
    options: layerOptionsSchema,
    title: label,
    unit: z.string().max(80),
    /** fill: shaded circles. rings: outlines only, for distance bands (several zones on one anchor). */
    style: z.enum(["fill", "rings"]).default("fill"),
    color,
    /** The teacher's own drawing (its labels are written in full): never a surveyed boundary. */
    drawn: z.boolean().nullish(),
    /** Illustrative polygons from verified anchors, never claimed as surveyed boundaries. */
    polygons: z
      .array(
        z
          .object({
            id,
            anchors: z.array(z.string().max(80)).min(3).max(20),
            label,
            detail: text,
            value,
          })
          .strict(),
      )
      .max(12)
      .nullish(),
    zones: z
      .array(
        z
          .object({
            id,
            /** The place or area at the centre, or a link ID for a corridor along it. */
            anchor: z.string().max(80),
            radiusKm: z.number().min(0.1).max(2000),
            label,
            detail: text,
            value,
          })
          .strict(),
      )
      .max(40),
    sources,
    asOf,
  })
  .strict();
const lonLat = z.tuple([longitude, latitude]);
const lineCoordinates = z.array(lonLat).min(2).max(2000);
const ringCoordinates = z.array(lonLat).min(4).max(2000);
/** A real shape from OpenStreetMap: a route, a river, a park, a lake. */
export const shapeGeometrySchema = z.discriminatedUnion("type", [
  z
    .object({ type: z.literal("LineString"), coordinates: lineCoordinates })
    .strict(),
  z
    .object({
      type: z.literal("MultiLineString"),
      coordinates: z.array(lineCoordinates).max(300),
    })
    .strict(),
  z
    .object({
      type: z.literal("Polygon"),
      coordinates: z.array(ringCoordinates).max(60),
    })
    .strict(),
  z
    .object({
      type: z.literal("MultiPolygon"),
      coordinates: z.array(z.array(ringCoordinates).max(60)).max(120),
    })
    .strict(),
]);
export const shapesLayerSchema = z
  .object({
    id,
    kind: z.literal("shapes"),
    dataRef: id.nullish(),
    labels: z.enum(["auto", "none"]).nullish(),
    options: layerOptionsSchema,
    title: label,
    unit: z.string().max(80),
    /** line: routes and rivers. fill: shaded areas. outline: area borders only. auto: by shape. */
    style: z.enum(["auto", "line", "fill", "outline"]).default("auto"),
    color,
    dash,
    shapes: z
      .array(
        z
          .object({
            id,
            label,
            detail: text,
            value,
            /** The ref find_shapes gave; the service attaches the shape itself. */
            ref: z.string().min(1).max(120),
            geometry: shapeGeometrySchema,
            asset: assetRecordSchema.nullish(),
            evidence: z.array(assetEvidenceSchema).max(12).nullish(),
            /** A found feature's own look, which the layer's colour and dash do not change. */
            look: featureLookSchema.nullish(),
          })
          .strict(),
      )
      .max(120),
    sources,
    asOf,
  })
  .strict();
export const notesLayerSchema = z
  .object({
    id,
    kind: z.literal("notes"),
    options: layerOptionsSchema,
    title: label,
    notes: z
      .array(
        z
          .object({
            id,
            /** The place or area the card is pinned to. */
            anchor: z.string().max(80),
            title: label,
            text: z.string().max(600),
            /** fact, stat (a big figure), quote (from a law or a person), compare, person, organisation. */
            kind: z
              .enum([
                "fact",
                "label",
                "stat",
                "quote",
                "compare",
                "person",
                "organisation",
                "photo",
              ])
              .default("fact"),
            /** A photo from find_images (Wikimedia Commons), or "". */
            image: z
              .string()
              .max(2000)
              .regex(/^(?:|https:\/\/upload\.wikimedia\.org\/\S+)$/)
              .default(""),
            /** The photo's author and licence, as find_images gives them. */
            credit: z.string().max(300).default(""),
            /** The big number on a stat card, with its unit ("15.4 M people"); "" otherwise. */
            figure: z.string().max(40).default(""),
            trend: z.enum(["none", "up", "down", "flat"]).default("none"),
          })
          .strict(),
      )
      .max(12),
    sources,
    asOf,
  })
  .strict();
export const gridLayerSchema = gridRequestSchema
  .extend({
    id,
    kind: z.literal("grid"),
    options: layerOptionsSchema,
    title: label,
    unit: z.literal("people per cell"),
    palette: z.enum(["heat", "purples", "greens"]),
    maximum: z.number().finite().min(1).max(1000000),
    sources,
    asOf,
  })
  .strict();
export type GridLayer = z.infer<typeof gridLayerSchema>;
export const mapLayerSchema = z.discriminatedUnion("kind", [
  areasLayerSchema,
  placesLayerSchema,
  linksLayerSchema,
  zonesLayerSchema,
  notesLayerSchema,
  shapesLayerSchema,
  gridLayerSchema,
  z
    .object({
      id,
      kind: z.literal("features"),
      title: label,
      unit: z.string().max(80),
      featureIds: z.array(id).max(1000),
      style: z.enum([
        "auto",
        "line",
        "fill",
        "outline",
        "heat",
        "bubbles",
        "contour",
      ]),
      color,
      valueField: z.string().max(80).nullable(),
      options: layerOptionsSchema,
      clusterRadius: z.number().min(10).max(100).nullish(),
      sources,
      asOf,
    })
    .strict(),
]);
export type MapLayer = z.infer<typeof mapLayerSchema>;
/** A layer as the AI or a test may send it: new style options can be left out. */
export type MapLayerInput = z.input<typeof mapLayerSchema>;
export type AreasLayer = z.infer<typeof areasLayerSchema>;
export type PlacesLayer = z.infer<typeof placesLayerSchema>;
export type LinksLayer = z.infer<typeof linksLayerSchema>;
export type NotesLayer = z.infer<typeof notesLayerSchema>;
export type ZonesLayer = z.infer<typeof zonesLayerSchema>;
export type ShapesLayer = z.infer<typeof shapesLayerSchema>;

// ------------------------------------------------------------ Docked panels
export const panelKind = z.enum([
  "hierarchy",
  "flow",
  "relationships",
  "chart",
  "timeline",
  "table",
  "comparison",
  "panel",
  "stats",
  "ranking",
  "quote",
  "profile",
  "glossary",
  "quiz",
]);
/** "" or a map element (area ID or place ID) that a panel item points to. */
const mapRef = z.string().max(80);
export const teachingComponentSchema = z
  .object({
    id,
    kind: panelKind,
    title: label,
    text,
    nodes: z
      .array(
        z
          .object({
            id,
            label: z.string().min(1).max(180),
            detail: text,
            mapRef,
          })
          .strict(),
      )
      .max(80),
    edges: z
      .array(
        z
          .object({
            id,
            source: id,
            target: id,
            label: z.string().max(180),
            /** Size of the flow in a Sankey chart; null otherwise. */
            value: value.default(null),
          })
          .strict(),
      )
      .max(160),
    series: z
      .array(
        z
          .object({
            name: z.string().min(1).max(120),
            unit: z.string().max(80),
            points: z
              .array(
                z
                  .object({
                    label: z.string().max(120),
                    value,
                    mapRef: mapRef.nullish(),
                  })
                  .strict(),
              )
              .max(120),
          })
          .strict(),
      )
      .max(6),
    chartType: z.enum([
      "bar",
      "line",
      "pie",
      "stacked",
      "area",
      "scatter",
      "pyramid",
      "treemap",
      "sankey",
      "waterfall",
    ]),
    events: z
      .array(
        z
          .object({
            id,
            date: z.string().max(80),
            label: z.string().max(180),
            detail: text,
            mapRef,
          })
          .strict(),
      )
      .max(80),
    columns: z.array(z.string().max(80)).max(8),
    rows: z
      .array(
        z
          .object({
            id,
            cells: z.array(z.string().max(300)).max(8),
            mapRef,
            value: value.optional(),
            unit: z.string().max(80).nullish(),
            year: z.string().max(20).nullish(),
            trend: z.enum(["none", "up", "down", "flat"]).nullish(),
            approximate: z.boolean().nullish(),
          })
          .strict(),
      )
      .max(60),
    /** Questions for a quiz panel; mapRef is the answer when it is a place or area. */
    questions: z
      .array(
        z
          .object({
            id,
            question: z.string().min(1).max(300),
            options: z.array(z.string().min(1).max(160)).max(5),
            answer: z.number().int().min(0).max(4),
            explain: text,
            mapRef,
          })
          .strict(),
      )
      .max(6)
      .default([]),
    sources,
    asOf,
    highlighted: z.array(id).max(160),
    collapsed: z.array(id).max(80),
  })
  .strict();
export type TeachingComponent = z.infer<typeof teachingComponentSchema>;

// --------------------------------------------------------------------- Tour
export const tourStepSchema = z
  .object({
    id,
    /** Chapter the step belongs to in a longer lesson; "" when there are no chapters. */
    chapter: z.string().max(80).default(""),
    title: label,
    text: z.string().max(700),
    /** The one idea to notice in this section; optional for older saved tours. */
    goal: z.string().max(180).nullish(),
    /** Evidence for the narration, separate from the map geometry's sources. */
    sources: sources.optional(),
    /** A longer explanation behind "Read more"; "" for simple steps. */
    detail: z.string().max(2000).default(""),
    /** Layers shown during this step. */
    layers: z.array(id).max(24),
    /** Areas or places to emphasise. */
    focus: z.array(z.string().max(80)).max(40),
    /** Areas or places the camera frames; empty frames the focus or the shown layers. */
    fit: z.array(z.string().max(80)).max(40),
    /** A docked panel to open alongside this step. */
    panel: id.nullable(),
    /** Key points shown under the narration. */
    points: z.array(z.string().max(200)).max(6),
    /** Numbered cards pinned to the places and areas the narration talks about. */
    callouts: z
      .array(
        z
          .object({
            anchor: z.string().max(80),
            title: z.string().min(1).max(80),
            text: z.string().max(300),
          })
          .strict(),
      )
      .max(8),
    /**
     * Kept bright while everything else is dimmed: countries, regions or places
     * (a place keeps a small circle around it). Empty: no dimming.
     */
    spotlight: z.array(z.string().max(80)).max(12),
    /**
     * Annotations drawn for this step: circle, arrow (to another thing), label,
     * measure (a distance line to another thing), cross (crossed out), pulse,
     * size (the target's outline at true size, moved onto "to").
     */
    marks: z
      .array(
        z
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
              /** A card pinned to the target while a paragraph plays. */
              "note",
              /** An area's or a shape's name in spaced capitals across it. */
              "region",
            ]),
            target: z.string().max(80),
            /** Where an arrow, a measure line or a size outline goes; "" otherwise. */
            to: z.string().max(80),
            /** Up to 80 characters on the map; a note card's text can be longer. */
            text: z.string().max(300),
            color,
            sketch: z.boolean().nullish(),
            /** Note cards: heading, big figure with its unit, and what kind of fact it is. */
            title: z.string().max(120).nullish(),
            figure: z.string().max(40).nullish(),
            category: z
              .enum(["fact", "stat", "organisation", "person", "quote"])
              .nullish(),
          })
          .strict(),
      )
      .max(10)
      .default([]),
    /** Base map for this step; "keep" leaves the learner's choice. plain: a quiet background for data. */
    basemap: z.enum(["keep", "detailed", "terrain", "satellite", "plain"]),
    /** How close the camera goes: whole country, a region, local streets, or one site (a building, a works) filling the view. */
    scale: z.enum(["auto", "country", "region", "local", "site", "wide"]),
    /** flat, tilted for depth, or 3d with terrain relief. */
    view: z.enum(["flat", "tilted", "3d"]).default("flat"),
    buildings: z.boolean().nullish(),
    bearing: z.number().min(-180).max(180).nullish(),
    durationMs: z.number().int().min(0).max(12000).nullish(),
    spotlightStrength: z.number().min(0).max(0.9).nullish(),
    /** How many of the base map's own labels show: all, the main ones, or none. */
    baseLabels: z.enum(["full", "few", "none"]).default("full"),
    /**
     * Swipe between two areas layers (or one layer in two years): left of the
     * divider shows one, right the other.
     */
    compare: z
      .object({
        left: id,
        right: id,
        leftYear: z.string().max(20),
        rightYear: z.string().max(20),
        layout: z.enum(["swipe", "split", "small-maps"]).nullish(),
        extra: z
          .array(z.object({ layer: id, year: z.string().max(20) }).strict())
          .max(2)
          .nullish(),
      })
      .strict()
      .nullable()
      .default(null),
    /** Show the step's marks, callouts and cards one after another. */
    reveal: z.boolean().default(false),
    /** Layer IDs in order; annotations follow the layers. Empty keeps the usual reveal. */
    revealOrder: z.array(id).max(12).nullish(),
    recap: z.boolean().nullish(),
    /** The period (a frame label) shown by areas layers that have frames; "" for their main values. */
    year: z.string().max(20).default(""),
    /** Ask the learner to click the answer on the map. */
    task: z
      .object({
        prompt: z.string().min(1).max(200),
        /** Places or areas that count as right. */
        answers: z.array(z.string().max(80)).max(6),
        explain: z.string().max(400),
      })
      .strict()
      .nullable()
      .default(null),
  })
  .strict();
export type TourStep = z.infer<typeof tourStepSchema>;
/** The longest tour: an in-depth lesson in several chapters. */
export const MAX_STEPS = 60;
/** How much a lesson should cover; "auto" lets the AI decide from the question. */
export const depthSchema = z.enum(["auto", "quick", "standard", "deep"]);
export type Depth = z.infer<typeof depthSchema>;

/** A deliberate map action, independent of rebuilding a lesson or its tour. */
export const mapViewSchema = z
  .object({
    bounds: z
      .tuple([
        z.number().min(-180).max(180),
        z.number().min(-85).max(85),
        z.number().min(-180).max(180),
        z.number().min(-85).max(85),
      ])
      .nullish(),
    center: z
      .tuple([z.number().min(-180).max(180), z.number().min(-85).max(85)])
      .nullish(),
    targets: z.array(z.string().max(80)).max(40),
    scale: z.enum(["auto", "country", "region", "local", "site", "wide"]),
    basemap: z.enum(["keep", "detailed", "terrain", "satellite", "plain"]),
    /** null keeps the tour's layers; [] hides lesson layers. */
    layers: z.array(id).max(24).nullable(),
    /** Optional exact zoom after fitting verified targets. */
    zoom: z.number().min(1).max(18).nullable(),
    bearing: z.number().min(-180).max(180),
    pitch: z.number().min(0).max(60),
    year: z.string().max(20).nullable(),
    durationMs: z.number().int().min(0).max(12000).nullish(),
    buildings: z.boolean().nullish(),
    baseLabels: z.enum(["full", "few", "none"]).nullish(),
  })
  .strict();
export type MapView = z.infer<typeof mapViewSchema>;

/** Actual browser view, supplied to the teacher as data, never a map command. */
export const mapRuntimeSchema = z
  .object({
    center: lonLat,
    zoom: z.number().min(0).max(22),
    bearing: z.number().min(-180).max(180),
    pitch: z.number().min(0).max(65),
    bounds: z.tuple([longitude, latitude, longitude, latitude]),
    basemap: z.enum(["detailed", "terrain", "satellite", "plain", "simple"]),
    year: z.string().max(20).nullable(),
    hiddenCategories: z.array(z.string().max(170)).max(150),
  })
  .strict();
export type MapRuntime = z.infer<typeof mapRuntimeSchema>;

export const teachingDocumentSchema = z
  .object({
    intelligence: intelligenceSchema.optional(),
    layers: z.array(mapLayerSchema).max(72),
    components: z.array(teachingComponentSchema).max(32),
    tour: z
      .object({
        steps: z.array(tourStepSchema).max(MAX_STEPS),
        /** The step on screen; -1 shows everything. */
        current: z
          .number()
          .int()
          .min(-1)
          .max(MAX_STEPS - 1),
      })
      .strict(),
    /** Layers the learner switched off. */
    hidden: z.array(id).max(72),
    categoryFilters: z.array(z.string().max(170)).max(150).default([]),
    selection: z
      .object({
        source: id.nullable(),
        element: z.string().max(80).nullable(),
      })
      .strict(),
    /** Elements to frame and emphasise; a new version moves the camera. */
    focus: z
      .object({
        ids: z.array(z.string().max(80)).max(40),
        version: z.number().int().nonnegative(),
      })
      .strict(),
    mapView: mapViewSchema.nullable().default(null),
  })
  .strict();
export type TeachingDocument = z.infer<typeof teachingDocumentSchema>;

// ----------------------------------------------------------------- Commands
export const teachingCommandSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("set_intelligence"),
      intelligence: intelligenceSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("set_asset_evidence"),
      layer: id,
      element: id,
      facts: z.array(assetEvidenceSchema).max(12),
    })
    .strict(),
  z.object({ type: z.literal("set_map_view"), view: mapViewSchema }).strict(),
  z
    .object({
      type: z.literal("set_category_visibility"),
      layer: id,
      category: z.string().min(1).max(80),
      visible: z.boolean(),
    })
    .strict(),
  z.object({ type: z.literal("set_layer"), layer: mapLayerSchema }).strict(),
  z.object({ type: z.literal("remove_layer"), id }).strict(),
  z
    .object({
      type: z.literal("upsert_component"),
      component: teachingComponentSchema,
    })
    .strict(),
  z.object({ type: z.literal("remove_component"), id }).strict(),
  z
    .object({
      type: z.literal("set_tour"),
      steps: z.array(tourStepSchema).max(MAX_STEPS),
    })
    .strict(),
  z
    .object({
      /** Insert steps into the tour, after the step with this id (null: at the end). */
      type: z.literal("extend_tour"),
      after: id.nullable(),
      steps: z.array(tourStepSchema).min(1).max(MAX_STEPS),
    })
    .strict(),
  z
    .object({
      type: z.literal("go_to_step"),
      index: z
        .number()
        .int()
        .min(-1)
        .max(MAX_STEPS - 1),
    })
    .strict(),
  z
    .object({
      type: z.literal("select"),
      source: id.nullable(),
      element: z.string().max(80).nullable(),
    })
    .strict(),
  z
    .object({
      type: z.literal("highlight_elements"),
      componentId: id,
      ids: z.array(id).max(160),
    })
    .strict(),
  z
    .object({
      type: z.literal("toggle_layer"),
      id,
      visible: z.boolean(),
    })
    .strict(),
  z
    .object({
      type: z.literal("focus_map"),
      ids: z.array(z.string().max(80)).max(40),
    })
    .strict(),
  z.object({ type: z.literal("clear_board") }).strict(),
]);
export type TeachingCommand = z.infer<typeof teachingCommandSchema>;

/** Commands that only change what the learner is looking at. They are not undo steps. */
export const viewCommandTypes = new Set<TeachingCommand["type"]>([
  "go_to_step",
  "select",
  "toggle_layer",
  "focus_map",
  "set_map_view",
  "set_category_visibility",
]);
export function isViewOnly(commands: readonly { type: string }[]) {
  return commands.every((c) =>
    viewCommandTypes.has(c.type as TeachingCommand["type"]),
  );
}

export const emptyTeachingDocument: TeachingDocument = {
  layers: [],
  components: [],
  tour: { steps: [], current: -1 },
  hidden: [],
  categoryFilters: [],
  selection: { source: null, element: null },
  focus: { ids: [], version: 0 },
  mapView: null,
};

export const kindLabels: Record<TeachingComponent["kind"], string> = {
  hierarchy: "Structure",
  flow: "Process",
  relationships: "Connections",
  chart: "Chart",
  timeline: "Timeline",
  table: "Facts",
  comparison: "Comparison",
  panel: "Explanation",
  stats: "Key figures",
  ranking: "Ranking",
  quote: "In their words",
  profile: "Profile",
  glossary: "Glossary",
  quiz: "Quiz",
};

export function newTeachingComponent(
  kind: TeachingComponent["kind"],
): TeachingComponent {
  return {
    id: "panel-" + crypto.randomUUID(),
    kind,
    title:
      kind === "panel" ? "My note" : "New " + kindLabels[kind].toLowerCase(),
    text: "",
    nodes: [],
    edges: [],
    series: [],
    chartType: "bar",
    events: [],
    columns: [],
    rows: [],
    questions: [],
    sources: [],
    asOf: null,
    highlighted: [],
    collapsed: [],
  };
}

type Element = { id: string; label: string; detail: string };
/** Every selectable thing inside a layer. */
export function layerElements(layer: MapLayer): Element[] {
  switch (layer.kind) {
    case "features":
      return layer.featureIds.map((id) => ({ id, label: id, detail: "" }));
    case "areas":
      return layer.areas;
    case "places":
      return layer.places;
    case "links":
      return layer.links.map((l) => ({
        id: l.id,
        label: l.label || l.from + " → " + l.to,
        detail: l.detail,
      }));
    case "zones":
      return [...layer.zones, ...(layer.polygons ?? [])];
    case "notes":
      return layer.notes.map((n) => ({
        id: n.id,
        label: n.title,
        detail: n.text,
      }));
    case "shapes":
      return layer.shapes;
    case "grid":
      return [];
  }
}
/** Every selectable thing inside a docked panel. */
export function componentElements(c: TeachingComponent): Element[] {
  return [
    ...c.nodes,
    ...c.edges.map((e) => ({ id: e.id, label: e.label, detail: "" })),
    ...c.events,
    ...c.rows.map((r) => ({
      id: r.id,
      label: r.cells[0] ?? r.id,
      detail: r.cells.slice(1).join(" · "),
    })),
    ...c.questions.map((q) => ({
      id: q.id,
      label: q.question,
      detail: q.explain,
    })),
  ];
}
/** Marks that point from one thing to another. */
export const markEnds = (m: TourStep["marks"][number]) =>
  m.kind === "arrow" ||
  m.kind === "measure" ||
  m.kind === "size" ||
  (m.kind === "underline" && !!m.to)
    ? [m.target, m.to]
    : [m.target];
/** Shape IDs: real routes and outlines can be pointed at like places. */
export function shapeIds(doc: Pick<TeachingDocument, "layers">) {
  return new Set(
    doc.layers.flatMap((l) =>
      l.kind === "shapes" ? l.shapes.map((s) => s.id) : [],
    ),
  );
}
/** Link IDs: a zone anchored on a link is a corridor along it. */
export function linkIds(doc: Pick<TeachingDocument, "layers">) {
  return new Set(
    doc.layers.flatMap((l) =>
      l.kind === "links" ? l.links.map((k) => k.id) : [],
    ),
  );
}
export function placeIds(doc: Pick<TeachingDocument, "layers">) {
  return new Set(
    doc.layers.flatMap((l) =>
      l.kind === "places" ? l.places.map((p) => p.id) : [],
    ),
  );
}

export function validateTeachingDocument(input: unknown): TeachingDocument {
  const doc = teachingDocumentSchema.parse(input);
  const unique = (ids: string[]) => new Set(ids).size === ids.length;
  if (
    !unique([
      ...doc.layers.map((l) => l.id),
      ...doc.components.map((c) => c.id),
    ])
  )
    throw new Error("Duplicate layer or panel ID");
  const places = placeIds(doc),
    links = linkIds(doc),
    shapes = shapeIds(doc);
  /** A map target is a place or shape on the map, a country code or an area ID. */
  const grids = new Set(
    doc.layers.filter((l) => l.kind === "grid").map((l) => l.id),
  );
  const target = (ref: string) =>
    !!doc.intelligence?.registry.features.some((f) => f.id === ref) ||
    places.has(ref) ||
    shapes.has(ref) ||
    grids.has(ref) ||
    areaId.safeParse(ref).success;
  for (const layer of doc.layers) {
    if (
      layer.kind === "features" &&
      layer.featureIds.some(
        (id) => !doc.intelligence?.registry.features.some((f) => f.id === id),
      )
    )
      throw new Error("Registry feature missing");
    if (layer.kind === "grid") {
      validateGridRequest({
        provider: layer.provider,
        year: layer.year,
        resolution: layer.resolution,
        bounds: layer.bounds,
      });
      if (
        layer.asOf !== String(layer.year) ||
        !layer.sources.some((s) => s.url === WORLDPOP_SOURCE.url)
      )
        throw new Error(
          "A population grid needs its real data year and WorldPop source",
        );
    }
    if ((layer.options?.minZoom ?? 0) > (layer.options?.maxZoom ?? 22))
      throw new Error("Layer minimum zoom must not exceed maximum zoom");
    if (!unique(layerElements(layer).map((e) => e.id)))
      throw new Error("Duplicate element ID in " + layer.title);
    if (
      (layer.kind === "places"
        ? layer.places
        : layer.kind === "shapes"
          ? layer.shapes
          : []
      ).some((item) =>
        item.evidence?.some(
          (fact) =>
            !layer.sources.some((source) => source.url === fact.source.url),
        ),
      )
    )
      throw new Error("Each researched asset fact needs a listed source");
    if (
      layer.kind === "places" &&
      layer.places.some(
        (p) => !layer.sources.some((s) => s.url === p.sourceUrl),
      )
    )
      throw new Error("Each place needs a listed source");
    if (
      layer.kind === "links" &&
      layer.links.some(
        (l) => !target(l.from) || !target(l.to) || !l.via.every(target),
      )
    )
      throw new Error("A link must join places on the map or known areas");
    if (layer.kind === "areas" && layer.style === "bivariate" && !layer.second)
      throw new Error("A bivariate map needs a second figure");
    if (
      layer.kind === "zones" &&
      (layer.zones.some((z) => !target(z.anchor) && !links.has(z.anchor)) ||
        layer.polygons?.some((p) => p.anchors.some((a) => !target(a))))
    )
      throw new Error(
        "A zone must be centred on a place or area, or follow a link",
      );
    if (layer.kind === "notes" && layer.notes.some((n) => !target(n.anchor)))
      throw new Error("A note must be pinned to a place or area");
  }
  for (const c of doc.components) {
    const nodes = new Set(c.nodes.map((n) => n.id));
    const all = componentElements(c).map((e) => e.id),
      elements = new Set(all);
    if (!unique(all)) throw new Error("Duplicate element ID in " + c.title);
    if (c.edges.some((e) => !nodes.has(e.source) || !nodes.has(e.target)))
      throw new Error("Connection endpoint missing");
    if (
      c.highlighted.some((i) => !elements.has(i)) ||
      c.collapsed.some((i) => !nodes.has(i))
    )
      throw new Error("Unknown highlighted or collapsed element");
    if (
      c.chartType === "pie" &&
      c.series.some((s) =>
        s.points.some((p) => p.value !== null && p.value < 0),
      )
    )
      throw new Error("Pie values cannot be negative");
    if (c.questions.some((q) => q.answer >= q.options.length))
      throw new Error("A quiz answer must be one of its options");
    if (
      [
        ...c.nodes,
        ...c.events,
        ...c.rows,
        ...c.questions,
        ...c.series.flatMap((s) => s.points),
      ].some((e) => e.mapRef && !target(e.mapRef))
    )
      throw new Error(
        "A map link must point to a place on the map or a known area",
      );
  }
  const layerIds = new Set(doc.layers.map((l) => l.id)),
    panelIds = new Set(doc.components.map((c) => c.id));
  for (const step of doc.tour.steps) {
    if (step.layers.some((l) => !layerIds.has(l)))
      throw new Error("A tour step shows a missing layer");
    if (step.panel && !panelIds.has(step.panel))
      throw new Error("A tour step opens a missing panel");
    if (
      step.compare &&
      [
        step.compare.left,
        step.compare.right,
        ...(step.compare.extra?.map((e) => e.layer) ?? []),
      ].some((l) => doc.layers.find((x) => x.id === l)?.kind !== "areas")
    )
      throw new Error("A comparison needs two areas layers on the map");
    if (step.compare)
      for (const entry of [
        { layer: step.compare.left, year: step.compare.leftYear },
        { layer: step.compare.right, year: step.compare.rightYear },
        ...(step.compare.extra ?? []),
      ]) {
        const layer = doc.layers.find((l) => l.id === entry.layer);
        if (entry.year && layer && !hasYear(layer, entry.year))
          throw new Error("Comparison year is unavailable for " + layer.title);
      }
    if (step.revealOrder?.some((id) => !step.layers.includes(id)))
      throw new Error("Reveal order must name layers shown in the step");
    if (
      [
        ...step.focus,
        ...step.fit,
        ...step.callouts.map((c) => c.anchor),
        ...step.spotlight,
        ...step.marks.flatMap(markEnds),
        ...(step.task?.answers ?? []),
      ].some((ref) => !target(ref))
    )
      throw new Error(
        "A tour step focuses on something that is not on the map",
      );
  }
  if (!unique(doc.tour.steps.map((s) => s.id)))
    throw new Error("Duplicate tour step ID");
  if (doc.tour.current >= doc.tour.steps.length)
    throw new Error("Tour step missing");
  if (doc.hidden.some((h) => !layerIds.has(h)))
    throw new Error("Unknown hidden layer");
  if (doc.focus.ids.some((ref) => !target(ref)))
    throw new Error("Focus target is not on the map");
  if (doc.mapView?.targets.some((ref) => !target(ref)))
    throw new Error("Map view target is not on the map");
  if (
    doc.mapView?.year &&
    !doc.layers.some((l) => hasYear(l, doc.mapView!.year!))
  )
    throw new Error("Requested year is unavailable in the lesson");
  if (doc.mapView?.layers?.some((ref) => !layerIds.has(ref)))
    throw new Error("Map view layer missing");
  const { source, element } = doc.selection;
  if (source) {
    const layer = doc.layers.find((l) => l.id === source),
      panel = doc.components.find((c) => c.id === source);
    if (!layer && !panel) throw new Error("Selected layer or panel missing");
    const items = layer ? layerElements(layer) : componentElements(panel!);
    if (
      element &&
      !(layer?.kind === "grid" && isGridCellId(element)) &&
      !items.some((e) => e.id === element)
    )
      throw new Error("Selected element missing");
  } else if (element && !target(element))
    throw new Error("Selected element missing");
  validateSceneReferences(doc);
  return doc;
}

const upsert = <T extends { id: string }>(list: T[], item: T) =>
  list.some((x) => x.id === item.id)
    ? list.map((x) => (x.id === item.id ? item : x))
    : [...list, item];

export function reduceTeaching(
  doc: TeachingDocument,
  input: unknown,
): TeachingDocument {
  const commands = z.array(teachingCommandSchema).max(80).parse(input);
  let next: TeachingDocument = { ...doc };
  // A tour set in this same batch starts at step 1, even if steps are added to it.
  let tourSet = false;
  const dropSelection = (container: string) => {
    if (next.selection.source === container)
      next.selection = { source: null, element: null };
  };
  for (const command of commands) {
    switch (command.type) {
      case "set_intelligence":
        next.intelligence = command.intelligence;
        break;
      case "set_asset_evidence": {
        const layer = next.layers.find((item) => item.id === command.layer);
        if (!layer || (layer.kind !== "places" && layer.kind !== "shapes"))
          throw new Error("Asset layer missing");
        const items = layer.kind === "places" ? layer.places : layer.shapes;
        if (!items.some((item) => item.id === command.element))
          throw new Error("Asset missing");
        const sources = [
          ...new Map(
            [...layer.sources, ...command.facts.map((fact) => fact.source)].map(
              (source) => [source.url, source],
            ),
          ).values(),
        ];
        const updated =
          layer.kind === "places"
            ? {
                ...layer,
                sources,
                places: layer.places.map((item) =>
                  item.id === command.element
                    ? { ...item, evidence: command.facts }
                    : item,
                ),
              }
            : {
                ...layer,
                sources,
                shapes: layer.shapes.map((item) =>
                  item.id === command.element
                    ? { ...item, evidence: command.facts }
                    : item,
                ),
              };
        next.layers = upsert(next.layers, updated);
        break;
      }
      case "set_layer": {
        if (
          !next.layers.some((l) => l.id === command.layer.id) &&
          command.layer.options?.visibility === "hidden"
        )
          next.hidden = [...next.hidden, command.layer.id];
        next.layers = upsert(next.layers, command.layer);
        const items = new Set(layerElements(command.layer).map((e) => e.id));
        if (
          next.selection.source === command.layer.id &&
          next.selection.element &&
          !items.has(next.selection.element) &&
          !(
            command.layer.kind === "grid" &&
            isGridCellId(next.selection.element)
          )
        )
          next.selection = { source: null, element: null };
        break;
      }
      case "remove_layer":
        if (!next.layers.some((l) => l.id === command.id))
          throw new Error("Layer missing");
        next.layers = next.layers.filter((l) => l.id !== command.id);
        next.hidden = next.hidden.filter((h) => h !== command.id);
        next.categoryFilters = next.categoryFilters.filter(
          (key) => !key.startsWith(command.id + ":"),
        );
        if (next.mapView?.layers)
          next.mapView = {
            ...next.mapView,
            layers: next.mapView.layers.filter((l) => l !== command.id),
          };
        next.tour = {
          ...next.tour,
          steps: next.tour.steps.map((s) => ({
            ...s,
            layers: s.layers.filter((l) => l !== command.id),
            compare:
              s.compare &&
              (s.compare.left === command.id || s.compare.right === command.id)
                ? null
                : s.compare
                  ? {
                      ...s.compare,
                      extra: s.compare.extra?.filter(
                        (e) => e.layer !== command.id,
                      ),
                    }
                  : s.compare,
            revealOrder: s.revealOrder?.filter((id) => id !== command.id),
          })),
        };
        dropSelection(command.id);
        break;
      case "upsert_component": {
        next.components = upsert(next.components, command.component);
        const items = new Set(
          componentElements(command.component).map((e) => e.id),
        );
        if (
          next.selection.source === command.component.id &&
          next.selection.element &&
          !items.has(next.selection.element)
        )
          next.selection = { source: null, element: null };
        break;
      }
      case "remove_component":
        if (!next.components.some((c) => c.id === command.id))
          throw new Error("Panel missing");
        next.components = next.components.filter((c) => c.id !== command.id);
        next.tour = {
          ...next.tour,
          steps: next.tour.steps.map((s) =>
            s.panel === command.id ? { ...s, panel: null } : s,
          ),
        };
        dropSelection(command.id);
        break;
      case "set_tour":
        next.mapView = null;
        tourSet = true;
        next.tour = {
          steps: command.steps,
          current: command.steps.length ? 0 : -1,
        };
        next.focus = { ids: [], version: next.focus.version + 1 };
        break;
      case "extend_tour": {
        next.mapView = null;
        const steps = next.tour.steps;
        const at = command.after
          ? steps.findIndex((s) => s.id === command.after) + 1
          : steps.length;
        if (command.after && at === 0) throw new Error("Tour step missing");
        if (steps.length + command.steps.length > MAX_STEPS)
          throw new Error("The tour is too long");
        next.tour = {
          steps: [...steps.slice(0, at), ...command.steps, ...steps.slice(at)],
          // Show the first new step when the learner asked for this detail.
          current: tourSet ? next.tour.current : at,
        };
        next.focus = { ids: [], version: next.focus.version + 1 };
        break;
      }
      case "go_to_step":
        next.mapView = null;
        if (command.index >= next.tour.steps.length)
          throw new Error("Tour step missing");
        next.tour = { ...next.tour, current: command.index };
        next.focus = { ids: [], version: next.focus.version + 1 };
        // Each scene hides what its part doesn't use; the overview shows the
        // whole lesson again, apart from layers that start switched off.
        if (command.index < 0 && next.intelligence?.tour?.sections.length) {
          next.hidden = next.layers
            .filter((l) => l.options?.visibility === "hidden")
            .map((l) => l.id);
          next.categoryFilters = [];
          next.intelligence = {
            ...next.intelligence,
            filters: [],
            isolated: [],
          };
        }
        break;
      case "select":
        next.selection = { source: command.source, element: command.element };
        break;
      case "highlight_elements": {
        const target = next.components.find(
          (c) => c.id === command.componentId,
        );
        if (!target) throw new Error("Panel missing");
        next.components = next.components.map((c) =>
          c === target ? { ...c, highlighted: command.ids } : c,
        );
        break;
      }
      case "toggle_layer":
        if (!next.layers.some((l) => l.id === command.id))
          throw new Error("Layer missing");
        if (
          command.visible &&
          !visibleLayers(next).some((l) => l.id === command.id)
        ) {
          const step = next.tour.steps[next.tour.current];
          next.mapView = {
            targets: [],
            scale: step?.scale ?? "auto",
            basemap: "keep",
            zoom: null,
            bearing: 0,
            pitch: 0,
            year: null,
            ...next.mapView,
            layers: [
              ...new Set([
                ...(next.mapView?.layers ??
                  step?.layers ??
                  next.layers.map((l) => l.id)),
                command.id,
              ]),
            ],
          };
        }
        next.hidden = command.visible
          ? next.hidden.filter((h) => h !== command.id)
          : [...new Set([...next.hidden, command.id])];
        break;
      case "focus_map":
        next.focus = { ids: command.ids, version: next.focus.version + 1 };
        if (next.mapView && command.ids.length)
          next.mapView = {
            ...next.mapView,
            targets: command.ids,
            bounds: null,
            center: null,
            zoom: null,
          };
        break;
      case "set_map_view":
        next.mapView = command.view;
        if (command.view.layers)
          next.hidden = next.hidden.filter(
            (l) => !command.view.layers!.includes(l),
          );
        next.focus = { ids: [], version: next.focus.version + 1 };
        break;
      case "set_category_visibility": {
        const layer = next.layers.find((l) => l.id === command.layer);
        const categories =
          layer?.kind === "places"
            ? layer.places.map((p) => p.category)
            : layer?.kind === "areas"
              ? layer.areas.map((a) => a.category)
              : [];
        if (!categories.includes(command.category))
          throw new Error("Category missing from layer");
        const key = command.layer + ":" + command.category;
        next.categoryFilters = command.visible
          ? next.categoryFilters.filter((c) => c !== key)
          : [...new Set([...next.categoryFilters, key])];
        break;
      }
      case "clear_board":
        next = {
          ...emptyTeachingDocument,
          focus: { ids: [], version: next.focus.version + 1 },
        };
        break;
    }
  }
  if (
    next.intelligence &&
    commands.some(
      (c) => c.type === "remove_component" || c.type === "remove_layer",
    )
  ) {
    next.intelligence = structuredClone(next.intelligence);
    const layers = new Set(next.layers.map((l) => l.id)),
      panels = new Set(next.components.map((c) => c.id));
    const prune = (scene: import("./tour-schema").MapScene) => {
      scene.layers = scene.layers.filter((id) => layers.has(id));
      scene.layerStyles = scene.layerStyles.filter((s) =>
        layers.has(s.layerId),
      );
      scene.filters = scene.filters.filter((f) => layers.has(f.layerId));
      scene.componentHighlights = scene.componentHighlights?.filter((h) =>
        panels.has(h.componentId),
      );
      if (scene.panelId && !panels.has(scene.panelId)) {
        scene.panelId = null;
        scene.primary = "map";
      }
      if (
        scene.selection.source &&
        !layers.has(scene.selection.source) &&
        !panels.has(scene.selection.source)
      )
        scene.selection = { source: null, element: null };
    };
    for (const section of next.intelligence.tour?.sections ?? []) {
      prune(section.scene);
      section.teachingActions = section.teachingActions
        .filter(
          (a) =>
            a.operation !== "map.teach.showPanel" || panels.has(a.args.panelId),
        )
        .filter(
          (a) =>
            a.operation !== "map.teach.highlight" ||
            !a.args.componentId ||
            panels.has(a.args.componentId),
        )
        .filter(
          (a) =>
            a.operation !== "map.compose.filter" ||
            layers.has(a.args.filter.layerId),
        )
        .map((a) =>
          a.operation === "map.teach.reveal"
            ? {
                ...a,
                args: {
                  layerIds: a.args.layerIds.filter((id) => layers.has(id)),
                },
              }
            : a,
        );
    }
    next.intelligence.bookmarks.forEach((b) => prune(b.scene));
    next.intelligence.filters = next.intelligence.filters.filter((f) =>
      layers.has(f.layerId),
    );
    next.intelligence.layerGroups = next.intelligence.layerGroups.map((g) => ({
      ...g,
      layerIds: g.layerIds.filter((id) => layers.has(id)),
    }));
    next.intelligence.primary =
      next.intelligence.tour?.sections.find(
        (s) => s.id === next.tour.steps[next.tour.current]?.id,
      )?.scene.primary ?? "map";
  }
  validateTeachingDocument(next);
  return next;
}

/** Layers on screen: the current tour step's layers, or every layer when showing everything. */
export function visibleLayers(doc: TeachingDocument) {
  const step = doc.tour.steps[doc.tour.current];
  const layers = doc.mapView?.layers ?? step?.layers;
  const order = doc.intelligence?.layerGroups.find(
    (g) => g.id === "display-order",
  )?.layerIds;
  return doc.layers
    .filter(
      (l) =>
        !doc.hidden.includes(l.id) &&
        (l.options?.visibility === "always" ||
          !layers ||
          layers.includes(l.id)) &&
        (l.options?.visibility !== "tour" || !!step),
    )
    .sort((a, b) => (order ? order.indexOf(a.id) - order.indexOf(b.id) : 0));
}
/**
 * Areas and places the camera should frame now: a learner's focus request, the
 * step's fit list, its specific focus/callouts, or everything the step shows.
 * An empty map-view target list preserves the learner's camera.
 */
export function framingIds(doc: TeachingDocument) {
  if (doc.focus.ids.length) return doc.focus.ids;
  if (doc.mapView) return doc.mapView.targets;
  const step = doc.tour.steps[doc.tour.current];
  if (step?.fit.length) return step.fit;
  // A focused site must not be framed together with every marker in its layer.
  if (step?.focus.length) return step.focus;
  if (step?.callouts.length) return step.callouts.map((c) => c.anchor);
  const shown = visibleLayers(doc).flatMap((l) =>
    l.kind === "areas"
      ? l.areas.map((a) => a.id)
      : l.kind === "places"
        ? l.places.map((p) => p.id)
        : l.kind === "grid"
          ? [l.id]
          : l.kind === "shapes"
            ? l.shapes.map((s) => s.id)
            : l.kind === "features"
              ? l.featureIds
              : [],
  );
  return shown.length ? shown : (step?.focus ?? []);
}
/** Elements drawn with extra emphasis now. */
export function emphasisIds(doc: TeachingDocument) {
  const step = doc.tour.steps[doc.tour.current];
  return new Set([
    ...(step?.focus ?? []),
    ...(step?.callouts.map((c) => c.anchor) ?? []),
    ...(step?.marks.flatMap(markEnds) ?? []),
    ...doc.focus.ids,
    ...(doc.mapView?.targets ?? []),
  ]);
}
