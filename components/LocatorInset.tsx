"use client";
import { useEffect, useState } from "react";
import type * as maplibregl from "maplibre-gl";
import type { Feature, FeatureCollection, Position } from "geojson";
import { pointInGeometry } from "@/lib/map-geometry";

let countries: Promise<FeatureCollection> | null = null;
const loadCountries = () =>
  (countries ??= fetch("/data/countries.geojson")
    .then((r) =>
      r.ok ? r.json() : { type: "FeatureCollection", features: [] },
    )
    .catch(() => ({ type: "FeatureCollection", features: [] })));

const W = 132,
  H = 104,
  PAD = 8;
/** The overview map shows once the view is this close, on screens wider than
 * 760 px (see .locator-inset). */
export const LOCATOR_MIN_ZOOM = 4.6;
export const locatorShows = (zoom: number) =>
  zoom >= LOCATOR_MIN_ZOOM && !window.matchMedia("(max-width: 760px)").matches;
type Drawing = {
  name: string;
  paths: string[];
  view: [number, number, number, number];
};

/** Which country a point is in (bounding box first, then the shape). */
function countryAt(features: Feature[], at: [number, number]) {
  return features.find((f) => {
    const box = f.bbox;
    if (
      box &&
      (at[0] < box[0] || at[0] > box[2] || at[1] < box[1] || at[1] > box[3])
    )
      return false;
    return pointInGeometry(at, f.geometry);
  });
}

/**
 * A small map in the corner: the country's outline with a box for the part
 * the lesson is zoomed into, so the learner always knows where they are.
 * `onChange` runs once it has appeared, moved or gone, so cards on the map can
 * keep out from under it.
 */
export default function LocatorInset({
  map,
  reference,
  onChange,
}: {
  map: maplibregl.Map | null;
  reference?: [number, number] | null;
  onChange?: () => void;
}) {
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  useEffect(() => onChange?.(), [drawing, onChange]);
  useEffect(() => {
    if (!map) return;
    let cancelled = false;
    const update = async () => {
      // Only when zoomed in far enough to lose sight of the whole country.
      if (map.getZoom() < LOCATOR_MIN_ZOOM) return setDrawing(null);
      const { features } = await loadCountries();
      if (cancelled) return;
      const c = map.getCenter();
      // Tour padding moves the camera centre away from the teaching area.
      // Keep the locator on that area while it remains in view; panning away
      // returns the locator to the country under the camera centre.
      const bounds = map.getBounds();
      const country =
        (reference && bounds.contains(reference)
          ? countryAt(features, reference)
          : null) ?? countryAt(features, [c.lng, c.lat]);
      if (!country) return setDrawing(null);
      const polygons =
        country.geometry.type === "Polygon"
          ? [country.geometry.coordinates]
          : country.geometry.type === "MultiPolygon"
            ? country.geometry.coordinates
            : [];
      const outer = polygons.map((p) => p[0]);
      const all = outer.flat();
      const minLat = Math.min(...all.map((p) => p[1])),
        maxLat = Math.max(...all.map((p) => p[1]));
      const k = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
      const xs = all.map((p) => p[0] * k),
        ys = all.map((p) => -p[1]);
      const [x0, x1, y0, y1] = [
        Math.min(...xs),
        Math.max(...xs),
        Math.min(...ys),
        Math.max(...ys),
      ];
      const scale = Math.min(
        (W - 2 * PAD) / (x1 - x0 || 1),
        (H - 2 * PAD) / (y1 - y0 || 1),
      );
      const ox = (W - (x1 - x0) * scale) / 2,
        oy = (H - (y1 - y0) * scale) / 2;
      const project = ([lon, lat]: Position) => [
        ox + (lon * k - x0) * scale,
        oy + (-lat - y0) * scale,
      ];
      const paths = outer.map(
        (ring) =>
          "M" +
          ring
            .filter(
              (_, i) => i % Math.max(1, Math.floor(ring.length / 400)) === 0,
            )
            .map((p) =>
              project(p)
                .map((v) => v.toFixed(1))
                .join(","),
            )
            .join("L") +
          "Z",
      );
      const b = map.getBounds();
      const [vx0, vy0] = project([b.getWest(), b.getNorth()]),
        [vx1, vy1] = project([b.getEast(), b.getSouth()]);
      setDrawing({
        name: String(country.properties?.name ?? ""),
        paths,
        view: [vx0, vy0, Math.max(4, vx1 - vx0), Math.max(4, vy1 - vy0)],
      });
    };
    map.on("moveend", update);
    void update();
    return () => {
      cancelled = true;
      map.off("moveend", update);
    };
  }, [map, reference]);
  if (!drawing) return null;
  const [x, y, w, h] = drawing.view;
  return (
    <figure
      className="locator-inset"
      aria-label={"Where this is in " + drawing.name}
    >
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        role="img"
        aria-hidden
      >
        {drawing.paths.map((d, i) => (
          <path key={i} d={d} />
        ))}
        <rect x={x} y={y} width={w} height={h} />
      </svg>
      <figcaption>{drawing.name}</figcaption>
    </figure>
  );
}
