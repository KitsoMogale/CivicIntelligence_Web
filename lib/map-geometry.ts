/**
 * Geometry and colour helpers for lesson maps. Areas are ISO country codes
 * ("KE") or first-level area IDs ("ke-area-…", "za-gauteng"); their shapes come
 * from the reference boundary files that ship with the app.
 */
import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import { countryProfile } from "./country-profiles";
import { isCountryCode } from "./teaching";
import { readableMapColor } from "./map-contrast";

export type Bounds = [number, number, number, number];

const cache = new Map<string, Promise<FeatureCollection | null>>();
const importedNames = new Map<string, string>();
export function loadGeojson(url: string) {
  if (!cache.has(url))
    cache.set(
      url,
      fetch(url)
        .then((r) => (r.ok ? (r.json() as Promise<FeatureCollection>) : null))
        .catch(() => null),
    );
  return cache.get(url)!;
}

/** Shapes for the given area IDs; unknown IDs are left out. */
export async function areaFeatures(ids: Iterable<string>) {
  const wanted = [...new Set(ids)];
  const found = new Map<string, Feature>();
  const countries = wanted.filter(isCountryCode);
  if (countries.length) {
    const world = await loadGeojson("/data/countries.geojson");
    for (const f of world?.features ?? [])
      if (countries.includes(f.properties?.code))
        found.set(f.properties!.code, f);
  }
  const byCountry = new Map<string, string[]>();
  for (const id of wanted.filter((id) => !isCountryCode(id))) {
    const code = id.slice(0, 2).toUpperCase();
    byCountry.set(code, [...(byCountry.get(code) ?? []), id]);
  }
  await Promise.all(
    [...byCountry].map(async ([code, ids]) => {
      if (ids.some((id) => /^[a-z]{2}-adm2-/.test(id))) {
        const data = await loadGeojson("/api/map-boundaries?country=" + code);
        for (const f of data?.features ?? []) {
          const ident = f.properties?.entityId;
          if (ident) importedNames.set(ident, f.properties?.name || ident);
          if (ids.includes(ident)) found.set(ident, f);
        }
      }
      let boundary: { file: string | null; files?: string[] };
      try {
        boundary = countryProfile(code).boundary;
      } catch {
        return;
      }
      const files = boundary.files ?? (boundary.file ? [boundary.file] : []);
      for (const file of files) {
        const data = await loadGeojson(file);
        for (const f of data?.features ?? [])
          if (ids.includes(f.properties?.entityId))
            found.set(f.properties!.entityId, f);
      }
    }),
  );
  return found;
}

function rings(geometry: Geometry): Position[][] {
  if (geometry.type === "Polygon") return geometry.coordinates;
  if (geometry.type === "MultiPolygon") return geometry.coordinates.flat();
  return [];
}
/**
 * Bounds of a shape's main parts. Small far-away parts (such as remote islands)
 * are left out so the camera frames the country people recognise.
 */
export function geometryBounds(geometry: Geometry): Bounds | null {
  if (geometry.type === "Point")
    return [
      geometry.coordinates[0],
      geometry.coordinates[1],
      geometry.coordinates[0],
      geometry.coordinates[1],
    ];
  if (geometry.type === "MultiPoint")
    return mergeBounds(
      geometry.coordinates.map((p) => [p[0], p[1], p[0], p[1]]),
    );
  if (geometry.type === "GeometryCollection")
    return mergeBounds(geometry.geometries.map(geometryBounds));
  const lines = lineParts(geometry);
  if (lines.length) {
    let b: Bounds | null = null;
    for (const [x, y] of lines.flat())
      b = b
        ? [
            Math.min(b[0], x),
            Math.min(b[1], y),
            Math.max(b[2], x),
            Math.max(b[3], y),
          ]
        : [x, y, x, y];
    return b;
  }
  const parts =
    geometry.type === "Polygon"
      ? [geometry.coordinates]
      : geometry.type === "MultiPolygon"
        ? geometry.coordinates
        : [];
  const boxes = parts.map((polygon) => {
    let b: Bounds | null = null;
    for (const [x, y] of polygon[0] ?? [])
      b = b
        ? [
            Math.min(b[0], x),
            Math.min(b[1], y),
            Math.max(b[2], x),
            Math.max(b[3], y),
          ]
        : [x, y, x, y];
    return b;
  });
  const size = (b: Bounds | null) => (b ? (b[2] - b[0]) * (b[3] - b[1]) : 0);
  const largest = Math.max(0, ...boxes.map(size));
  return mergeBounds(boxes.filter((b) => size(b) >= largest * 0.02));
}
/** A point inside the largest part of a shape, for pinning cards and links. */
/** The lines of a route or river; empty for other shapes. */
function lineParts(geometry: Geometry): Position[][] {
  if (geometry.type === "LineString") return [geometry.coordinates];
  if (geometry.type === "MultiLineString") return geometry.coordinates;
  return [];
}
export function geometryAnchor(geometry: Geometry): [number, number] | null {
  if (geometry.type === "Point")
    return [geometry.coordinates[0], geometry.coordinates[1]];
  if (geometry.type === "MultiPoint")
    return geometry.coordinates[0]
      ? [geometry.coordinates[0][0], geometry.coordinates[0][1]]
      : null;
  if (geometry.type === "GeometryCollection")
    return (
      geometry.geometries.map(geometryAnchor).find((p) => p !== null) ?? null
    );
  const lines = lineParts(geometry);
  if (lines.length) {
    // The middle of the longest line: labels and cards sit on the route itself.
    const longest = lines.reduce((a, b) => (b.length > a.length ? b : a));
    const mid = longest[Math.floor(longest.length / 2)];
    return mid ? [mid[0], mid[1]] : null;
  }
  const parts =
    geometry.type === "Polygon"
      ? [geometry.coordinates]
      : geometry.type === "MultiPolygon"
        ? geometry.coordinates
        : [];
  let best: Position[] | null = null,
    bestArea = -1;
  for (const polygon of parts) {
    const outer = polygon[0];
    let area = 0;
    for (let i = 0, j = outer.length - 1; i < outer.length; j = i++)
      area += (outer[j][0] + outer[i][0]) * (outer[j][1] - outer[i][1]);
    if (Math.abs(area) > bestArea) {
      bestArea = Math.abs(area);
      best = outer;
    }
  }
  if (!best) return null;
  // Area-weighted centroid of the largest ring.
  let cx = 0,
    cy = 0,
    a = 0;
  for (let i = 0, j = best.length - 1; i < best.length; j = i++) {
    const f = best[j][0] * best[i][1] - best[i][0] * best[j][1];
    cx += (best[j][0] + best[i][0]) * f;
    cy += (best[j][1] + best[i][1]) * f;
    a += f;
  }
  if (!a) return [best[0][0], best[0][1]];
  return [cx / (3 * a), cy / (3 * a)];
}
export function mergeBounds(list: (Bounds | null)[]): Bounds | null {
  const real = list.filter((b): b is Bounds => !!b);
  if (!real.length) return null;
  return [
    Math.min(...real.map((b) => b[0])),
    Math.min(...real.map((b) => b[1])),
    Math.max(...real.map((b) => b[2])),
    Math.max(...real.map((b) => b[3])),
  ];
}

// ------------------------------------------------------------------ Colours
/** Sequential scale, low to high; readable on the dark map in both bases. */
export const HEAT = ["#1f4e5a", "#2f7a6b", "#7fb069", "#e9c46a", "#f08a4b"];
export const CATEGORY = [
  "#56b4e9",
  "#e69f00",
  "#009e73",
  "#f0e442",
  "#cc79a7",
  "#d55e00",
  "#a3b4c8",
  "#ffffff",
];
export const HIGHLIGHT = "#f0c75e";
function hex(c: string) {
  return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
}
function mix(a: string, b: string, t: number) {
  const x = hex(a),
    y = hex(b);
  return (
    "#" +
    x
      .map((v, i) =>
        Math.round(v + (y[i] - v) * t)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}
export function valueRange(values: (number | null)[]) {
  const numbers = values.filter((v): v is number => v !== null);
  return numbers.length
    ? { min: Math.min(...numbers), max: Math.max(...numbers) }
    : null;
}
/** Colour for a value on the heat scale; null values get a neutral grey. */
export function heatColor(
  value: number | null,
  range: { min: number; max: number } | null,
) {
  if (value === null || !range) return "#56615f";
  const t =
    range.max > range.min ? (value - range.min) / (range.max - range.min) : 1;
  const scaled = Math.min(1, Math.max(0, t)) * (HEAT.length - 1);
  const i = Math.min(HEAT.length - 2, Math.floor(scaled));
  return mix(HEAT[i], HEAT[i + 1], scaled - i);
}
/** Stable colours for categories in order of first appearance. */
export function categoryColors(categories: string[]) {
  const map = new Map<string, string>();
  for (const c of categories)
    if (c && !map.has(c)) map.set(c, CATEGORY[map.size % CATEGORY.length]);
  return map;
}
export const placeColors: Record<string, string> = {
  capital: "#f7f3e3",
  city: "#d9e3df",
  town: "#b8c6c1",
  government: "#c3a6f0",
  parliament: "#a98be0",
  court: "#b39ddb",
  police: "#7d8bea",
  military: "#8a9a6b",
  embassy: "#9fb3e0",
  border: "#cfd8dc",
  port: "#6cb4ee",
  airport: "#8ecae6",
  rail: "#a3b4c8",
  road: "#a3b4c8",
  power: "#f1d65c",
  substation: "#e3c24a",
  coal: "#8d7b6a",
  gas: "#f0a35e",
  hydro: "#4aa8d8",
  nuclear: "#c6e05a",
  solar: "#f7c948",
  wind: "#9fd8e8",
  dam: "#5f9fc4",
  water: "#5fd1c4",
  treatment: "#62b6e8",
  wastewater: "#b0916e",
  pump: "#7ab8d9",
  storage: "#a3d5ec",
  mine: "#f2a65a",
  "oil-gas": "#e8796d",
  refinery: "#d9705f",
  factory: "#e48fb4",
  farm: "#8fd694",
  fishing: "#5fb7d1",
  company: "#f08a4b",
  bank: "#7fcf9a",
  market: "#f3b562",
  telecoms: "#a6a0e8",
  school: "#b9c97a",
  university: "#cfd98a",
  health: "#ef8c8c",
  landmark: "#e9c46a",
  religious: "#d8b4e2",
  stadium: "#f2c879",
  tourism: "#f6a6b2",
  nature: "#7fb069",
  peak: "#c9b38f",
  protest: "#f07f6a",
  election: "#7fb3f0",
  disaster: "#f05d4f",
  other: "#c29e62",
};
/** Marker radius: square-root scale so area tracks value. */
export function placeRadius(value: number | null, max: number | null) {
  if (value === null || !max || max <= 0) return 6;
  return 5 + 13 * Math.sqrt(Math.max(0, value) / max);
}

import countryList from "@/data/countries.json";
import provinceList from "@/data/regions.json";
import { referenceArea } from "./country-profiles";
/** A readable name for a country code or area ID. */
export function areaName(id: string) {
  if (importedNames.has(id)) return importedNames.get(id)!;
  if (isCountryCode(id))
    return (
      (countryList as { code: string; name: string }[]).find(
        (c) => c.code === id,
      )?.name ?? id
    );
  return (
    referenceArea(id)?.name ??
    (provinceList as { entityId: string; name: string }[]).find(
      (r) => r.entityId === id,
    )?.name ??
    id
  );
}

/** Red below zero, green above, grey at zero; for change and growth. */
export const DIVERGING = [
  "#c8553d",
  "#e9a17c",
  "#56615f",
  "#8fd694",
  "#2f9e6b",
];
export function divergingColor(value: number | null, maxAbs: number) {
  if (value === null) return "#3c4645";
  if (!maxAbs) return DIVERGING[2];
  const t = Math.max(-1, Math.min(1, value / maxAbs));
  return t < 0
    ? mix(DIVERGING[2], DIVERGING[0], -t)
    : mix(DIVERGING[2], DIVERGING[4], t);
}
/** A circle of the given radius, as a polygon, for zones. */
export function circlePolygon(
  [lng, lat]: [number, number],
  radiusKm: number,
  steps = 64,
): [number, number][] {
  const dLat = radiusKm / 110.574;
  const dLng =
    radiusKm / (111.32 * Math.max(0.05, Math.cos((lat * Math.PI) / 180)));
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    ring.push([
      lng + dLng * Math.cos(a),
      Math.max(-85, Math.min(85, lat + dLat * Math.sin(a))),
    ]);
  }
  return ring;
}
/** Compass bearing from a to b, in degrees, for arrow heads. */
export function bearing(a: [number, number], b: [number, number]) {
  const r = Math.PI / 180;
  const y = Math.sin((b[0] - a[0]) * r) * Math.cos(b[1] * r);
  const x =
    Math.cos(a[1] * r) * Math.sin(b[1] * r) -
    Math.sin(a[1] * r) * Math.cos(b[1] * r) * Math.cos((b[0] - a[0]) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}
/** Short numbers for map labels: 15.2 m, 3.4 bn, 7,431. */
export function shortNumber(n: number) {
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, "") + " bn";
  if (a >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + " m";
  if (a >= 1e4) return Math.round(n / 1e3) + "k";
  return n.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

/** Whether a point lies inside a polygon or multipolygon (ray casting). */
export function pointInGeometry([x, y]: [number, number], geometry: Geometry) {
  const polygons =
    geometry.type === "Polygon"
      ? [geometry.coordinates]
      : geometry.type === "MultiPolygon"
        ? geometry.coordinates
        : [];
  const inRing = (ring: Position[]) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i],
        [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
        inside = !inside;
    }
    return inside;
  };
  return polygons.some((p) => inRing(p[0]) && !p.slice(1).some(inRing));
}
/** Distance in km between two lon/lat points. */
export function distanceKm(a: [number, number], b: [number, number]) {
  const r = Math.PI / 180;
  const h =
    Math.sin(((b[1] - a[1]) * r) / 2) ** 2 +
    Math.cos(a[1] * r) *
      Math.cos(b[1] * r) *
      Math.sin(((b[0] - a[0]) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
/**
 * Spotlight circles for places: nearby places share one circle, and places
 * already inside a spotlit area need none. Overlapping holes would break the cut-out.
 */
export function placeSpots(
  points: [number, number][],
  areas: Geometry[],
  radiusKm = 25,
): { center: [number, number]; radiusKm: number }[] {
  const clusters: [number, number][][] = [];
  for (const p of points) {
    if (areas.some((g) => pointInGeometry(p, g))) continue;
    const near = clusters.find((c) =>
      c.some((q) => distanceKm(p, q) < radiusKm * 2.5),
    );
    if (near) near.push(p);
    else clusters.push([p]);
  }
  const spots = clusters.map((c) => {
    const center: [number, number] = [
      c.reduce((s, p) => s + p[0], 0) / c.length,
      c.reduce((s, p) => s + p[1], 0) / c.length,
    ];
    return {
      center,
      radiusKm: radiusKm + Math.max(0, ...c.map((p) => distanceKm(center, p))),
    };
  });
  // Merged circles can still touch; fold any that overlap into the larger one.
  for (let i = 0; i < spots.length; i++)
    for (let j = spots.length - 1; j > i; j--)
      if (
        distanceKm(spots[i].center, spots[j].center) <
        spots[i].radiusKm + spots[j].radiusKm
      ) {
        spots[i].radiusKm = Math.max(
          spots[i].radiusKm,
          distanceKm(spots[i].center, spots[j].center) + spots[j].radiusKm,
        );
        spots.splice(j, 1);
      }
  return spots;
}

// ------------------------------------------------------------ Style kit
/** Named colours from the lesson contract, tuned to read on the dark map. */
export const NAMED: Record<string, string> = {
  good: "#4fbf7f",
  bad: "#e5604d",
  neutral: "#9aa8a5",
  warning: "#f0b13c",
  planned: "#8fb8de",
  historic: "#b59a76",
  red: "#e5604d",
  orange: "#f08a4b",
  amber: "#f0b13c",
  yellow: "#f1d65c",
  green: "#5cbf6a",
  teal: "#3fbfb0",
  blue: "#5aa5e6",
  indigo: "#7d8bea",
  purple: "#b68be8",
  pink: "#e98bbf",
  brown: "#b07d55",
  grey: "#9aa8a5",
};
/** A named colour, or the fallback for "auto" and unknown names. */
export function namedColor(name: string | undefined, fallback: string) {
  return readableMapColor((name && name !== "auto" && NAMED[name]) || fallback);
}
/** A found feature's status, in words for the legend and tips ("" when in use). */
export const STATUS_WORDS: Record<string, string> = {
  construction: "under construction",
  planned: "planned",
  disused: "disused",
};
/**
 * How a found feature is drawn: the colour, width and dash of its kind,
 * changed by its status. Planned: dashed and fainter. Under construction:
 * short dashes, and areas hatched. Disused: grey and dotted.
 */
export function featureStyle(look: {
  color: string;
  width: number;
  dash: "solid" | "dashed" | "dotted";
  status: string;
}) {
  const disused = look.status === "disused";
  return {
    color: disused ? "#8f9b96" : namedColor(look.color, "#8ecae6"),
    width: look.width,
    dash:
      look.status === "planned"
        ? "dashed"
        : look.status === "construction"
          ? "construction"
          : disused
            ? "dotted"
            : look.dash,
    lineOpacity: look.status === "planned" ? 0.75 : disused ? 0.7 : 0.95,
    fillOpacity: look.status === "planned" ? 0.08 : disused ? 0.1 : 0.24,
    hatched: look.status === "construction",
  } as const;
}
/** Sequential scales, dark to bright so higher values stand out on the dark map. */
export const PALETTES: Record<string, string[]> = {
  heat: HEAT,
  blues: ["#16324a", "#1f5f8b", "#3d8fc6", "#7cc0ea", "#c9e8fb"],
  greens: ["#123a2a", "#1f6b46", "#3a9a5f", "#7cc98a", "#c9efc7"],
  oranges: ["#40220f", "#7a3c13", "#c0621e", "#f0974a", "#fcd29c"],
  purples: ["#2a1840", "#4f2d7a", "#7b52b3", "#ad8be0", "#e0cff7"],
  reds: ["#3d1210", "#7a1f1a", "#bd3a2c", "#ea7a63", "#f9c2b3"],
};
/** Two-sided scales: [most negative, ..., zero, ..., most positive]. */
export const DIVERGING_PALETTES: Record<string, string[]> = {
  "red-green": ["#c8553d", "#e9a17c", "#56615f", "#8fd694", "#2f9e6b"],
  "red-blue": ["#c8553d", "#e9a17c", "#56615f", "#8ec5e8", "#3a86c8"],
  "brown-teal": ["#a8642c", "#d9ab73", "#56615f", "#7fd1c4", "#2a9d8f"],
};
export function paletteRamp(palette: string | undefined, diverging: boolean) {
  return diverging
    ? (DIVERGING_PALETTES[palette ?? ""] ?? DIVERGING_PALETTES["red-blue"])
    : (PALETTES[palette ?? ""] ?? HEAT);
}
/** Colour on a chosen sequential scale; null values are neutral grey. */
export function rampColor(
  value: number | null,
  range: { min: number; max: number } | null,
  ramp: string[],
) {
  if (value === null || !range) return "#56615f";
  const t =
    range.max > range.min ? (value - range.min) / (range.max - range.min) : 1;
  const scaled = Math.min(1, Math.max(0, t)) * (ramp.length - 1);
  const i = Math.min(ramp.length - 2, Math.floor(scaled));
  return mix(ramp[i], ramp[i + 1], scaled - i);
}
/** Colour on a chosen two-sided scale. */
export function rampDiverging(
  value: number | null,
  maxAbs: number,
  ramp: string[],
) {
  if (value === null) return "#3c4645";
  const mid = ramp[2];
  if (!maxAbs) return mid;
  const t = Math.max(-1, Math.min(1, value / maxAbs));
  return t < 0 ? mix(mid, ramp[0], -t) : mix(mid, ramp[4], t);
}
/** Relative brightness 0-1, to pick dark or light text and icons on a colour. */
export function luminance(color: string) {
  const [r, g, b] = hex(color).map((v) => v / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** Diagonal stripes for hatched areas (disputed, planned, no data). */
export function hatchImage() {
  const size = 16,
    canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.strokeStyle = "rgba(240, 244, 240, 0.75)";
  ctx.lineWidth = 2;
  for (const offset of [-size, 0, size]) {
    ctx.beginPath();
    ctx.moveTo(offset, size);
    ctx.lineTo(offset + size, 0);
    ctx.stroke();
  }
  return ctx.getImageData(0, 0, size, size);
}
/** A repeatable random sequence, so dots stay in place between redraws. */
function seeded(text: string) {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}
/** A round number of things per dot, so a dot map is easy to read ("1 dot = 50,000 people"). */
export function dotValue(total: number, dots = 2500) {
  if (total <= 0) return 1;
  const raw = total / dots,
    power = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((m) => m * power).find((v) => v >= raw) ?? raw;
}
/** Points spread inside an area: one per `per` of its value (at most 1500). */
export function dotsIn(
  geometry: Geometry,
  value: number,
  per: number,
  seed: string,
) {
  const bounds = geometryBounds(geometry),
    want = Math.min(1500, Math.round(value / per));
  if (!bounds || want <= 0) return [];
  const random = seeded(seed),
    points: [number, number][] = [];
  for (let tries = 0; points.length < want && tries < want * 40; tries++) {
    const p: [number, number] = [
      bounds[0] + random() * (bounds[2] - bounds[0]),
      bounds[1] + random() * (bounds[3] - bounds[1]),
    ];
    if (pointInGeometry(p, geometry)) points.push(p);
  }
  return points;
}
/**
 * Line width in pixels that covers `km` on the ground at every zoom, for
 * corridors along a route (base-2 growth matches the map's own scaling).
 */
export function groundWidth(km: number, latitude: number) {
  const atZoom0 =
    (km * 1000) /
    (156543.03 * Math.max(0.05, Math.cos((latitude * Math.PI) / 180)));
  return atZoom0;
}

// ------------------------------------------------- Compare, size, classes
/**
 * Keep the part of a polygon west or east of a longitude, for the compare
 * swipe (a vertical screen line is a meridian on a flat Web Mercator map).
 */
export function clipToSide(
  geometry: Geometry,
  lng: number,
  side: "west" | "east",
): Geometry | null {
  const inside = (p: Position) => (side === "west" ? p[0] <= lng : p[0] >= lng);
  const clipRing = (ring: Position[]) => {
    const out: Position[] = [];
    for (let i = 0; i < ring.length - 1; i++) {
      const a = ring[i],
        b = ring[i + 1];
      const ia = inside(a),
        ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) {
        const t = (lng - a[0]) / (b[0] - a[0]);
        out.push([lng, a[1] + t * (b[1] - a[1])]);
      }
    }
    if (out.length < 3) return null;
    out.push(out[0]);
    return out;
  };
  const clipPolygon = (polygon: Position[][]) => {
    const outer = clipRing(polygon[0]);
    if (!outer) return null;
    return [
      outer,
      ...polygon
        .slice(1)
        .map(clipRing)
        .filter((r): r is Position[] => !!r),
    ];
  };
  const polygons =
    geometry.type === "Polygon"
      ? [geometry.coordinates]
      : geometry.type === "MultiPolygon"
        ? geometry.coordinates
        : [];
  const kept = polygons.map(clipPolygon).filter((p): p is Position[][] => !!p);
  if (!kept.length) return null;
  return { type: "MultiPolygon", coordinates: kept };
}
/**
 * A shape moved so its centre sits on `to`, keeping its real size in km
 * (Web Mercator stretches shapes away from the equator; this undoes it).
 */
export function atTrueSize(
  geometry: Geometry,
  from: [number, number],
  to: [number, number],
): Geometry | null {
  const move = ([x, y]: Position): Position => {
    const dyKm = (y - from[1]) * 110.574;
    const dxKm = (x - from[0]) * 111.32 * Math.cos((y * Math.PI) / 180);
    const lat = Math.max(-84, Math.min(84, to[1] + dyKm / 110.574));
    return [
      to[0] + dxKm / (111.32 * Math.max(0.05, Math.cos((lat * Math.PI) / 180))),
      lat,
    ];
  };
  if (geometry.type === "Polygon")
    return {
      type: "Polygon",
      coordinates: geometry.coordinates.map((r) => r.map(move)),
    };
  if (geometry.type === "MultiPolygon")
    return {
      type: "MultiPolygon",
      coordinates: geometry.coordinates.map((p) => p.map((r) => r.map(move))),
    };
  return null;
}
/** Colour by class: the scale steps at each break (low to high). */
export function classColor(
  value: number | null,
  breaks: number[],
  ramp: string[],
) {
  if (value === null) return "#56615f";
  const sorted = [...breaks].sort((a, b) => a - b);
  const classes = sorted.length + 1;
  const index = sorted.filter((b) => value >= b).length;
  return rampColor(index, { min: 0, max: Math.max(1, classes - 1) }, ramp);
}
/** 3 x 3 colours for a bivariate map: first figure left to right, second bottom to top. */
export const BIVARIATE = [
  ["#3b4a4f", "#4d7d8a", "#5fb0c4"],
  ["#7a5a6e", "#7f7f98", "#7fa8c4"],
  ["#c06a8a", "#b58ab0", "#a9b8d8"],
];
/** Which third (0, 1 or 2) a value falls in. */
export function tercile(value: number, range: { min: number; max: number }) {
  if (range.max <= range.min) return 1;
  const t = (value - range.min) / (range.max - range.min);
  return t < 1 / 3 ? 0 : t < 2 / 3 ? 1 : 2;
}
export function bivariateColor(
  a: number | null,
  b: number | null,
  rangeA: { min: number; max: number } | null,
  rangeB: { min: number; max: number } | null,
) {
  if (a === null || b === null || !rangeA || !rangeB) return "#56615f";
  return BIVARIATE[tercile(b, rangeB)][tercile(a, rangeA)];
}
