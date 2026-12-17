"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import { MAP_WORKER_URL } from "@/lib/map-runtime";
import {
  drawRegistryLayers,
  filterLessonFeatures,
  REGISTRY_LAYERS,
} from "@/lib/map-registry-renderer";
import { useTeaching } from "@/lib/teaching-store";
import { useExplorer } from "@/lib/store";
import {
  emphasisIds,
  framingIds,
  visibleLayers,
  type MapLayer,
  type TeachingDocument,
} from "@/lib/teaching";
import {
  areaFeatures,
  areaName,
  atTrueSize,
  bearing,
  bivariateColor,
  classColor,
  clipToSide,
  circlePolygon,
  distanceKm,
  dotValue,
  dotsIn,
  geometryAnchor,
  geometryBounds,
  groundWidth,
  hatchImage,
  luminance,
  mergeBounds,
  namedColor,
  featureStyle,
  paletteRamp,
  placeColors,
  placeRadius,
  placeSpots,
  rampColor,
  rampDiverging,
  shortNumber,
  valueRange,
  HIGHLIGHT,
  type Bounds,
} from "@/lib/map-geometry";
import {
  activeFrame,
  areaAccent,
  areaRamp,
  areaValues,
  categoryColorMap,
  dashStyle,
  hiddenCategory,
  isHatched,
  layerMaxAbs,
  layerRange,
} from "@/lib/map-style";
import {
  ICON_CSS_SIZE,
  ICON_PIXEL_RATIO,
  iconName,
  placeIconImages,
} from "@/lib/map-icons";
import {
  lessonBaseLabels,
  lessonStyle,
  terrainSource,
  type LessonBase,
} from "@/lib/lesson-basemaps";
import LayerLegend from "./LayerLegend";
import LocatorInset, { locatorShows } from "./LocatorInset";
import MapEffects from "./MapEffects";
import TourBar from "./TourBar";
import MapInspector from "./MapInspector";
import ComparisonMaps from "./ComparisonMaps";
import { PopulationGridOverlay } from "./PopulationGrid";
import {
  formatMapNumber,
  labelName,
  markerScale,
  layerAtZoom,
} from "@/lib/map-tool-options";
import { styleLessonFeatures } from "@/lib/lesson-layer-style";
import {
  sharedBorder,
  penLines,
  sketchLine,
  illustrativeHull,
} from "@/lib/map-annotations";
import { showBuildings } from "@/lib/map-buildings";
import {
  lessonCameraKey,
  lessonCameraBounds,
  lessonCameraPadding,
} from "@/lib/lesson-camera";
import { currentSection } from "@/lib/tour-runtime";
maplibregl.setWorkerUrl(MAP_WORKER_URL);
const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };
const SOURCES = [
  "lesson-countries",
  "lesson-areas",
  "lesson-dots",
  "lesson-heat",
  "lesson-focus",
  "lesson-zones",
  "lesson-corridors",
  "lesson-shapes",
  "lesson-links",
  "lesson-arrows",
  "lesson-places",
  "lesson-labels",
  "lesson-mask-shape",
  "lesson-spot-shape",
  "lesson-marks",
  "lesson-leaders",
  "lesson-line-labels",
  "lesson-shared-borders",
];
const CLICKABLE = [
  ...REGISTRY_LAYERS,
  "lesson-places",
  "lesson-arrows",
  "lesson-links-physical",
  "lesson-links-concept",
  "lesson-links-dotted",
  "lesson-corridors",
  "lesson-shapes-line",
  "lesson-shapes-line-dashed",
  "lesson-shapes-line-dotted",
  "lesson-shapes-line-construction",
  "lesson-shapes-fill",
  "lesson-zones-fill",
  "lesson-areas-fill",
];
const AREA_REF = /^(?:[A-Z]{2}|[a-z]{2}-[a-z0-9-]+)$/;
let worldData: Promise<FeatureCollection> | null = null;
const world = () =>
  (worldData ??= fetch("/data/countries.geojson")
    .then((r) => (r.ok ? r.json() : EMPTY))
    .catch(() => EMPTY));

/** Every area ID the current view needs a shape for. */
function neededAreas(doc: TeachingDocument, layers: MapLayer[]) {
  const ids = new Set<string>();
  const places = new Set(
    doc.layers.flatMap((l) =>
      l.kind === "places"
        ? l.places.map((p) => p.id)
        : l.kind === "grid"
          ? [l.id]
          : l.kind === "shapes"
            ? l.shapes.map((s) => s.id)
            : [],
    ),
  );
  const add = (ref: string) => {
    if (ref && !places.has(ref)) ids.add(ref);
  };
  for (const l of layers) {
    if (l.kind === "areas")
      l.borders?.forEach((b) => {
        ids.add(b.from);
        ids.add(b.to);
      });
    if (l.kind === "areas") l.areas.forEach((a) => ids.add(a.id));
    if (l.kind === "links")
      l.links.forEach((k) => [k.from, k.to, ...k.via].forEach(add));
    if (l.kind === "zones") {
      l.zones.forEach((z) => add(z.anchor));
      l.polygons?.forEach((p) => p.anchors.forEach(add));
    }
    if (l.kind === "notes") l.notes.forEach((n) => add(n.anchor));
  }
  const step = doc.tour.steps[doc.tour.current];
  step?.callouts.forEach((c) => add(c.anchor));
  step?.spotlight.forEach(add);
  step?.marks.forEach((m) => (add(m.target), add(m.to)));
  step?.task?.answers.forEach(add);
  // Both sides of a comparison are drawn, whichever layers the step lists.
  if (step?.compare)
    for (const l of doc.layers)
      if (
        l.kind === "areas" &&
        [step.compare.left, step.compare.right].includes(l.id)
      )
        l.areas.forEach((a) => ids.add(a.id));
  emphasisIds(doc).forEach(add);
  framingIds(doc).forEach(add);
  if (doc.selection.element && !doc.selection.source)
    add(doc.selection.element);
  return [...ids].filter((id) => AREA_REF.test(id));
}

const MARK = "#ffb347";
/** The whole world, with holes cut for the spotlight. */
const WORLD: Position[] = [
  [-180, -85],
  [180, -85],
  [180, 85],
  [-180, 85],
  [-180, -85],
];
const signedArea = (ring: Position[]) =>
  ring.reduce((sum, [x, y], i) => {
    const [nx, ny] = ring[(i + 1) % ring.length];
    return sum + (nx - x) * (ny + y);
  }, 0);
/** A hole must wind the opposite way to the outer ring to be cut out. */
const asHole = (ring: Position[]) =>
  Math.sign(signedArea(ring)) === Math.sign(signedArea(WORLD))
    ? [...ring].reverse()
    : ring;
/** A gentle curve from a to b, so arcs and gestures read as such, not as routes. */
function curve(
  a: [number, number],
  b: [number, number],
  bend = 0.2,
): [number, number][] {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const control: [number, number] = [
    a[0] + dx / 2 - dy * bend,
    a[1] + dy / 2 + dx * bend,
  ];
  const points: [number, number][] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    points.push([
      (1 - t) ** 2 * a[0] + 2 * (1 - t) * t * control[0] + t ** 2 * b[0],
      (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * control[1] + t ** 2 * b[1],
    ]);
  }
  return points;
}
/** Lower raised terrain before the base map changes. MapLibre refuses to change
 * terrain while a style loads, and terrain drawn over a loading style fails
 * (no projection yet), which can stop the map drawing at all. */
function layFlat(m: maplibregl.Map) {
  try {
    if (m.getTerrain()) m.setTerrain(null);
  } catch {
    // A base map is still loading; MapLibre lays the map flat when the next one loads.
  }
}
type Ring = { el: HTMLElement; bounds: Bounds | null };
/** Lift callout cards that would cover each other, so every card stays readable. */
function declutter(markers: maplibregl.Marker[]) {
  const base: [number, number] = [0, -10];
  for (const m of markers) m.setOffset(base);
  const placed: DOMRect[] = [];
  for (const m of markers) {
    let rect = m.getElement().getBoundingClientRect();
    let lift = 0;
    for (let tries = 0; tries < 6; tries++) {
      const hit = placed.find(
        (r) =>
          rect.left < r.right &&
          r.left < rect.right &&
          rect.top < r.bottom &&
          r.top < rect.bottom,
      );
      if (!hit) break;
      const step = rect.bottom - hit.top + 6;
      lift += step;
      rect = new DOMRect(rect.x, rect.y - step, rect.width, rect.height);
    }
    if (lift) m.setOffset([base[0], base[1] - lift]);
    placed.push(rect);
  }
}
/** Map controls sit across the top of the map; a card pinned near the top hangs
 * below its point instead of sliding under them. A card that would run off the
 * side of the map, or under the overview map, slides sideways while its pointer
 * stays on the place. */
const CONTROLS_BAND = 56,
  EDGE = 8;
function keepCardsInView(m: maplibregl.Map, cards: maplibregl.Marker[]) {
  const container = m.getContainer(),
    frame = container.getBoundingClientRect(),
    inset = container.parentElement
      ?.querySelector(".locator-inset")
      ?.getBoundingClientRect(),
    // The overview map's corner, with a little space around it.
    overview = inset?.width
      ? {
          left: inset.left - frame.left - EDGE,
          top: inset.top - frame.top - EDGE,
          bottom: inset.bottom - frame.top + EDGE,
        }
      : null;
  for (const card of cards) {
    const el = card.getElement(),
      width = el.offsetWidth,
      height = el.offsetHeight;
    if (!height) continue;
    const at = m.project(card.getLngLat()),
      // A little slack stops a card flipping back and forth at the edge.
      room =
        at.y -
        10 -
        height -
        (el.classList.contains("below") ? CONTROLS_BAND + 8 : CONTROLS_BAND),
      below = room < 0,
      top = below ? at.y + 10 : at.y - 10 - height,
      left = at.x - width / 2;
    let shift = Math.max(
      EDGE - left,
      Math.min(0, frame.width - EDGE - left - width),
    );
    if (
      overview &&
      top < overview.bottom &&
      top + height > overview.top &&
      left + shift + width > overview.left
    )
      shift = Math.min(shift, overview.left - left - width);
    // The pointer stays on the card.
    const reach = width / 2 - 14;
    shift = Math.round(Math.max(-reach, Math.min(reach, shift)));
    const lift = below ? height + 10 : -10,
      offset = card.getOffset();
    el.classList.toggle("below", below);
    if (offset.x !== shift || offset.y !== lift) card.setOffset([shift, lift]);
    if (shift) el.style.setProperty("--pointer", width / 2 - shift + "px");
    else el.style.removeProperty("--pointer");
  }
}
/** Circle marks enclose their area at any zoom; a place gets a fixed ring. */
function sizeRings(m: maplibregl.Map, rings: Ring[]) {
  for (const { el, bounds } of rings) {
    let size = 56;
    if (bounds) {
      const a = m.project([bounds[0], bounds[1]]),
        b = m.project([bounds[2], bounds[3]]);
      size = Math.min(
        900,
        Math.max(48, Math.hypot(a.x - b.x, a.y - b.y) * 1.02 + 18),
      );
    }
    el.style.width = el.style.height = size + "px";
  }
}

/** A small arrow image for directed links, drawn once per style. */
function arrowImage() {
  const size = 32,
    canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(size / 2, 3);
  ctx.lineTo(size - 5, size - 5);
  ctx.lineTo(size / 2, size - 11);
  ctx.lineTo(5, size - 5);
  ctx.closePath();
  ctx.fill();
  return ctx.getImageData(0, 0, size, size);
}
/** Dash patterns that step along a line, for animated flows. */
const FLOW_DASHES = [
  [0, 4, 3],
  [0.5, 4, 2.5],
  [1, 4, 2],
  [1.5, 4, 1.5],
  [2, 4, 1],
  [2.5, 4, 0.5],
  [3, 4, 0],
  [0, 0.5, 3, 3.5],
  [0, 1, 3, 3],
  [0, 1.5, 3, 2.5],
  [0, 2, 3, 2],
  [0, 2.5, 3, 1.5],
  [0, 3, 3, 1],
  [0, 3.5, 3, 0.5],
];
const fmtValue = (n: number) =>
  Math.abs(n) >= 1e4
    ? shortNumber(n)
    : n.toLocaleString(undefined, { maximumFractionDigits: 2 });
const ordinal = (n: number) =>
  n +
  (n % 100 >= 11 && n % 100 <= 13
    ? "th"
    : (["th", "st", "nd", "rd"][n % 10] ?? "th"));

/** Lesson sources and layers; added again after every base-map change. */
function installLessonLayers(
  m: maplibregl.Map,
  ownLand: boolean,
  font: string[],
  countries: FeatureCollection,
  icons: Map<string, ImageData>,
) {
  // Fills sit under the base map's own labels so place names stay readable.
  const firstSymbol = m.getStyle()?.layers.find((l) => l.type === "symbol")?.id;
  // Adding is idempotent, so a repeated style event cannot add a layer twice.
  const add = (spec: maplibregl.AddLayerObject, before?: string) => {
    if (!m.getLayer(spec.id)) m.addLayer(spec, before);
  };
  for (const id of SOURCES)
    if (!m.getSource(id))
      m.addSource(id, {
        type: "geojson",
        data: id === "lesson-countries" ? countries : EMPTY,
      });
  if (!m.hasImage("lesson-arrow"))
    m.addImage("lesson-arrow", arrowImage(), { sdf: true });
  if (!m.hasImage("lesson-hatch")) m.addImage("lesson-hatch", hatchImage());
  for (const [name, data] of icons)
    if (!m.hasImage(name))
      m.addImage(name, data, { pixelRatio: ICON_PIXEL_RATIO });
  if (ownLand) {
    add(
      {
        id: "simple-land",
        type: "fill",
        source: "lesson-countries",
        paint: { "fill-color": "#22382f", "fill-opacity": 0.9 },
      },
      firstSymbol,
    );
    add(
      {
        id: "simple-borders",
        type: "line",
        source: "lesson-countries",
        paint: { "line-color": "#6f8f7f", "line-width": 0.7 },
      },
      firstSymbol,
    );
  }
  // The spotlight dims the base map, never the lesson's own colours.
  add(
    {
      id: "lesson-mask",
      type: "fill",
      source: "lesson-mask-shape",
      paint: { "fill-color": "#04080a", "fill-opacity": 0.6 },
    },
    firstSymbol,
  );
  add(
    {
      id: "lesson-areas-fill",
      type: "fill",
      source: "lesson-areas",
      paint: {
        "fill-color": ["get", "fill"],
        "fill-opacity": ["get", "opacity"],
      },
    },
    firstSymbol,
  );
  add(
    {
      id: "lesson-areas-hatch",
      type: "fill",
      source: "lesson-areas",
      filter: ["==", ["get", "hatched"], true],
      paint: {
        "fill-pattern": "lesson-hatch",
        "fill-opacity": ["*", ["coalesce", ["get", "opacity"], 0.7], 0.7],
      },
    },
    firstSymbol,
  );
  add(
    {
      id: "lesson-dots",
      type: "circle",
      source: "lesson-dots",
      paint: {
        "circle-color": ["get", "color"],
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 3, 1.3, 8, 2.6],
        "circle-opacity": 0.85,
      },
    },
    firstSymbol,
  );
  add(
    {
      id: "lesson-heat",
      type: "heatmap",
      source: "lesson-heat",
      paint: {
        "heatmap-weight": ["get", "weight"],
        "heatmap-intensity": [
          "interpolate",
          ["linear"],
          ["zoom"],
          2,
          0.8,
          9,
          2,
        ],
        "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 2, 14, 9, 38],
        "heatmap-opacity": 0.82,
        "heatmap-color": [
          "interpolate",
          ["linear"],
          ["heatmap-density"],
          0,
          "rgba(0,0,0,0)",
          0.15,
          "#2f7a6b",
          0.4,
          "#7fb069",
          0.65,
          "#e9c46a",
          0.85,
          "#f08a4b",
          1,
          "#ffe0b3",
        ],
      },
    },
    firstSymbol,
  );
  add(
    {
      id: "lesson-zones-fill",
      type: "fill",
      source: "lesson-zones",
      paint: {
        "fill-color": ["get", "color"],
        "fill-opacity": ["get", "opacity"],
      },
    },
    firstSymbol,
  );
  add(
    {
      id: "lesson-corridors",
      type: "line",
      source: "lesson-corridors",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["get", "color"],
        "line-opacity": ["coalesce", ["get", "opacity"], 0.22],
        // Grows with the map so it always covers the same ground distance.
        "line-width": [
          "interpolate",
          ["exponential", 2],
          ["zoom"],
          0,
          ["get", "w0"],
          22,
          ["*", ["get", "w0"], 4194304],
        ],
      },
    },
    firstSymbol,
  );
  add(
    {
      id: "lesson-shapes-fill",
      type: "fill",
      source: "lesson-shapes",
      filter: ["==", ["get", "fillable"], true],
      paint: {
        "fill-color": ["get", "fill"],
        "fill-opacity": ["get", "opacity"],
      },
    },
    firstSymbol,
  );
  add({
    id: "lesson-spotlight",
    type: "line",
    source: "lesson-spot-shape",
    paint: { "line-color": "#f4f8f2", "line-width": 2, "line-opacity": 0.9 },
  });
  const dashed = (
    id: string,
    source: string,
    dash: "solid" | "dashed" | "dotted",
    extra: Partial<maplibregl.LineLayerSpecification> = {},
  ) =>
    add({
      id,
      type: "line",
      source,
      filter: ["==", ["get", "dash"], dash],
      layout: {
        "line-join": "round",
        ...(dash === "dotted" ? { "line-cap": "round" as const } : {}),
      },
      ...extra,
      paint: {
        "line-color": ["get", "line"],
        "line-width": ["get", "lineWidth"],
        // A found feature's line has its own opacity; its fill keeps "opacity".
        "line-opacity": [
          "coalesce",
          ["get", "lineOpacity"],
          ["get", "opacity"],
          1,
        ],
        ...(dash === "dashed"
          ? { "line-dasharray": [3, 2] }
          : dash === "dotted"
            ? { "line-dasharray": [0.2, 2] }
            : {}),
        ...(extra.paint ?? {}),
      },
    } as maplibregl.AddLayerObject);
  dashed("lesson-areas-line", "lesson-areas", "solid");
  dashed("lesson-areas-line-dashed", "lesson-areas", "dashed");
  dashed("lesson-areas-line-dotted", "lesson-areas", "dotted");
  dashed("lesson-zones-line", "lesson-zones", "dashed");
  dashed("lesson-zones-ring", "lesson-zones", "solid");
  add({
    id: "lesson-focus-line",
    type: "line",
    source: "lesson-focus",
    paint: {
      "line-color": HIGHLIGHT,
      "line-width": 3,
      "line-dasharray": [2, 1],
    },
  });
  dashed("lesson-links-physical", "lesson-links", "solid", {
    layout: { "line-cap": "round", "line-join": "round" },
  });
  dashed("lesson-links-concept", "lesson-links", "dashed");
  dashed("lesson-links-dotted", "lesson-links", "dotted");
  dashed("lesson-shapes-line", "lesson-shapes", "solid", {
    layout: { "line-cap": "round", "line-join": "round" },
  });
  dashed("lesson-shapes-line-dashed", "lesson-shapes", "dashed");
  dashed("lesson-shapes-line-dotted", "lesson-shapes", "dotted");
  // Found features: short dashes for one under construction, sleepers along a railway.
  add({
    id: "lesson-shapes-line-construction",
    type: "line",
    source: "lesson-shapes",
    filter: ["==", ["get", "dash"], "construction"],
    paint: {
      "line-color": ["get", "line"],
      "line-width": ["get", "lineWidth"],
      "line-opacity": ["coalesce", ["get", "lineOpacity"], 1],
      "line-dasharray": [1.2, 0.9],
    },
  });
  add({
    id: "lesson-shapes-ticks",
    type: "line",
    source: "lesson-shapes",
    filter: ["==", ["get", "ticks"], true],
    paint: {
      "line-color": ["get", "line"],
      "line-width": ["+", ["get", "lineWidth"], 5],
      "line-opacity": ["coalesce", ["get", "lineOpacity"], 1],
      "line-dasharray": [0.18, 2.2],
    },
  });
  dashed("lesson-shared-borders-solid", "lesson-shared-borders", "solid");
  dashed("lesson-shared-borders-dashed", "lesson-shared-borders", "dashed");
  dashed("lesson-shared-borders-dotted", "lesson-shared-borders", "dotted");
  for (const source of ["lesson-links", "lesson-shared-borders"])
    add({
      id: source + "-option-glow",
      type: "line",
      source,
      filter: ["==", ["get", "glow"], true],
      paint: {
        "line-color": ["get", "line"],
        "line-width": ["+", ["get", "lineWidth"], 7],
        "line-blur": 4,
        "line-opacity": 0.45,
      },
    });
  for (const source of ["lesson-areas", "lesson-shapes", "lesson-zones"]) {
    if (source !== "lesson-areas")
      add({
        id: source + "-option-hatch",
        type: "fill",
        source,
        filter: ["==", ["get", "hatched"], true],
        paint: {
          "fill-pattern": "lesson-hatch",
          "fill-opacity": ["coalesce", ["get", "opacity"], 0.4],
        },
      });
    add({
      id: source + "-option-glow",
      type: "line",
      source,
      filter: ["==", ["get", "glow"], true],
      paint: {
        "line-color": ["coalesce", ["get", "line"], "#ffd479"],
        "line-width": 10,
        "line-blur": 5,
        "line-opacity": 0.45,
      },
    });
  }
  add(
    {
      id: "lesson-area-heights",
      type: "fill-extrusion",
      source: "lesson-areas",
      filter: [">", ["coalesce", ["get", "height"], 0], 0],
      paint: {
        "fill-extrusion-height": ["get", "height"],
        "fill-extrusion-color": ["get", "fill"],
        "fill-extrusion-opacity": 0.8,
      },
    },
    firstSymbol,
  );
  add({
    id: "lesson-leaders",
    type: "line",
    source: "lesson-leaders",
    paint: { "line-color": "#d8e8df", "line-width": 1, "line-opacity": 0.7 },
  });
  add({
    id: "lesson-line-labels",
    type: "symbol",
    source: "lesson-line-labels",
    layout: {
      "symbol-placement": "line",
      "text-field": ["get", "text"],
      "text-font": font,
      "text-size": 12,
    },
    paint: {
      "text-color": "#f4f8f2",
      "text-halo-color": "#071013",
      "text-halo-width": 1.8,
    },
  });
  add({
    id: "lesson-links-flow",
    type: "line",
    source: "lesson-links",
    filter: ["==", ["get", "animated"], true],
    paint: {
      "line-color": "#ffffff",
      "line-opacity": 0.75,
      "line-width": ["*", ["get", "lineWidth"], 0.55],
      "line-dasharray": FLOW_DASHES[0],
    },
  });
  add({
    id: "lesson-marks-glow",
    type: "line",
    source: "lesson-marks",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": ["get", "color"],
      "line-width": 10,
      "line-opacity": 0.25,
      "line-blur": 4,
    },
  });
  add({
    id: "lesson-marks",
    type: "line",
    source: "lesson-marks",
    filter: ["!=", ["get", "kind"], "measure"],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": ["get", "color"], "line-width": 3.5 },
  });
  add({
    id: "lesson-marks-measure",
    type: "line",
    source: "lesson-marks",
    filter: ["==", ["get", "kind"], "measure"],
    paint: {
      "line-color": ["get", "color"],
      "line-width": 2.5,
      "line-dasharray": [2, 1.4],
    },
  });
  add({
    id: "lesson-arrows",
    type: "symbol",
    source: "lesson-arrows",
    layout: {
      "icon-image": "lesson-arrow",
      "icon-size": ["get", "size"],
      "icon-rotate": ["get", "bearing"],
      "icon-rotation-alignment": "map",
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
    },
    paint: {
      "icon-color": ["get", "color"],
      "icon-opacity": ["coalesce", ["get", "opacity"], 1],
    },
  });
  add({
    id: "lesson-places",
    type: "circle",
    source: "lesson-places",
    paint: {
      "circle-color": ["get", "color"],
      "circle-radius": ["get", "radius"],
      "circle-opacity": ["get", "opacity"],
      "circle-stroke-color": ["get", "stroke"],
      "circle-stroke-width": ["get", "strokeWidth"],
      "circle-stroke-opacity": ["coalesce", ["get", "opacity"], 1],
    },
  });
  add(
    {
      id: "lesson-place-glow",
      type: "circle",
      source: "lesson-places",
      filter: ["==", ["get", "glow"], true],
      paint: {
        "circle-color": ["get", "color"],
        "circle-radius": ["+", ["get", "radius"], 9],
        "circle-blur": 0.9,
        "circle-opacity": 0.6,
      },
    },
    "lesson-places",
  );
  add(
    {
      id: "lesson-place-approximate",
      type: "circle",
      source: "lesson-places",
      filter: ["==", ["get", "approximate"], true],
      paint: {
        "circle-color": ["get", "color"],
        "circle-radius": ["+", ["get", "radius"], 5],
        "circle-opacity": 0.18,
        "circle-stroke-color": ["get", "color"],
        "circle-stroke-width": 0.7,
      },
    },
    "lesson-places",
  );
  add({
    id: "lesson-place-icons",
    type: "symbol",
    source: "lesson-places",
    filter: ["!=", ["get", "icon"], ""],
    layout: {
      "icon-image": ["get", "icon"],
      "icon-size": ["get", "iconSize"],
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
    },
    paint: { "icon-opacity": ["coalesce", ["get", "opacity"], 1] },
  });
  add({
    id: "lesson-place-ranks",
    type: "symbol",
    source: "lesson-places",
    filter: ["!=", ["get", "rank"], ""],
    layout: {
      "text-field": ["get", "rank"],
      "text-font": font,
      "text-size": 12,
      "text-allow-overlap": true,
      "text-ignore-placement": true,
    },
    paint: {
      "text-color": ["get", "rankColor"],
      "text-opacity": ["coalesce", ["get", "opacity"], 1],
    },
  });
  add({
    id: "lesson-labels",
    type: "symbol",
    source: "lesson-labels",
    layout: {
      "text-field": ["get", "text"],
      "text-font": [
        "case",
        ["==", ["get", "bold"], true],
        ["literal", font.map((f) => f.replace(/Regular|Book/, "Bold"))],
        ["literal", font],
      ],
      "text-size": ["get", "size"],
      "text-anchor": ["get", "anchor"],
      "text-offset": ["get", "offset"],
      "text-max-width": 9,
      "text-line-height": 1.15,
      "symbol-sort-key": ["get", "rank"],
      "text-padding": 3,
    },
    paint: {
      "text-color": ["get", "color"],
      "text-opacity": ["coalesce", ["get", "opacity"], 1],
      "text-halo-color": "#071013",
      "text-halo-width": ["coalesce", ["get", "halo"], 1.8],
    },
  });
  // Dedicated front copies move only the requested layer's features above the others.
  for (const spec of [...m.getStyle().layers])
    if (
      "source" in spec &&
      typeof spec.source === "string" &&
      [
        "lesson-areas",
        "lesson-shapes",
        "lesson-zones",
        "lesson-links",
        "lesson-places",
      ].includes(spec.source) &&
      ["fill", "line", "circle", "symbol"].includes(spec.type)
    ) {
      const filter =
        "filter" in spec && spec.filter
          ? ["all", spec.filter, ["==", ["get", "front"], 1]]
          : ["==", ["get", "front"], 1];
      add(
        {
          ...spec,
          id: "lesson-front-" + spec.id,
          filter,
        } as maplibregl.AddLayerObject,
        "lesson-labels",
      );
    }
}

export default function LearnMap() {
  const doc = useTeaching((s) => s.document);
  const learnerFrame = useTeaching((s) => s.frame);
  const hiddenCats = useTeaching((s) => s.document.categoryFilters);
  const hover = useTeaching((s) => s.hover);
  const country = useExplorer((s) => s.country);
  const ref = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<maplibregl.Map | null>(null),
    [styleVersion, setStyleVersion] = useState(0),
    [error, setError] = useState("");
  const [base, setBase] = useState<LessonBase>("detailed"),
    [keyless, setKeyless] = useState(false);
  const font = useRef(lessonStyle("detailed").font);
  const baseRef = useRef<LessonBase>("detailed");
  const keylessRef = useRef(false);
  const geometry = useRef(new Map<string, Feature>());
  const markers = useRef<maplibregl.Marker[]>([]);
  const [drawn, setDrawn] = useState(0);
  const [locatorReference, setLocatorReference] = useState<
    [number, number] | null
  >(null);
  const [viewZoom, setViewZoom] = useState(3);
  const [buildingStatus, setBuildingStatus] = useState("off");
  const [dragVersion, setDragVersion] = useState(0);
  const draggedMarks = useRef(new Map<string, [number, number]>());
  const drawnFor = useRef("");
  const rings = useRef<Ring[]>([]);
  const callouts = useRef<maplibregl.Marker[]>([]);
  const cards = useRef<maplibregl.Marker[]>([]);
  const cardFrame = useRef(0);
  const timers = useRef<number[]>([]);
  // Compare swipe: features for each side, clipped at the divider as the map moves.
  const compareData = useRef<{
    base: Feature[];
    west: Feature[];
    east: Feature[];
  } | null>(null);
  const dividerRef = useRef(0.5);
  const [divider, setDivider] = useState(0.5);
  const clipFrame = useRef(0);
  const applyCompare = useCallback((m: maplibregl.Map | null) => {
    const data = compareData.current;
    const source = m?.getSource("lesson-areas") as
      maplibregl.GeoJSONSource | undefined;
    if (!m || !source) return;
    if (!data) return;
    const canvas = m.getCanvas();
    const lng = m.unproject([
      (canvas.clientWidth || 1) * dividerRef.current,
      (canvas.clientHeight || 1) / 2,
    ]).lng;
    const side = (features: Feature[], which: "west" | "east") =>
      features.flatMap((f): Feature[] => {
        const g = clipToSide(f.geometry, lng, which);
        return g ? [{ ...f, geometry: g }] : [];
      });
    source.setData({
      type: "FeatureCollection",
      features: [
        ...data.base,
        ...side(data.west, "west"),
        ...side(data.east, "east"),
      ],
    });
  }, []);
  const scheduleCompare = useCallback(
    (m: maplibregl.Map | null) => {
      cancelAnimationFrame(clipFrame.current);
      clipFrame.current = requestAnimationFrame(() => applyCompare(m));
    },
    [applyCompare],
  );

  // Start the map once.
  useEffect(() => {
    if (!ref.current) return;
    let m: maplibregl.Map;
    const first = lessonStyle("detailed");
    try {
      m = new maplibregl.Map({
        container: ref.current,
        center: country.center,
        zoom: Math.max(1.5, country.zoom - 0.3),
        minZoom: 1,
        maxZoom: 18,
        maxPitch: 65,
        renderWorldCopies: false,
        attributionControl: false,
        style: first.style,
      });
    } catch {
      setError(
        "Your browser could not start the map. Check that hardware acceleration is on.",
      );
      return;
    }
    setMap(m);
    m.addControl(
      new maplibregl.NavigationControl({ showCompass: false }),
      "top-right",
    );
    m.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        customAttribution:
          '<a href="https://www.naturalearthdata.com/about/terms-of-use/" target="_blank" rel="noreferrer">Natural Earth</a> · <a href="https://www.geoboundaries.org/" target="_blank" rel="noreferrer">geoBoundaries</a>',
      }),
      "bottom-right",
    );
    m.addControl(
      new maplibregl.ScaleControl({ maxWidth: 110, unit: "metric" }),
      "bottom-right",
    );
    m.on("move", () => {
      sizeRings(m, rings.current);
      if (cards.current.length) {
        cancelAnimationFrame(cardFrame.current);
        cardFrame.current = requestAnimationFrame(() =>
          keepCardsInView(m, cards.current),
        );
      }
      if (compareData.current) {
        cancelAnimationFrame(clipFrame.current);
        clipFrame.current = requestAnimationFrame(() => applyCompare(m));
      }
    });
    const recordView = () => {
      declutter(callouts.current);
      const c = m.getCenter(),
        b = m.getBounds();
      const store = useTeaching.getState();
      const lng = (v: number) => Math.max(-180, Math.min(180, v));
      const lat = (v: number) => Math.max(-85, Math.min(85, v));
      const runtime = {
        center: [lng(c.lng), lat(c.lat)] as [number, number],
        zoom: m.getZoom(),
        bearing: ((m.getBearing() + 540) % 360) - 180,
        pitch: m.getPitch(),
        bounds: [
          lng(b.getWest()),
          lat(b.getSouth()),
          lng(b.getEast()),
          lat(b.getNorth()),
        ] as [number, number, number, number],
        basemap: baseRef.current,
        year:
          store.frame ??
          store.document.mapView?.year ??
          store.document.tour.steps[store.document.tour.current]?.year ??
          null,
        hiddenCategories: store.document.categoryFilters.slice(0, 150),
      };
      store.setMapRuntime(runtime);
      // Public camera status also makes real camera movement verifiable in UI checks.
      m.getContainer().dataset.camera = JSON.stringify({
        center: runtime.center,
        zoom: runtime.zoom,
        bearing: runtime.bearing,
        pitch: runtime.pitch,
      });
    };
    m.on("moveend", recordView);
    m.on("zoomend", () => setViewZoom(m.getZoom()));
    m.on("idle", recordView);
    // If the detailed map cannot load (no key, offline, quota), use OpenStreetMap.
    let loaded = false;
    const fallback = () => {
      if (loaded) return;
      setKeyless(true);
      keylessRef.current = true;
      const next = lessonStyle(baseRef.current, true);
      font.current = next.font;
      layFlat(m);
      // A full reload (not a diff) so lesson layers are re-added on "style.load".
      m.setStyle(next.style, { diff: false });
    };
    const timer = setTimeout(fallback, 12000);
    m.on("error", (event) => {
      // Never log provider URLs: they can contain the browser key.
      if (/^(?:layers|sources)\.lesson-/.test(event.error?.message ?? ""))
        m.getContainer().dataset.lessonStyleError =
          "Lesson style validation failed";
      if (!loaded) fallback();
    });
    let generation = 0;
    m.on("style.load", async () => {
      loaded = true;
      clearTimeout(timer);
      const mine = ++generation;
      const [countries, icons] = await Promise.all([
        world(),
        placeIconImages().catch(() => new Map<string, ImageData>()),
      ]);
      // A newer base map may have started loading while the shapes were fetched.
      if (mine !== generation || !m.getStyle()) return;
      installLessonLayers(
        m,
        !!lessonStyle(baseRef.current, keylessRef.current || undefined).ownLand,
        font.current,
        countries,
        icons,
      );
      // For checks: how many layers the loaded base style has, and which base it is.
      m.getContainer().dataset.styleLayers = String(
        m.getStyle()?.layers.length ?? 0,
      );
      m.getContainer().dataset.base = baseRef.current;
      setStyleVersion((v) => v + 1);
    });
    for (const layer of CLICKABLE) {
      m.on("mouseenter", layer, () => (m.getCanvas().style.cursor = "pointer"));
      m.on("mouseleave", layer, () => (m.getCanvas().style.cursor = ""));
    }
    // Hover: a short tooltip with the name, value and rank.
    const tip = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      className: "map-tip",
      offset: 12,
      maxWidth: "260px",
    });
    const hover = window.matchMedia("(hover: hover)").matches;
    m.on("mousemove", (event) => {
      if (!hover) return;
      const hit = m.queryRenderedFeatures(event.point, {
        layers: CLICKABLE.filter((l) => m.getLayer(l)),
      })[0];
      const text = hit?.properties?.tip;
      if (text) tip.setLngLat(event.lngLat).setText(String(text)).addTo(m);
      else tip.remove();
    });
    m.getCanvas().addEventListener("mouseleave", () => tip.remove());
    m.on("click", (event) => {
      const clusterLayers = (m.getStyle()?.layers ?? [])
        .filter(
          (l) => l.id.startsWith("lesson-cluster-") && !l.id.endsWith("-count"),
        )
        .map((l) => l.id);
      const clustered = clusterLayers.length
        ? m.queryRenderedFeatures(event.point, { layers: clusterLayers })[0]
        : null;
      if (clustered?.properties?.cluster_id != null) {
        const source = m.getSource(
          clustered.source,
        ) as maplibregl.GeoJSONSource;
        source
          .getClusterExpansionZoom(clustered.properties.cluster_id)
          .then((zoom) => {
            if (clustered.geometry.type === "Point")
              m.easeTo({
                center: clustered.geometry.coordinates as [number, number],
                zoom,
              });
          });
        return;
      }
      const hit = m.queryRenderedFeatures(event.point, {
        layers: [...CLICKABLE, ...clusterLayers].filter((l) => m.getLayer(l)),
      })[0];
      const store = useTeaching.getState();
      const step = store.document.tour.steps[store.document.tour.current];
      // A step that asks the learner to find something on the map.
      if (step?.task && hit?.properties?.id)
        store.answerTask(String(hit.properties.id));
      if (hit?.properties?.id && hit.properties.layer)
        store.noteMapClick(
          String(hit.properties.id),
          String(hit.properties.tip ?? "").split(" · ")[0],
        );
      if (hit?.properties?.id && hit.properties.layer)
        store.apply([
          {
            type: "select",
            source: hit.properties.layer,
            element: hit.properties.id,
          },
        ]);
      else if (
        store.document.selection.element ||
        store.document.selection.source
      )
        store.apply([{ type: "select", source: null, element: null }]);
    });
    const observer = new ResizeObserver(() => m.resize());
    observer.observe(ref.current);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(cardFrame.current);
      observer.disconnect();
      markers.current.forEach((n) => n.remove());
      tip.remove();
      m.remove();
    };
    // The map is created once; later changes are drawn by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Change the base map (by the learner, or by a tour step).
  const switchBase = (next: LessonBase) => {
    if (!map || next === baseRef.current) return;
    baseRef.current = next;
    setBase(next);
    const style = lessonStyle(next, keyless || undefined);
    font.current = style.font;
    layFlat(map);
    // A full reload (not a diff) so lesson layers are re-added on "style.load".
    map.setStyle(style.style, { diff: false });
  };
  const step = doc.tour.steps[doc.tour.current];
  const stepBase = doc.mapView?.basemap ?? step?.basemap ?? "keep";
  useEffect(() => {
    if (stepBase !== "keep") switchBase(stepBase);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepBase, doc.tour.current, map]);
  // A new step shows its own period again.
  useEffect(() => {
    useTeaching.getState().setFrame(null);
  }, [doc.tour.current, step?.id]);

  // 3D steps raise the terrain, as does a camera tilted over the terrain base
  // map (a relief shot); other views lay the map flat again.
  const stepView = doc.mapView
    ? base === "terrain" && doc.mapView.pitch >= 30
      ? "3d"
      : "flat"
    : (step?.view ?? "flat");
  const buildings = doc.mapView?.buildings ?? step?.buildings ?? false;
  useEffect(() => {
    if (!map || !styleVersion) return;
    try {
      setBuildingStatus(showBuildings(map, buildings));
    } catch {
      setBuildingStatus("unavailable");
    }
  }, [map, styleVersion, buildings]);
  useEffect(() => {
    if (!map || !styleVersion) return;
    try {
      if (stepView === "3d") {
        if (!map.getSource("lesson-dem"))
          map.addSource("lesson-dem", terrainSource(keyless || undefined));
        map.setTerrain({ source: "lesson-dem", exaggeration: 1.4 });
      } else if (map.getTerrain()) map.setTerrain(null);
    } catch {
      // Without elevation tiles the step still works as a tilted view.
    }
  }, [map, styleVersion, stepView, keyless]);

  // How many of the base map's own labels show in this step.
  const stepLabels = doc.mapView?.baseLabels ?? step?.baseLabels ?? "full";
  const baseVisibility = useRef(new Map<string, string>());
  useEffect(() => {
    if (!map || !styleVersion) return;
    baseVisibility.current = new Map();
  }, [map, styleVersion]);
  useEffect(() => {
    const style = map?.getStyle();
    if (!map || !styleVersion || !style) return;
    const minor =
      /poi|road|transit|housenumber|aerodrome|airport|water.?name|waterway|park|landuse|landcover|mountain|peak|building|ferry|rail|highway|path|bridge|tunnel/i;
    for (const layer of style.layers) {
      if (layer.type !== "symbol" || layer.id.startsWith("lesson-")) continue;
      const saved = baseVisibility.current;
      if (!saved.has(layer.id))
        saved.set(
          layer.id,
          String(map.getLayoutProperty(layer.id, "visibility") ?? "visible"),
        );
      const keep =
        stepLabels === "full" ||
        (stepLabels === "few" &&
          !minor.test(
            layer.id +
              " " +
              ("source-layer" in layer ? layer["source-layer"] : ""),
          ));
      map.setLayoutProperty(
        layer.id,
        "visibility",
        keep ? (saved.get(layer.id) as "visible" | "none") : "none",
      );
    }
  }, [map, styleVersion, stepLabels]);

  const shown = useMemo(() => visibleLayers(doc), [doc]);
  const emphasis = useMemo(() => {
    const ids = emphasisIds(doc);
    return hover ? new Set([...ids, hover]) : ids;
  }, [doc, hover]);

  // Draw the visible lesson.
  useEffect(() => {
    if (!map || !styleVersion || !map.getSource("lesson-areas")) return;
    drawRegistryLayers(map, doc, shown, font.current, emphasis);
    let cancelled = false;
    const { source: selSource, element: selElement } = doc.selection;
    const isSelected = (layer: string, id: string) =>
      selElement === id && (selSource === layer || !selSource);
    const step = doc.tour.steps[doc.tour.current];
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    timers.current.forEach((t) => clearTimeout(t));
    timers.current = [];
    areaFeatures(neededAreas(doc, shown)).then((shapes) => {
      if (cancelled || !map.getSource("lesson-areas")) return;
      for (const [id, f] of shapes) geometry.current.set(id, f);
      for (const feature of doc.intelligence?.registry.features ?? [])
        geometry.current.set(feature.id, {
          type: "Feature",
          geometry: feature.geometry as Geometry,
          properties: {},
        });
      const anchor = new Map<string, [number, number]>();
      for (const l of doc.layers)
        if (l.kind === "places")
          for (const p of l.places) anchor.set(p.id, [p.longitude, p.latitude]);
      const shapeGeometry = new Map<string, Geometry>();
      for (const l of doc.layers)
        if (l.kind === "shapes")
          for (const sh of l.shapes) {
            shapeGeometry.set(sh.id, sh.geometry as Geometry);
            const a = geometryAnchor(sh.geometry as Geometry);
            if (a) anchor.set(sh.id, a);
          }
      for (const [id, f] of geometry.current) {
        const a = geometryAnchor(f.geometry);
        if (a && !anchor.has(id)) anchor.set(id, a);
      }
      const pendingLayers = new Map<string, Feature[]>();
      const revealLayers =
        step?.reveal && !reduced ? (step.revealOrder ?? []) : [];
      let revealedLayers = 0;
      const set = (id: string, features: Feature[]) => {
        const styled = filterLessonFeatures(
          doc,
          styleLessonFeatures(id, features, doc.layers, map.getZoom()),
        );
        if (
          revealLayers.length &&
          styled.some((f) => revealLayers.includes(f.properties?.layer))
        )
          pendingLayers.set(id, styled);
        (map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData({
          type: "FeatureCollection",
          features: styled.filter(
            (f) =>
              !revealLayers.includes(f.properties?.layer) ||
              revealLayers.indexOf(f.properties?.layer) < revealedLayers,
          ),
        });
      };
      const dimOthers = emphasis.size > 0;
      const labels: Feature[] = [];
      const leaders: Feature[] = [],
        lineLabels: Feature[] = [];
      let drawingLayer: MapLayer | null = null;
      type LabelStyle = {
        size?: "small" | "medium" | "large";
        place?: "auto" | "above" | "below" | "left" | "right";
      };
      const SIZES = { small: -1.5, medium: 0, large: 2.5 };
      const PLACES = {
        auto: ["top", [0, 0.9]],
        below: ["top", [0, 0.9]],
        above: ["bottom", [0, -0.9]],
        left: ["right", [-0.9, 0]],
        right: ["left", [0.9, 0]],
      } as const;
      const labelFeature = (
        at: [number, number],
        text: string,
        rank: number,
        kind: "place" | "area",
        lit: boolean,
        style: LabelStyle = {},
      ): Feature => {
        const [anchorAt, offset] =
          kind === "place" ||
          (drawingLayer?.options?.labels?.placement &&
            drawingLayer.options.labels.placement !== "auto")
            ? PLACES[
                drawingLayer?.options?.labels?.placement ??
                  style.place ??
                  "auto"
              ]
            : ["center", [0, 0]];
        return {
          type: "Feature",
          geometry: { type: "Point", coordinates: at },
          properties: {
            layer: drawingLayer?.id ?? "",
            halo: drawingLayer?.options?.labels?.halo === false ? 0 : 1.8,
            bold: drawingLayer?.options?.labels?.weight === "bold",
            text,
            rank: lit ? 0 : rank,
            size:
              (lit ? 14 : kind === "area" ? 11.5 : 12) +
              SIZES[
                drawingLayer?.options?.labels?.size ?? style.size ?? "medium"
              ],
            color: lit ? "#fff3c4" : kind === "area" ? "#e4efe6" : "#f4f8f2",
            anchor: anchorAt,
            offset,
          },
        };
      };
      const label = (
        at: [number, number],
        text: string,
        rank: number,
        kind: "place" | "area",
        lit: boolean,
        style: LabelStyle = {},
      ) => {
        labels.push(labelFeature(at, text, rank, kind, lit, style));
        if (drawingLayer?.options?.labels?.leader) {
          const p = map.project(at),
            [where] =
              PLACES[
                drawingLayer.options.labels.placement ?? style.place ?? "auto"
              ];
          const q = map.unproject([
            p.x + (where === "left" ? 28 : where === "right" ? -28 : 0),
            p.y + (where === "bottom" ? -24 : where === "top" ? 24 : 0),
          ]);
          leaders.push({
            type: "Feature",
            geometry: { type: "LineString", coordinates: [at, [q.lng, q.lat]] },
            properties: { layer: drawingLayer.id },
          });
        }
      };

      // Spotlight: dim everything except the step's countries, regions or places.
      // Holes must not overlap, or the cut-out breaks: regions inside a spotlit
      // country are covered by it, and places share circles or sit inside an area.
      const holes: Position[][] = [],
        spots: Feature[] = [],
        spotAreas: Geometry[] = [],
        spotPoints: [number, number][] = [];
      const spotIds = step?.spotlight ?? [];
      const countries = new Set(spotIds.filter((id) => /^[A-Z]{2}$/.test(id)));
      for (const ref of spotIds) {
        const f = shapes.get(ref) ?? geometry.current.get(ref);
        if (
          f &&
          (f.geometry.type === "Polygon" || f.geometry.type === "MultiPolygon")
        ) {
          if (
            !/^[A-Z]{2}$/.test(ref) &&
            countries.has(ref.slice(0, 2).toUpperCase())
          )
            continue;
          const parts =
            f.geometry.type === "Polygon"
              ? [f.geometry.coordinates]
              : f.geometry.coordinates;
          for (const part of parts) holes.push(part[0]);
          spotAreas.push(f.geometry);
          spots.push({ type: "Feature", geometry: f.geometry, properties: {} });
        } else {
          const at = anchor.get(ref);
          if (at) spotPoints.push(at);
        }
      }
      for (const spot of placeSpots(spotPoints, spotAreas))
        holes.push(circlePolygon(spot.center, spot.radiusKm));
      set(
        "lesson-mask-shape",
        holes.length
          ? [
              {
                type: "Feature",
                geometry: {
                  type: "Polygon",
                  coordinates: [WORLD, ...holes.map(asHole)],
                },
                properties: {},
              },
            ]
          : [],
      );
      set("lesson-spot-shape", spots);
      if (map.getLayer("lesson-mask"))
        map.setPaintProperty(
          "lesson-mask",
          "fill-opacity",
          step?.spotlightStrength ?? 0.6,
        );

      // Areas: heat, diverging, categories, highlight, outline or dots.
      const areas: Feature[] = [],
        dots: Feature[] = [],
        drawnAreas = new Set<string>();
      const compare = step?.compare ?? null;
      const west: Feature[] = [],
        east: Feature[] = [];
      type Pass = {
        l: (typeof doc.layers)[number];
        side: "west" | "east" | null;
        year: string | null;
      };
      const passes: Pass[] = shown
        .filter(
          (l) => !compare || (l.id !== compare.left && l.id !== compare.right),
        )
        .map((l) => ({ l, side: null, year: null }));
      if (compare)
        for (const [id, side, year] of [
          [compare.left, "west", compare.leftYear],
          [compare.right, "east", compare.rightYear],
        ] as const) {
          const l = doc.layers.find((x) => x.id === id);
          if (l) passes.push({ l, side, year });
        }
      for (const { l, side, year } of passes) {
        if (l.kind !== "areas") continue;
        drawingLayer = l;
        const frame =
          year !== null
            ? l.frames.some((f) => f.label === year)
              ? year
              : null
            : activeFrame(
                l,
                learnerFrame,
                doc.mapView?.year ?? step?.year ?? "",
              );
        const values = areaValues(l, frame);
        const range = layerRange(l),
          maxAbs = layerMaxAbs(l),
          ramp = areaRamp(l),
          colors = categoryColorMap(l),
          accent = areaAccent(l),
          dash = dashStyle(l.dash, "solid");
        const numeric =
          l.style === "heat" ||
          l.style === "diverging" ||
          l.style === "dots" ||
          l.style === "bivariate";
        const second = new Map(
          (l.second?.values ?? []).map((v) => [v.id, v.value]),
        );
        const secondRange = valueRange([...second.values()]);
        // Rank for tooltips: 1st = highest value.
        const ranked = [...values]
          .filter((e): e is [string, number] => e[1] !== null)
          .sort((a, b) => b[1] - a[1]);
        const rankOf = new Map(ranked.map(([id], i) => [id, i + 1]));
        if (l.style === "dots") {
          const per =
            l.options?.dotsPer ??
            dotValue(ranked.reduce((s, [, v]) => s + Math.max(0, v), 0));
          for (const [id, v] of ranked) {
            const f = shapes.get(id);
            if (f && v > 0)
              for (const p of dotsIn(f.geometry, v, per, l.id + id))
                dots.push({
                  type: "Feature",
                  geometry: { type: "Point", coordinates: p },
                  properties: {
                    layer: l.id,
                    color:
                      colors.get(
                        l.areas.find((a) => a.id === id)?.category ?? "",
                      ) ?? accent,
                  },
                });
          }
        }
        const labelMode =
          l.labels === "auto" ? (numeric ? "values" : "names") : l.labels;
        for (const a of l.areas) {
          if (
            l.style === "categories" &&
            a.category &&
            hiddenCategory(hiddenCats, l, a.category)
          )
            continue;
          const f = shapes.get(a.id);
          if (!f) continue;
          drawnAreas.add(a.id);
          const v = values.get(a.id) ?? null;
          const lit = emphasis.has(a.id),
            chosen = isSelected(l.id, a.id);
          const v2 = second.get(a.id) ?? null;
          const fill =
            l.style === "heat"
              ? l.breaks.length
                ? classColor(v, l.breaks, ramp)
                : rampColor(v, range, ramp)
              : l.style === "bivariate"
                ? bivariateColor(v, v2, range, secondRange)
                : l.style === "diverging"
                  ? rampDiverging(v, maxAbs, ramp)
                  : l.style === "categories"
                    ? (colors.get(a.category) ?? "#56615f")
                    : l.style === "dots"
                      ? "#0d1a21"
                      : accent;
          const opacity =
            l.style === "bivariate"
              ? 0.72
              : l.style === "highlight"
                ? 0.32
                : l.style === "outline"
                  ? 0.04
                  : l.style === "dots"
                    ? 0.14
                    : 0.58;
          const rank = rankOf.get(a.id);
          const tip = [
            (a.label === a.id ? areaName(a.id) : a.label) +
              (numeric && v !== null
                ? ": " +
                  (a.approximate ? "≈ " : "") +
                  formatMapNumber(v, l.unit, l.options)
                : ""),
            numeric && rank && ranked.length > 2
              ? ordinal(rank) + " of " + ranked.length
              : "",
            l.style === "bivariate" && v2 !== null && l.second
              ? l.second.title +
                ": " +
                fmtValue(v2) +
                (l.second.unit ? " " + l.second.unit : "")
              : "",
            frame ?? l.asOf ?? "",
            l.style === "categories" ? a.category : "",
          ]
            .filter(Boolean)
            .join(" · ");
          (side === "west" ? west : side === "east" ? east : areas).push({
            type: "Feature",
            geometry: f.geometry,
            properties: {
              layer: l.id,
              id: a.id,
              tip,
              height:
                l.options?.extrusion && v !== null && range
                  ? (Math.max(0, v) / Math.max(1, range.max)) *
                    l.options.extrusion.maxHeight
                  : 0,
              fill,
              opacity: l.borders?.length
                ? 0
                : chosen
                  ? Math.min(0.85, opacity + 0.2)
                  : dimOthers && !lit
                    ? opacity * 0.4
                    : opacity,
              hatched: isHatched(l, a) || (numeric && v === null),
              dash:
                l.style === "outline" || l.style === "highlight"
                  ? dash
                  : "solid",
              line: chosen
                ? "#ffffff"
                : lit
                  ? "#fff3c4"
                  : l.style === "highlight" || l.style === "outline"
                    ? accent
                    : "#cfe3d5",
              lineWidth: l.borders?.length
                ? 0
                : chosen
                  ? 3.2
                  : lit
                    ? 2.6
                    : l.style === "outline"
                      ? 2.8
                      : l.style === "highlight"
                        ? 2
                        : 0.7,
            },
          });
          const at = anchor.get(a.id);
          // The two sides of a comparison are read from the colours and the hover tips.
          if (at && !side && (labelMode !== "none" || lit || chosen)) {
            const valueText =
              labelMode === "values" && numeric && v !== null
                ? "\n" +
                  (l.style === "diverging" && v > 0 ? "+" : "") +
                  (a.approximate ? "≈ " : "") +
                  formatMapNumber(v, "", l.options)
                : l.style === "categories" &&
                    labelMode !== "names" &&
                    a.category
                  ? "\n" + a.category
                  : "";
            label(
              at,
              labelName(a, l.options) + valueText,
              20,
              "area",
              lit || chosen,
              {
                size: l.labelSize,
              },
            );
          }
        }
      }
      if (compare) {
        compareData.current = {
          base: styleLessonFeatures(
            "lesson-areas",
            areas,
            doc.layers,
            map.getZoom(),
          ),
          west: styleLessonFeatures(
            "lesson-areas",
            west,
            doc.layers,
            map.getZoom(),
          ),
          east: styleLessonFeatures(
            "lesson-areas",
            east,
            doc.layers,
            map.getZoom(),
          ),
        };
        applyCompare(map);
      } else {
        compareData.current = null;
        set("lesson-areas", areas);
      }
      set("lesson-dots", dots);
      const shared: Feature[] = [];
      for (const l of shown)
        if (l.kind === "areas" && l.borders?.length) {
          for (const pair of l.borders) {
            const a = shapes.get(pair.from),
              b = shapes.get(pair.to);
            if (!a || !b) continue;
            for (const coordinates of sharedBorder(a.geometry, b.geometry))
              shared.push({
                type: "Feature",
                geometry: { type: "LineString", coordinates },
                properties: {
                  layer: l.id,
                  id: pair.from,
                  line: areaAccent(l),
                  lineWidth: l.options?.width ?? 3,
                  dash: dashStyle(l.dash, "solid"),
                  tip:
                    "Shared border: " +
                    areaName(pair.from) +
                    " / " +
                    areaName(pair.to),
                },
              });
          }
        }
      set("lesson-shared-borders", shared);
      // Outlines for focused or callout areas that no layer draws.
      const extra = [
        ...emphasis,
        ...(selElement && !selSource ? [selElement] : []),
      ].filter((id) => !drawnAreas.has(id) && shapes.has(id));
      set(
        "lesson-focus",
        extra.map((id) => ({
          type: "Feature" as const,
          geometry: shapes.get(id)!.geometry,
          properties: { id },
        })),
      );
      for (const id of extra) {
        const at = anchor.get(id);
        // Spotlit areas are outlined already; label only the ones focused on.
        if (at && !step?.spotlight.includes(id))
          label(at, areaName(id), 5, "area", true);
      }

      // Link paths first: zones can follow a link as a corridor.
      const linkPaths = new Map<string, [number, number][]>();
      for (const l of shown) {
        if (l.kind !== "links") continue;
        for (const k of l.links) {
          const path = [k.from, ...k.via, k.to].map((r) => anchor.get(r));
          if (path.some((p) => !p)) continue;
          const coords = path as [number, number][];
          linkPaths.set(
            k.id,
            l.curved && coords.length === 2
              ? curve(coords[0], coords[1], 0.18)
              : coords,
          );
        }
      }
      // Also links in hidden layers, so a corridor still has its route.
      for (const l of doc.layers)
        if (l.kind === "links")
          for (const k of l.links)
            if (!linkPaths.has(k.id)) {
              const path = [k.from, ...k.via, k.to].map((r) => anchor.get(r));
              if (!path.some((p) => !p))
                linkPaths.set(k.id, path as [number, number][]);
            }

      // Real shapes: routes and rivers as lines, parks and lakes as areas.
      const shapeFeatures: Feature[] = [];
      const shapeLines = new Map<string, [number, number][]>();
      for (const l of doc.layers)
        if (l.kind === "shapes")
          for (const sh of l.shapes) {
            const g = sh.geometry;
            const lines =
              g.type === "LineString"
                ? [g.coordinates]
                : g.type === "MultiLineString"
                  ? g.coordinates
                  : [];
            if (lines.length)
              shapeLines.set(
                sh.id,
                lines.reduce((a, b) => (b.length > a.length ? b : a)) as [
                  number,
                  number,
                ][],
              );
          }
      for (const l of shown) {
        if (l.kind !== "shapes") continue;
        drawingLayer = l;
        for (const sh of l.shapes) {
          const isLine = sh.geometry.type.includes("Line");
          const style =
            l.style === "auto" ? (isLine ? "line" : "fill") : l.style;
          const lit = emphasis.has(sh.id),
            chosen = isSelected(l.id, sh.id);
          if (sh.look) {
            // A found feature: the look of its kind and status, whatever the layer's colour.
            const f = featureStyle(sh.look);
            const shade = chosen ? "#ffffff" : lit ? "#fff3c4" : f.color;
            shapeFeatures.push({
              type: "Feature",
              geometry: sh.geometry as Geometry,
              properties: {
                layer: l.id,
                id: sh.id,
                // The label already says a status other than in use.
                tip: [sh.label, sh.look.kind, l.asOf ?? ""]
                  .filter(Boolean)
                  .join(" · "),
                fillable: !isLine && style !== "line" && style !== "outline",
                fill: shade,
                opacity: dimOthers && !lit ? 0.06 : f.fillOpacity,
                lineOpacity: dimOthers && !lit ? 0.3 : f.lineOpacity,
                line: shade,
                lineWidth:
                  (isLine ? f.width : Math.max(1.2, f.width)) +
                  (chosen || lit ? 1.4 : 0),
                dash: f.dash,
                hatched: !isLine && f.hatched,
                ticks: isLine && sh.look.ticks,
              },
            });
            const at = anchor.get(sh.id);
            if (l.options?.labels?.alongLine && isLine)
              lineLabels.push({
                type: "Feature",
                geometry: sh.geometry as Geometry,
                properties: { layer: l.id, text: sh.label },
              });
            else if (at && l.labels !== "none")
              label(at, sh.label, 12, "area", lit || chosen);
            continue;
          }
          const color = chosen
            ? "#ffffff"
            : lit
              ? "#fff3c4"
              : namedColor(l.color, isLine ? "#8ecae6" : "#9ad1a0");
          shapeFeatures.push({
            type: "Feature",
            geometry: sh.geometry as Geometry,
            properties: {
              layer: l.id,
              id: sh.id,
              tip:
                sh.label +
                (sh.value !== null
                  ? ": " + fmtValue(sh.value) + (l.unit ? " " + l.unit : "")
                  : ""),
              fillable: !isLine && style === "fill",
              fill: color,
              opacity: dimOthers && !lit ? 0.12 : 0.3,
              // The line is the shape itself (a route, a river, a site's outline): it reads clearly over any base
              // map, while the fill stays light enough to show the ground beneath.
              lineOpacity: dimOthers && !lit ? 0.3 : 0.92,
              line: color,
              lineWidth: (isLine ? 3.4 : 2) + (chosen || lit ? 1.4 : 0),
              dash: dashStyle(l.dash, "solid"),
            },
          });
          const at = anchor.get(sh.id);
          if (l.options?.labels?.alongLine && isLine)
            lineLabels.push({
              type: "Feature",
              geometry: sh.geometry as Geometry,
              properties: { layer: l.id, text: sh.label },
            });
          else if (at && l.labels !== "none")
            label(at, sh.label, 12, "area", lit || chosen);
        }
      }
      set("lesson-shapes", shapeFeatures);

      // Zones: circles or distance rings around a place or area, corridors along a link.
      const zones: Feature[] = [],
        corridors: Feature[] = [];
      for (const l of shown) {
        if (l.kind !== "zones") continue;
        drawingLayer = l;
        const base = namedColor(l.color, "#5fd1c4");
        for (const z of l.zones) {
          const lit = emphasis.has(z.id) || emphasis.has(z.anchor),
            chosen = isSelected(l.id, z.id);
          const color = chosen ? "#ffffff" : lit ? "#fff3c4" : base;
          const km = shortNumber(z.radiusKm) + " km";
          // A drawing's labels are written in full, distances included.
          const written = (suffix: string) =>
            l.drawn ? z.label : z.label + " · " + km + suffix;
          const route = linkPaths.get(z.anchor) ?? shapeLines.get(z.anchor);
          if (route) {
            const mid = route[Math.floor(route.length / 2)];
            corridors.push({
              type: "Feature",
              geometry: { type: "LineString", coordinates: route },
              properties: {
                layer: l.id,
                id: z.id,
                color,
                w0: groundWidth(2 * z.radiusKm, mid[1]),
                tip: written(" either side"),
              },
            });
            label(mid, written(" either side"), 15, "area", lit || chosen);
            continue;
          }
          const at = anchor.get(z.anchor);
          if (!at) continue;
          const rings = l.style === "rings";
          zones.push({
            type: "Feature",
            geometry: {
              type: "Polygon",
              coordinates: [circlePolygon(at, z.radiusKm)],
            },
            properties: {
              layer: l.id,
              id: z.id,
              tip: written(""),
              color,
              line: color,
              dash: rings ? "solid" : "dashed",
              opacity: rings ? 0.02 : chosen ? 0.3 : lit ? 0.24 : 0.14,
              lineWidth: chosen || lit ? 2.4 : rings ? 1.8 : 1.4,
            },
          });
          // Rings are labelled on their edge, so several bands stay readable.
          label(
            rings ? [at[0], Math.min(85, at[1] + z.radiusKm / 110.574)] : at,
            l.drawn
              ? z.label
              : rings
                ? (z.label ? z.label + " · " : "") + km
                : z.label + " · " + km,
            15,
            "area",
            lit || chosen,
          );
        }
      }
      for (const l of shown)
        if (l.kind === "zones")
          for (const p of l.polygons ?? []) {
            const points = p.anchors.map((id) => anchor.get(id));
            if (points.some((p) => !p)) continue;
            const ring = illustrativeHull(points as [number, number][]);
            if (!ring.length) continue;
            // A drawn area carries its name; other envelopes name themselves on hover.
            if (l.drawn) {
              const b = geometryBounds({
                type: "Polygon",
                coordinates: [ring],
              });
              if (b)
                label(
                  [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2],
                  p.label,
                  15,
                  "area",
                  emphasis.has(p.id),
                );
            }
            zones.push({
              type: "Feature",
              geometry: { type: "Polygon", coordinates: [ring] },
              properties: {
                layer: l.id,
                id: p.id,
                color: namedColor(l.color, "#5fd1c4"),
                line: namedColor(l.color, "#5fd1c4"),
                dash: "dashed",
                opacity: 0.18,
                lineWidth: 1.8,
                tip:
                  p.label + " · illustrative envelope, not a surveyed boundary",
              },
            });
          }
      set("lesson-zones", zones);
      set("lesson-corridors", corridors);

      // Links, through waypoints, with arrows for directed flows.
      const links: Feature[] = [],
        linkArrows: Feature[] = [];
      let animated = false;
      for (const l of shown) {
        if (l.kind !== "links") continue;
        const max = valueRange(l.links.map((k) => k.value))?.max ?? null;
        drawingLayer = l;
        for (const k of l.links) {
          const coords = linkPaths.get(k.id);
          if (!coords) continue;
          const chosen = isSelected(l.id, k.id),
            lit =
              emphasis.has(k.id) || emphasis.has(k.from) || emphasis.has(k.to);
          const color = chosen
            ? "#ffffff"
            : lit
              ? "#fff3c4"
              : namedColor(l.color, k.physical ? "#8ecae6" : "#e9b872");
          const width =
            (k.value !== null && max
              ? 1.6 + 5 * (k.value / max)
              : (l.options?.width ?? 2.2)) + (chosen ? 1.5 : 0);
          const flowing = l.animated && !reduced;
          animated ||= flowing;
          links.push({
            type: "Feature",
            geometry: { type: "LineString", coordinates: coords as Position[] },
            properties: {
              layer: l.id,
              id: k.id,
              tip:
                (k.label || areaName(k.from) + " → " + areaName(k.to)) +
                (k.value !== null
                  ? ": " + fmtValue(k.value) + (l.unit ? " " + l.unit : "")
                  : ""),
              dash: dashStyle(l.dash, k.physical ? "solid" : "dashed"),
              animated: flowing,
              line: color,
              lineWidth: width,
            },
          });
          if (l.options?.labels?.alongLine && k.label)
            lineLabels.push({
              type: "Feature",
              geometry: { type: "LineString", coordinates: coords },
              properties: { layer: l.id, text: k.label },
            });
          if (
            l.options?.arrows !== "none" &&
            (k.directed ||
              l.options?.arrows === "end" ||
              l.options?.arrows === "both")
          ) {
            const a = coords[coords.length - 2],
              b = coords[coords.length - 1];
            const at: [number, number] = l.curved
              ? b
              : [a[0] + (b[0] - a[0]) * 0.82, a[1] + (b[1] - a[1]) * 0.82];
            linkArrows.push({
              type: "Feature",
              geometry: { type: "Point", coordinates: at },
              properties: {
                layer: l.id,
                id: k.id,
                color,
                bearing: bearing(a, b),
                size: 0.45 + width / 14,
              },
            });
          }
        }
      }
      for (const l of shown)
        if (l.kind === "links" && l.options?.arrows === "both")
          for (const k of l.links) {
            const coords = linkPaths.get(k.id);
            if (!coords || coords.length < 2) continue;
            linkArrows.push({
              type: "Feature",
              geometry: { type: "Point", coordinates: coords[0] },
              properties: {
                layer: l.id,
                id: k.id,
                color: namedColor(l.color, "#e9b872"),
                bearing: bearing(coords[1], coords[0]),
                size: 0.75,
              },
            });
          }
      set("lesson-links", links);

      // Places: icons, dots, bubbles sized by value, or a heat glow.
      const places: Feature[] = [],
        heat: Feature[] = [];
      // While the lesson points at some of the places, the rest fade back and drop their labels, so a map with
      // many places still reads one point at a time (a hover does not fade them).
      const taught = emphasisIds(doc);
      const pointedAt = shown.some(
        (l) => l.kind === "places" && l.places.some((p) => taught.has(p.id)),
      );
      for (const l of shown) {
        if (l.kind !== "places") continue;
        drawingLayer = l;
        const secondary = new Map(
          l.second?.values.map((v) => [v.id, v.value]) ?? [],
        );
        const secondaryRange = valueRange([...secondary.values()]);
        const visible = l.places.filter(
          (p) => !hiddenCategory(hiddenCats, l, p.category),
        );
        const max = valueRange(visible.map((p) => p.value))?.max ?? null;
        const order = l.ranked
          ? visible
              .filter((p) => p.value !== null)
              .sort((a, b) => b.value! - a.value!)
          : [];
        const rankOf = new Map(order.map((p, i) => [p.id, i + 1]));
        for (const p of visible) {
          const chosen = isSelected(l.id, p.id),
            lit = emphasis.has(p.id),
            faded = pointedAt && !lit && !chosen;
          const valueText =
            p.value !== null
              ? (p.approximate ? "≈ " : "") +
                formatMapNumber(p.value, l.unit, l.options)
              : "";
          if (l.display === "heat") {
            heat.push({
              type: "Feature",
              geometry: {
                type: "Point",
                coordinates: [p.longitude, p.latitude],
              },
              properties: {
                layer: l.id,
                weight:
                  p.value !== null && max ? 0.25 + 0.75 * (p.value / max) : 1,
              },
            });
            if (lit || chosen)
              label([p.longitude, p.latitude], p.label, 10, "place", true);
            continue;
          }
          const color =
            p.status === "disused"
              ? "#8f9b96"
              : l.second
                ? rampColor(
                    secondary.get(p.id) ?? null,
                    secondaryRange,
                    paletteRamp("blues", false),
                  )
                : namedColor(
                    l.color,
                    placeColors[p.category] ?? placeColors.other,
                  );
          const rank = rankOf.get(p.id);
          let radius =
            l.display === "bubbles"
              ? p.value !== null && max
                ? 6 + 24 * Math.sqrt(Math.max(0, p.value) / max)
                : 7
              : l.display === "icons"
                ? Math.max(9.5, placeRadius(p.value, max))
                : placeRadius(p.value, max);
          if (rank) radius = Math.max(10, radius);
          if (l.options?.size && l.options.size !== "value")
            radius =
              (l.display === "bubbles" ? radius : 10) * markerScale(l.options);
          radius += chosen || lit ? 2.5 : 0;
          const dark = luminance(color) > 0.6;
          places.push({
            type: "Feature",
            geometry: { type: "Point", coordinates: [p.longitude, p.latitude] },
            properties: {
              layer: l.id,
              id: p.id,
              tip: [
                p.label,
                valueText,
                rank ? ordinal(rank) : "",
                l.asOf ?? "",
                l.second && secondary.has(p.id)
                  ? l.second.title +
                    ": " +
                    formatMapNumber(secondary.get(p.id) ?? null, l.second.unit)
                  : "",
                p.precision === "approximate" ? "approximate location" : "",
              ]
                .filter(Boolean)
                .join(" · "),
              color,
              radius,
              approximate: p.precision === "approximate",
              // A planned or disused feature is faded; one being built is ringed in amber.
              opacity:
                (faded ? 0.3 : 1) *
                (l.display === "bubbles"
                  ? 0.6
                  : p.status === "planned"
                    ? 0.5
                    : p.status === "disused"
                      ? 0.7
                      : 0.95),
              stroke: chosen
                ? "#ffffff"
                : lit
                  ? HIGHLIGHT
                  : p.status === "construction"
                    ? "#e9b872"
                    : l.display === "bubbles"
                      ? color
                      : "#071013",
              strokeWidth: chosen || lit ? 3 : 1.6,
              icon:
                l.display === "icons" && !rank && !p.badge
                  ? iconName(p.category, dark)
                  : "",
              iconSize: (radius * 1.25) / ICON_CSS_SIZE,
              rank: p.badge || (rank ? String(rank) : ""),
              rankColor: dark ? "#0b1514" : "#ffffff",
            },
          });
          if ((l.labels !== "none" && !faded) || lit || chosen)
            label(
              [p.longitude, p.latitude],
              (rank ? rank + ". " : "") +
                labelName(p, l.options) +
                (p.value !== null
                  ? " · " +
                    (p.approximate ? "≈ " : "") +
                    formatMapNumber(p.value, "", l.options)
                  : ""),
              l.labels === "all" ? 4 : 10,
              "place",
              lit || chosen,
              { size: l.labelSize, place: l.labelPlace },
            );
        }
      }
      set("lesson-places", places);
      set("lesson-heat", heat);
      const heatLayers = shown.filter(
        (l) => l.kind === "places" && l.display === "heat",
      );
      const heatIds = new Set(heatLayers.map((l) => "lesson-heat-" + l.id));
      for (const spec of map.getStyle()?.layers ?? [])
        if (spec.id.startsWith("lesson-heat-") && !heatIds.has(spec.id))
          map.removeLayer(spec.id);
      if (map.getLayer("lesson-heat"))
        map.setLayoutProperty("lesson-heat", "visibility", "none");
      for (const l of heatLayers) {
        const id = "lesson-heat-" + l.id;
        if (!map.getLayer(id))
          map.addLayer({
            id,
            type: "heatmap",
            source: "lesson-heat",
            filter: ["==", ["get", "layer"], l.id],
            paint: {},
          });
        const ramp = paletteRamp(l.options?.heat?.palette, false);
        map.setPaintProperty(id, "heatmap-weight", ["get", "weight"]);
        map.setPaintProperty(
          id,
          "heatmap-radius",
          l.options?.heat?.radius ?? 28,
        );
        map.setPaintProperty(
          id,
          "heatmap-intensity",
          l.options?.heat?.intensity ?? 1,
        );
        map.setPaintProperty(id, "heatmap-opacity", l.options?.opacity ?? 0.82);
        map.setPaintProperty(id, "heatmap-color", [
          "interpolate",
          ["linear"],
          ["heatmap-density"],
          0,
          "rgba(0,0,0,0)",
          0.15,
          ramp[0],
          0.5,
          ramp[Math.floor(ramp.length / 2)],
          1,
          ramp[ramp.length - 1],
        ]);
      }
      set("lesson-leaders", leaders);
      set("lesson-line-labels", lineLabels);
      drawingLayer = null;

      // This step's annotations, in order, so they can appear one by one.
      type Beat = {
        lines: Feature[];
        arrows: Feature[];
        labels: Feature[];
        elements: HTMLElement[];
      };
      const beats: Beat[] = [];
      for (const [markIndex, m] of (step?.marks ?? []).entries()) {
        const beat: Beat = { lines: [], arrows: [], labels: [], elements: [] };
        beats.push(beat);
        const color = namedColor(m.color, MARK);
        const original = anchor.get(m.target);
        const a =
          m.kind === "measure"
            ? (draggedMarks.current.get(
                step!.id + ":" + markIndex + ":target",
              ) ?? original)
            : original;
        if (!a) continue;
        if (m.kind === "arrow") {
          const b = anchor.get(m.to);
          if (!b) continue;
          const path = curve(a, b);
          beat.lines.push({
            type: "Feature",
            geometry: { type: "LineString", coordinates: path },
            properties: { color, kind: "arrow" },
          });
          const end = path[path.length - 1],
            before = path[path.length - 3];
          beat.arrows.push({
            type: "Feature",
            geometry: { type: "Point", coordinates: end },
            properties: { color, bearing: bearing(before, end), size: 0.85 },
          });
          if (m.text)
            beat.labels.push(
              labelFeature(
                path[Math.floor(path.length / 2)],
                m.text,
                0,
                "area",
                true,
              ),
            );
        }
        if (m.kind === "measure") {
          const b =
            draggedMarks.current.get(step!.id + ":" + markIndex + ":to") ??
            anchor.get(m.to);
          if (!b) continue;
          const km = distanceKm(a, b);
          beat.lines.push({
            type: "Feature",
            geometry: { type: "LineString", coordinates: [a, b] },
            properties: { color, kind: "measure" },
          });
          beat.labels.push(
            labelFeature(
              [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
              (m.text ? m.text + "\n" : "") +
                (km >= 100
                  ? shortNumber(Math.round(km / 10) * 10)
                  : km.toFixed(km < 10 ? 1 : 0)) +
                " km",
              0,
              "area",
              true,
            ),
          );
        }
        if (m.kind === "size") {
          const b =
            draggedMarks.current.get(step!.id + ":" + markIndex + ":to") ??
            anchor.get(m.to);
          const g =
            shapeGeometry.get(m.target) ??
            shapes.get(m.target)?.geometry ??
            geometry.current.get(m.target)?.geometry;
          const moved = b && g ? atTrueSize(g, a, b) : null;
          if (!b || !moved) continue;
          const polygons =
            moved.type === "Polygon"
              ? [moved.coordinates]
              : moved.type === "MultiPolygon"
                ? moved.coordinates
                : [];
          for (const polygon of polygons)
            beat.lines.push({
              type: "Feature",
              geometry: { type: "LineString", coordinates: polygon[0] },
              properties: { color, kind: "measure" },
            });
          beat.labels.push(
            labelFeature(
              b,
              (m.text || areaName(m.target)) + "\nat true size",
              0,
              "area",
              true,
            ),
          );
        }
        if (m.kind === "label")
          beat.labels.push(
            labelFeature(a, m.text || areaName(m.target), 0, "area", true),
          );
        if (m.kind === "underline" || m.kind === "bracket") {
          const g =
            shapeGeometry.get(m.target) ?? shapes.get(m.target)?.geometry;
          const other = shapes.get(m.to)?.geometry;
          const lines = g
            ? other && m.kind === "underline"
              ? sharedBorder(g, other)
              : penLines(m.kind, g)
            : [];
          for (const coordinates of lines)
            beat.lines.push({
              type: "Feature",
              geometry: {
                type: "LineString",
                coordinates: m.sketch ? sketchLine(coordinates) : coordinates,
              },
              properties: { color, kind: m.kind },
            });
          if (m.text)
            beat.labels.push(labelFeature(a, m.text, 0, "area", true));
        }
        if (m.kind === "pointer") {
          const p = map.project(a),
            start = map.unproject([p.x - 36, p.y - 50]);
          const b: [number, number] = [start.lng, start.lat];
          beat.lines.push({
            type: "Feature",
            geometry: { type: "LineString", coordinates: [b, a] },
            properties: { color, kind: "pointer" },
          });
          beat.arrows.push({
            type: "Feature",
            geometry: { type: "Point", coordinates: a },
            properties: { color, bearing: bearing(b, a), size: 0.85 },
          });
          beat.labels.push(
            labelFeature(b, m.text || "Start here", 0, "area", true),
          );
        }
        if (m.sketch && m.kind === "arrow")
          for (const line of beat.lines)
            if (line.geometry.type === "LineString")
              line.geometry.coordinates = sketchLine(line.geometry.coordinates);
      }

      // Explanation cards (notes layers) and this step's rings, crosses, pulses and callouts.
      markers.current.forEach((n) => n.remove());
      markers.current = [];
      cards.current = [];
      const pin = (at: [number, number], element: HTMLElement) =>
        markers.current.push(
          new maplibregl.Marker({ element, anchor: "bottom", offset: [0, -10] })
            .setLngLat(at)
            .addTo(map),
        );
      const pinCard = (at: [number, number], element: HTMLElement) => {
        pin(at, element);
        cards.current.push(markers.current[markers.current.length - 1]);
      };
      const noteKinds: Record<string, string> = {
        quote: "Quote",
        compare: "Comparison",
        person: "Person",
        organisation: "Organisation",
      };
      let noteSequence = 0;
      for (const l of shown) {
        if (l.kind !== "notes") continue;
        if (!layerAtZoom(l.options, map.getZoom())) continue;
        for (const n of l.notes) {
          const at = anchor.get(n.anchor);
          if (!at) continue;
          const card = document.createElement("button");
          card.className =
            "map-note kind-" +
            n.kind +
            (isSelected(l.id, n.id) ? " selected" : "") +
            (emphasis.has(n.anchor) || emphasis.has(n.id) ? " lit" : "");
          card.setAttribute("aria-label", "Explanation: " + n.title);
          card.style.opacity = String(l.options?.opacity ?? 1);
          if (n.kind === "label") card.classList.add("map-free-label");
          if (step?.reveal && !reduced) {
            card.classList.add("reveal");
            card.style.animationDelay =
              (400 +
                (revealLayers.length +
                  step.marks.length +
                  step.callouts.length +
                  noteSequence++) *
                  900) /
                1000 +
              "s";
          }
          if (noteKinds[n.kind]) {
            const kind = document.createElement("small");
            kind.textContent = noteKinds[n.kind];
            card.append(kind);
          }
          if (n.figure) {
            const figure = document.createElement("b");
            figure.className = "figure";
            figure.textContent =
              n.figure +
              (n.trend === "up"
                ? " ▲"
                : n.trend === "down"
                  ? " ▼"
                  : n.trend === "flat"
                    ? " ▶"
                    : "");
            if (n.trend !== "none") figure.dataset.trend = n.trend;
            card.append(figure);
          }
          if (n.image) {
            const photo = document.createElement("img");
            photo.src = n.image;
            photo.alt = n.title;
            photo.loading = "lazy";
            photo.referrerPolicy = "no-referrer";
            card.append(photo);
          }
          const title = document.createElement("strong");
          title.textContent = n.title;
          const body = document.createElement("span");
          body.textContent = n.kind === "quote" ? "“" + n.text + "”" : n.text;
          card.append(title, body);
          if (n.credit) {
            const credit = document.createElement("em");
            credit.textContent = n.credit;
            card.append(credit);
          }
          card.onclick = (event) => {
            event.stopPropagation();
            useTeaching
              .getState()
              .apply([{ type: "select", source: l.id, element: n.id }]);
          };
          pinCard(at, card);
        }
      }
      rings.current = [];
      (step?.marks ?? []).forEach((m, i) => {
        if (m.kind !== "circle" && m.kind !== "cross" && m.kind !== "pulse")
          return;
        const f = shapes.get(m.target) ?? geometry.current.get(m.target);
        const b = f ? geometryBounds(f.geometry) : null;
        const at: [number, number] | undefined =
          b && m.kind === "circle"
            ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]
            : anchor.get(m.target);
        if (!at) return;
        const el = document.createElement("div");
        el.className =
          m.kind === "circle"
            ? "map-ring"
            : m.kind === "cross"
              ? "map-cross"
              : "map-pulse";
        el.style.setProperty("--mark", namedColor(m.color, MARK));
        el.setAttribute(
          "aria-label",
          (m.kind === "circle"
            ? "Circled: "
            : m.kind === "cross"
              ? "Crossed out: "
              : "Look here: ") + (m.text || areaName(m.target)),
        );
        if (m.text) {
          const text = document.createElement("span");
          text.textContent = m.text;
          el.append(text);
        }
        markers.current.push(
          new maplibregl.Marker({ element: el, anchor: "center" })
            .setLngLat(at)
            .addTo(map),
        );
        if (m.kind === "circle") rings.current.push({ el, bounds: b });
        beats[i]?.elements.push(el);
      });
      // A region's name across it in spaced capitals, as on a printed map.
      (step?.marks ?? []).forEach((m, i) => {
        if (m.kind !== "region") return;
        const g =
          shapeGeometry.get(m.target) ??
          shapes.get(m.target)?.geometry ??
          geometry.current.get(m.target)?.geometry;
        const b = g ? geometryBounds(g) : null;
        const at: [number, number] | undefined = b
          ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]
          : anchor.get(m.target);
        if (!at) return;
        const name = m.text || areaName(m.target);
        const el = document.createElement("div");
        el.className = "map-region-name";
        if (m.color !== "auto")
          el.style.setProperty("--mark", namedColor(m.color, "#f3ead2"));
        el.textContent = name.toUpperCase();
        el.setAttribute("role", "note");
        el.setAttribute("aria-label", "Region: " + name);
        // Just below the centre: clear of the area's own name and value there, and of a card, which hangs above its point.
        markers.current.push(
          new maplibregl.Marker({
            element: el,
            anchor: "top",
            offset: [0, 22],
          })
            .setLngLat(at)
            .addTo(map),
        );
        beats[i]?.elements.push(el);
      });
      // A paragraph's card: who is responsible, or a key figure, pinned to what it is about.
      (step?.marks ?? []).forEach((m, i) => {
        if (m.kind !== "note") return;
        const at = anchor.get(m.target);
        if (!at) return;
        const card = document.createElement("div");
        card.className =
          "map-note paragraph-note kind-" + (m.category ?? "fact");
        card.setAttribute("role", "note");
        card.setAttribute("aria-label", "Card: " + (m.title || m.text));
        if (m.category && noteKinds[m.category]) {
          const kind = document.createElement("small");
          kind.textContent = noteKinds[m.category];
          card.append(kind);
        }
        if (m.figure) {
          const figure = document.createElement("b");
          figure.className = "figure";
          figure.textContent = m.figure;
          card.append(figure);
        }
        if (m.title) {
          const title = document.createElement("strong");
          title.textContent = m.title;
          card.append(title);
        }
        if (m.text) {
          const body = document.createElement("span");
          body.textContent =
            m.category === "quote" ? "“" + m.text + "”" : m.text;
          card.append(body);
        }
        pinCard(at, card);
        beats[i]?.elements.push(card);
      });
      sizeRings(map, rings.current);
      (step?.marks ?? []).forEach((mark, index) => {
        if (mark.kind !== "measure" && mark.kind !== "size") return;
        for (const end of mark.kind === "measure"
          ? (["target", "to"] as const)
          : (["to"] as const)) {
          const key = step!.id + ":" + index + ":" + end;
          const at = draggedMarks.current.get(key) ?? anchor.get(mark[end]);
          if (!at) continue;
          const el = document.createElement("button");
          el.className = "map-drag-handle";
          el.setAttribute(
            "aria-label",
            mark.kind === "size"
              ? "Drag size comparison"
              : "Drag distance " + (end === "target" ? "start" : "end"),
          );
          el.title = "Drag to move · arrow keys to adjust";
          el.textContent = "↔";
          const handle = new maplibregl.Marker({
            element: el,
            draggable: true,
            anchor: "center",
          })
            .setLngLat(at)
            .addTo(map);
          const save = () => {
            const p = handle.getLngLat();
            draggedMarks.current.set(key, [p.lng, p.lat]);
            setDragVersion((v) => v + 1);
          };
          handle.on("dragend", save);
          el.onkeydown = (event) => {
            const delta = {
              ArrowLeft: [-10, 0],
              ArrowRight: [10, 0],
              ArrowUp: [0, -10],
              ArrowDown: [0, 10],
            }[event.key];
            if (!delta) return;
            event.preventDefault();
            event.stopPropagation();
            const p = map.project(handle.getLngLat()),
              q = map.unproject([p.x + delta[0], p.y + delta[1]]);
            handle.setLngLat(q);
            save();
          };
          markers.current.push(handle);
        }
      });
      callouts.current = [];
      const calloutElements: HTMLElement[] = [];
      step?.callouts.forEach((c, i) => {
        const at = anchor.get(c.anchor);
        if (!at) return;
        const card = document.createElement("button");
        card.className = "map-callout open";
        card.setAttribute("aria-label", "Point " + (i + 1) + ": " + c.title);
        const badge = document.createElement("b");
        badge.textContent = String(i + 1);
        const title = document.createElement("strong");
        title.textContent = c.title;
        const body = document.createElement("span");
        body.textContent = c.text;
        card.append(badge, title, body);
        card.onclick = (event) => {
          event.stopPropagation();
          card.classList.toggle("open");
        };
        pin(at, card);
        callouts.current.push(markers.current[markers.current.length - 1]);
        calloutElements.push(card);
      });
      keepCardsInView(map, cards.current);

      // Show the marks: all at once, or one after another for a "reveal" step.
      const showBeats = (count: number) => {
        const done = beats.slice(0, count);
        set(
          "lesson-marks",
          done.flatMap((b) => b.lines),
        );
        set("lesson-arrows", [...linkArrows, ...done.flatMap((b) => b.arrows)]);
        set("lesson-labels", [...labels, ...done.flatMap((b) => b.labels)]);
      };
      const reveal = !!step?.reveal && !reduced;
      const layerDelay = revealLayers.length * 900;
      revealLayers.forEach((_, i) =>
        timers.current.push(
          window.setTimeout(() => {
            if (cancelled) return;
            revealedLayers = i + 1;
            for (const [id, features] of pendingLayers)
              (
                map.getSource(id) as maplibregl.GeoJSONSource | undefined
              )?.setData({
                type: "FeatureCollection",
                features: features.filter(
                  (f) =>
                    !revealLayers.includes(f.properties?.layer) ||
                    revealLayers.indexOf(f.properties?.layer) <= i,
                ),
              });
          }, i * 900),
        ),
      );
      if (reveal) {
        const gap = 900;
        showBeats(0);
        beats.forEach((beat, i) => {
          beat.elements.forEach((el) => {
            el.classList.add("reveal");
            el.style.animationDelay = (layerDelay + 400 + i * gap) / 1000 + "s";
          });
          timers.current.push(
            window.setTimeout(
              () => showBeats(i + 1),
              layerDelay + 400 + i * gap,
            ),
          );
        });
        calloutElements.forEach((el, i) => {
          el.classList.add("reveal");
          el.style.animationDelay =
            (layerDelay + 400 + (beats.length + i) * gap) / 1000 + "s";
        });
      } else showBeats(beats.length);

      // Animated flows step their dash pattern along the line.
      if (!reduced && shown.some((l) => l.options?.emphasis === "pulse")) {
        let phase = 0;
        const pulse = () => {
          if (cancelled) return;
          phase += 0.18;
          for (const id of [
            "lesson-place-glow",
            "lesson-areas-option-glow",
            "lesson-shapes-option-glow",
            "lesson-zones-option-glow",
            "lesson-links-option-glow",
            "lesson-shared-borders-option-glow",
          ])
            if (map.getLayer(id))
              map.setPaintProperty(
                id,
                id === "lesson-place-glow" ? "circle-opacity" : "line-opacity",
                [
                  "case",
                  ["==", ["get", "pulse"], true],
                  0.3 + 0.25 * Math.sin(phase),
                  0.45,
                ],
              );
          timers.current.push(window.setTimeout(pulse, 90));
        };
        timers.current.push(window.setTimeout(pulse, 90));
      }
      if (animated && map.getLayer("lesson-links-flow")) {
        let stepIndex = 0;
        const tick = () => {
          if (cancelled || !map.getLayer("lesson-links-flow")) return;
          stepIndex = (stepIndex + 1) % FLOW_DASHES.length;
          map.setPaintProperty(
            "lesson-links-flow",
            "line-dasharray",
            FLOW_DASHES[stepIndex],
          );
          timers.current.push(window.setTimeout(tick, 70));
        };
        timers.current.push(window.setTimeout(tick, 70));
      }

      requestAnimationFrame(() => declutter(callouts.current));
      drawnFor.current = lessonCameraKey(doc);
      setDrawn((v) => v + 1);
    });
    return () => {
      cancelled = true;
      timers.current.forEach((t) => clearTimeout(t));
      timers.current = [];
    };
  }, [
    map,
    styleVersion,
    doc,
    shown,
    emphasis,
    learnerFrame,
    hiddenCats,
    applyCompare,
    viewZoom,
    dragVersion,
  ]);

  // Move the camera when the step, the focus or the lesson changes.
  const cameraKey = lessonCameraKey(doc);
  const lastCamera = useRef("");
  useEffect(() => {
    if (!map || !drawn || lastCamera.current === cameraKey) return;
    if (doc.mapView?.bounds || doc.mapView?.center) {
      lastCamera.current = cameraKey;
      const view = doc.mapView,
        duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? 0
          : (view.durationMs ?? 700);
      if (view.bounds)
        map.fitBounds(
          [
            [view.bounds[0], view.bounds[1]],
            [view.bounds[2], view.bounds[3]],
          ],
          {
            duration,
            padding: 45,
            bearing: view.bearing,
            pitch: view.pitch,
            maxZoom: view.zoom ?? 18,
          },
        );
      else
        map.easeTo({
          center: view.center!,
          zoom: view.zoom ?? map.getZoom(),
          bearing: view.bearing,
          pitch: view.pitch,
          duration,
        });
      return;
    }
    const ids = framingIds(doc);
    if (!ids.length) {
      lastCamera.current = cameraKey;
      if (doc.mapView)
        map.easeTo({
          zoom: doc.mapView.zoom ?? map.getZoom(),
          bearing: doc.mapView.bearing,
          pitch: doc.mapView.pitch,
          duration: window.matchMedia("(prefers-reduced-motion: reduce)")
            .matches
            ? 0
            : (doc.mapView.durationMs ?? 700),
        });
      return;
    }
    const points = new Map<string, [number, number]>();
    const shapeBounds = new Map<string, Bounds | null>();
    for (const feature of doc.intelligence?.registry.features ?? [])
      shapeBounds.set(feature.id, geometryBounds(feature.geometry as Geometry));
    for (const l of doc.layers) {
      if (l.kind === "grid") shapeBounds.set(l.id, l.bounds);
      if (l.kind === "places")
        for (const p of l.places) points.set(p.id, [p.longitude, p.latitude]);
      if (l.kind === "shapes")
        for (const sh of l.shapes)
          shapeBounds.set(sh.id, geometryBounds(sh.geometry as Geometry));
    }
    // Wait for area shapes still loading; the next draw runs this again.
    if (
      ids.some(
        (id) =>
          !points.has(id) &&
          !shapeBounds.has(id) &&
          !geometry.current.has(id) &&
          AREA_REF.test(id) &&
          drawnFor.current !== cameraKey,
      )
    )
      return;
    const merged = mergeBounds(
      ids.map((id): Bounds | null => {
        const p = points.get(id);
        if (p) return [p[0], p[1], p[0], p[1]];
        if (shapeBounds.has(id)) return shapeBounds.get(id) ?? null;
        const f = geometry.current.get(id);
        return f ? geometryBounds(f.geometry) : null;
      }),
    );
    lastCamera.current = cameraKey;
    if (!merged) return;
    setLocatorReference([
      (merged[0] + merged[2]) / 2,
      (merged[1] + merged[3]) / 2,
    ]);
    const step = doc.tour.steps[doc.tour.current];
    // How close to go: the step's scale, or enough surroundings for context.
    const scale =
      doc.mapView?.scale ??
      (doc.focus.ids.length ? "region" : (step?.scale ?? "auto"));
    const { bounds, maxZoom } = lessonCameraBounds(merged, scale);
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    // Tilted and 3D steps lean the camera for depth; others look straight down.
    const view =
      doc.focus.ids.length || step?.compare ? "flat" : (step?.view ?? "flat");
    const pitch =
      doc.mapView?.pitch ?? (view === "3d" ? 55 : view === "tilted" ? 42 : 0);
    const container = map.getContainer(),
      canvas = map.getCanvas(),
      tour = container.parentElement?.querySelector<HTMLElement>(".tour-bar");
    // A panel that opens with this step narrows the map in the same render, before
    // MapLibre hears of it, and a flight planned at the old size ends off-centre.
    if (
      canvas.clientWidth !== container.clientWidth ||
      canvas.clientHeight !== container.clientHeight
    )
      map.resize();
    // The reading panel floats a little above the bottom edge; measure to its top.
    const tourReach = tour
      ? Math.max(
          0,
          container.getBoundingClientRect().bottom -
            tour.getBoundingClientRect().top,
        )
      : 0;
    const fit = (overview: boolean) =>
      map.cameraForBounds(
        [
          [bounds[0], bounds[1]],
          [bounds[2], bounds[3]],
        ],
        {
          padding: lessonCameraPadding(
            container.clientWidth,
            container.clientHeight,
            tourReach,
            !!currentSection(doc)?.teachingActions.some(
              (a) => a.operation === "map.teach.headline",
            ),
            overview,
          ),
          maxZoom,
        },
      );
    // A tilted camera shows more ground towards the horizon; step a little closer.
    const zoomOf = (camera: { zoom?: number }) =>
      doc.mapView?.zoom ??
      Math.min(maxZoom, (camera.zoom ?? 3) + (pitch ? 0.35 : 0));
    let camera = fit(false);
    // A close view shows the overview map in the top-right corner; keep the
    // subject, its labels and its cards clear of it.
    if (camera && locatorShows(zoomOf(camera))) camera = fit(true) ?? camera;
    if (!camera) return;
    map.flyTo({
      ...camera,
      zoom: zoomOf(camera),
      pitch,
      bearing: doc.mapView?.bearing ?? step?.bearing ?? (pitch ? -12 : 0),
      duration: reduced
        ? 0
        : (doc.mapView?.durationMs ?? step?.durationMs ?? 1600),
      essential: true,
    });
  }, [map, drawn, cameraKey, doc]);

  // Without a lesson, show the chosen country.
  useEffect(() => {
    if (!map || doc.layers.length) return;
    map.flyTo({
      center: country.center,
      zoom: Math.max(1.5, country.zoom - 0.3),
      pitch: 0,
      bearing: 0,
      duration: 900,
    });
  }, [map, country, doc.layers.length]);

  // Cards move out from under the overview map when it appears or changes.
  const placeCards = useCallback(() => {
    if (map) keepCardsInView(map, cards.current);
  }, [map]);

  const attribution = lessonStyle(base, keyless || undefined).attribution;
  const empty =
    !doc.layers.length && !doc.components.length && !doc.tour.steps.length;
  return (
    <div
      className="learn-map"
      data-base={base}
      data-keyless={keyless || undefined}
    >
      <div ref={ref} className="learn-map-canvas" aria-label="Lesson map" />
      {map &&
        shown
          .filter((l) => l.kind === "grid")
          .map((layer) => (
            <PopulationGridOverlay
              key={layer.id}
              map={map}
              layer={layer}
              styleVersion={styleVersion}
            />
          ))}
      {!empty && <LayerLegend />}
      {!empty && (
        <LocatorInset
          map={map}
          reference={locatorReference}
          onChange={placeCards}
        />
      )}
      {!empty && <MapEffects map={map} />}
      {step?.compare &&
        (!step.compare.layout || step.compare.layout === "swipe") && (
          <CompareDivider
            position={divider}
            left={compareLabel(doc, step.compare.left, step.compare.leftYear)}
            right={compareLabel(
              doc,
              step.compare.right,
              step.compare.rightYear,
            )}
            onMove={(x) => {
              dividerRef.current = x;
              setDivider(x);
              scheduleCompare(map);
            }}
          />
        )}
      {step?.compare &&
        (step.compare.layout === "split" ||
          step.compare.layout === "small-maps") && (
          <ComparisonMaps doc={doc} comparison={step.compare} />
        )}
      <div className="learn-basemap">
        {buildingStatus === "unavailable" && (
          <small>3D buildings are unavailable on this background.</small>
        )}
        <select
          aria-label="Base map"
          value={base}
          onChange={(e) => switchBase(e.target.value as LessonBase)}
        >
          {(Object.keys(lessonBaseLabels) as LessonBase[]).map((b) => (
            <option key={b} value={b}>
              {lessonBaseLabels[b]}
            </option>
          ))}
        </select>
        <a href={attribution.url} target="_blank" rel="noreferrer">
          {attribution.publisher}
        </a>
      </div>
      <MapInspector />
      <TourBar />
      {error && (
        <p className="learn-map-error" role="alert">
          {error}
        </p>
      )}
      {empty && (
        <div className="learn-map-empty">
          <strong>Learn about {country.name}</strong>
          <span>
            Click Ask AI and ask a question. The answer is explained on this
            map.
          </span>
        </div>
      )}
    </div>
  );
}
/** What one side of a comparison shows: the period, or the layer's title. */
function compareLabel(doc: TeachingDocument, layer: string, year: string) {
  const l = doc.layers.find((x) => x.id === layer);
  return year || (l?.kind === "areas" && l.asOf) || l?.title || "";
}
/** The swipe handle: drag (or use the arrow keys) to move between the two maps. */
function CompareDivider({
  position,
  left,
  right,
  onMove,
}: {
  position: number;
  left: string;
  right: string;
  onMove: (x: number) => void;
}) {
  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!box || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    onMove(
      Math.min(0.95, Math.max(0.05, (event.clientX - box.left) / box.width)),
    );
  };
  return (
    <>
      <div
        className="compare-divider"
        style={{ left: position * 100 + "%" }}
        role="slider"
        tabIndex={0}
        aria-label={"Compare " + left + " and " + right}
        aria-valuemin={5}
        aria-valuemax={95}
        aria-valuenow={Math.round(position * 100)}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={move}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.stopPropagation();
            e.preventDefault();
          }
          if (e.key === "ArrowLeft") onMove(Math.max(0.05, position - 0.05));
          if (e.key === "ArrowRight") onMove(Math.min(0.95, position + 0.05));
        }}
      >
        <span aria-hidden>⟷</span>
      </div>
      <div className="compare-labels" aria-hidden>
        <span style={{ right: (1 - position) * 100 + "%" }}>{left}</span>
        <span style={{ left: position * 100 + "%" }}>{right}</span>
      </div>
    </>
  );
}
