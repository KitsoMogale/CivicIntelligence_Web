import type { Geometry, Position } from "geojson";
import { geometryBounds } from "./map-geometry";

export function polygonRings(g: Geometry): Position[][] {
  return g.type === "Polygon"
    ? g.coordinates
    : g.type === "MultiPolygon"
      ? g.coordinates.flat()
      : [];
}

/** Convex teaching envelope. The caller must label it as illustrative. */
export function illustrativeHull(
  points: [number, number][],
): [number, number][] {
  const sorted = [
    ...new Map(points.map((p) => [p.join(","), p])).values(),
  ].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length < 3) return [];
  const cross = (a: number[], b: number[], c: number[]) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const half = (items: [number, number][]) => {
    const result: [number, number][] = [];
    for (const p of items) {
      while (
        result.length > 1 &&
        cross(result[result.length - 2], result[result.length - 1], p) <= 0
      )
        result.pop();
      result.push(p);
    }
    return result;
  };
  const a = half(sorted),
    b = half([...sorted].reverse());
  const hull = [...a.slice(0, -1), ...b.slice(0, -1)];
  return hull.length < 3 ? [] : [...hull, hull[0]];
}

/** Shared, overlapping segments only. Never connect separate areas by a guess. */
export function sharedBorder(a: Geometry, b: Geometry): Position[][] {
  const segments = (g: Geometry) =>
    polygonRings(g).flatMap((r) => r.slice(1).map((q, i) => [r[i], q]));
  const others = segments(b),
    result: Position[][] = [];
  const epsilon = 0.00005;
  for (const [p, q] of segments(a)) {
    const dx = q[0] - p[0],
      dy = q[1] - p[1],
      length2 = dx * dx + dy * dy;
    if (!length2) continue;
    for (const [r, s] of others) {
      if (
        Math.max(r[0], s[0]) < Math.min(p[0], q[0]) - epsilon ||
        Math.min(r[0], s[0]) > Math.max(p[0], q[0]) + epsilon ||
        Math.max(r[1], s[1]) < Math.min(p[1], q[1]) - epsilon ||
        Math.min(r[1], s[1]) > Math.max(p[1], q[1]) + epsilon
      )
        continue;
      const cross = (v: Position) =>
        Math.abs(dx * (v[1] - p[1]) - dy * (v[0] - p[0])) / Math.sqrt(length2);
      if (cross(r) > epsilon || cross(s) > epsilon) continue;
      const t = (v: Position) =>
        ((v[0] - p[0]) * dx + (v[1] - p[1]) * dy) / length2;
      const lo = Math.max(0, Math.min(t(r), t(s))),
        hi = Math.min(1, Math.max(t(r), t(s)));
      if (hi - lo > 0.000001)
        result.push([
          [p[0] + lo * dx, p[1] + lo * dy],
          [p[0] + hi * dx, p[1] + hi * dy],
        ]);
    }
  }
  return result;
}

export function penLines(
  kind: "underline" | "bracket",
  geometry: Geometry,
): Position[][] {
  if (kind === "underline") {
    if (geometry.type === "LineString") return [geometry.coordinates];
    if (geometry.type === "MultiLineString") return geometry.coordinates;
  }
  const b = geometryBounds(geometry);
  if (!b) return [];
  const [w, s, e, n] = b,
    dx = Math.max(0.005, (e - w) * 0.08);
  return kind === "underline"
    ? [
        [
          [w, s],
          [e, s],
        ],
      ]
    : [
        [
          [w + dx, n],
          [w, n],
          [w, s],
          [w + dx, s],
        ],
        [
          [e - dx, n],
          [e, n],
          [e, s],
          [e - dx, s],
        ],
      ];
}

/** A restrained pen texture for annotations only; geographic shapes stay exact. */
export function sketchLine(line: Position[]): Position[] {
  return line.flatMap((p, i) => {
    const q = line[i + 1];
    if (!q) return [p];
    const dx = q[0] - p[0],
      dy = q[1] - p[1];
    return [p, [p[0] + dx * 0.5 - dy * 0.008, p[1] + dy * 0.5 + dx * 0.008]];
  });
}
