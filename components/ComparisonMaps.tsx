"use client";
import { useEffect, useMemo, useState } from "react";
import type { Feature } from "geojson";
import {
  areaFeatures,
  geometryBounds,
  mergeBounds,
  rampColor,
  rampDiverging,
  bivariateColor,
  valueRange,
  classColor,
  categoryColors,
  dotsIn,
  dotValue,
  paletteRamp,
} from "@/lib/map-geometry";
import {
  areaAccent,
  areaRamp,
  areaValues,
  categoryColorMap,
  layerMaxAbs,
  layerRange,
} from "@/lib/map-style";
import { formatMapNumber } from "@/lib/map-tool-options";
import { polygonRings } from "@/lib/map-annotations";
import type { AreasLayer, TeachingDocument, TourStep } from "@/lib/teaching";
import { useTeaching } from "@/lib/teaching-store";

/** Lightweight geographic views share a camera, including wheel zoom and drag pan. */
export default function ComparisonMaps({
  doc,
  comparison,
}: {
  doc: TeachingDocument;
  comparison: NonNullable<TourStep["compare"]>;
}) {
  const entries = useMemo(
    () =>
      [
        { layer: comparison.left, year: comparison.leftYear },
        { layer: comparison.right, year: comparison.rightYear },
        ...(comparison.extra ?? []),
      ].flatMap((e) => {
        const layer = doc.layers.find((l) => l.id === e.layer);
        return layer?.kind === "areas" ? [{ layer, year: e.year }] : [];
      }),
    [doc.layers, comparison],
  );
  const [shapes, setShapes] = useState(new Map<string, Feature>());
  const [camera, setCamera] = useState({ zoom: 1, x: 0, y: 0 });
  useEffect(() => {
    let alive = true;
    setCamera({ zoom: 1, x: 0, y: 0 });
    areaFeatures(entries.flatMap((e) => e.layer.areas.map((a) => a.id))).then(
      (data) => {
        if (alive) setShapes(data);
      },
    );
    return () => {
      alive = false;
    };
  }, [entries]);
  const bounds = mergeBounds(
    [...shapes.values()].map((f) => geometryBounds(f.geometry)),
  );
  if (!bounds)
    return <div className="comparison-maps">Loading comparison maps…</div>;
  const mercatorY = (lat: number) =>
    (Math.log(
      Math.tan(
        Math.PI / 4 + (Math.max(-85, Math.min(85, lat)) * Math.PI) / 360,
      ),
    ) *
      180) /
    Math.PI;
  const [w, s, e, n] = bounds;
  const top = mercatorY(n),
    bottom = mercatorY(s);
  const scale = Math.min(
    440 / Math.max(0.01, e - w),
    330 / Math.max(0.01, top - bottom),
  );
  const project = (p: number[]) => [
    250 + (p[0] - (w + e) / 2) * scale,
    190 - (mercatorY(p[1]) - (top + bottom) / 2) * scale,
  ];
  const path = (f: Feature) =>
    polygonRings(f.geometry)
      .map(
        (r) =>
          r.map((p, i) => (i ? "L" : "M") + project(p).join(",")).join(" ") +
          "Z",
      )
      .join(" ");
  const comparisonRange = (l: AreasLayer) =>
    valueRange(
      entries
        .filter((e) => e.layer.unit === l.unit && e.layer.style === l.style)
        .flatMap((e) => [...areaValues(e.layer, e.year || null).values()]),
    );
  const comparisonRamp = (l: AreasLayer) =>
    areaRamp(
      entries.find((e) => e.layer.unit === l.unit && e.layer.style === l.style)
        ?.layer ?? l,
    );
  const color = (l: AreasLayer, id: string, year: string) => {
    const v = areaValues(l, year || null).get(id) ?? null;
    if (l.style === "categories") {
      const category = l.areas.find((a) => a.id === id)?.category ?? "";
      return l.colors.some((c) => c.category === category && c.color !== "auto")
        ? categoryColorMap(l).get(category) || "#56615f"
        : categoryColors(
            entries.flatMap((e) => e.layer.areas.map((a) => a.category)),
          ).get(category) || "#56615f";
    }
    if (l.style === "diverging") {
      const range = comparisonRange(l);
      return rampDiverging(
        v,
        range ? Math.max(Math.abs(range.min), Math.abs(range.max)) : 0,
        comparisonRamp(l),
      );
    }
    if (l.style === "heat")
      return l.breaks.length
        ? classColor(v, l.breaks, comparisonRamp(l))
        : rampColor(v, comparisonRange(l), comparisonRamp(l));
    if (l.style === "bivariate")
      return bivariateColor(
        v,
        l.second?.values.find((a) => a.id === id)?.value ?? null,
        layerRange(l),
        valueRange(l.second?.values.map((a) => a.value) ?? []),
      );
    return areaAccent(l);
  };
  return (
    <section
      className={"comparison-maps " + comparison.layout}
      aria-label="Comparison maps"
    >
      <p>
        Drag to pan · scroll or use +/− to zoom · click an area for details{" "}
        <button onClick={() => setCamera({ zoom: 1, x: 0, y: 0 })}>
          Reset views
        </button>
        <button
          aria-label="Zoom comparison maps in"
          onClick={() =>
            setCamera((c) => ({ ...c, zoom: Math.min(12, c.zoom * 1.25) }))
          }
        >
          +
        </button>
        <button
          aria-label="Zoom comparison maps out"
          onClick={() =>
            setCamera((c) => ({ ...c, zoom: Math.max(1, c.zoom / 1.25) }))
          }
        >
          −
        </button>
      </p>
      <div
        className="comparison-grid"
        style={{
          gridTemplateColumns: `repeat(${comparison.layout === "small-maps" && entries.length > 2 ? 2 : entries.length}, minmax(0, 1fr))`,
        }}
      >
        {entries.map(({ layer, year }, i) => (
          <figure key={i}>
            <figcaption>
              {layer.title}{" "}
              <small>
                {year || layer.asOf || "Latest available"} · {layer.unit}
              </small>
            </figcaption>
            <svg
              viewBox="0 0 500 380"
              role="group"
              aria-label={layer.title + " " + year}
              onWheel={(event) => {
                event.preventDefault();
                setCamera((c) => ({
                  ...c,
                  zoom: Math.max(
                    1,
                    Math.min(12, c.zoom * (event.deltaY > 0 ? 0.9 : 1.1)),
                  ),
                }));
              }}
              onPointerDown={(event) => {
                if ((event.target as Element).closest("path")) return;
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId))
                  return;
                const rect = event.currentTarget.getBoundingClientRect();
                setCamera((c) => ({
                  ...c,
                  x: c.x + (event.movementX * 500) / rect.width,
                  y: c.y + (event.movementY * 380) / rect.height,
                }));
              }}
              onPointerUp={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId))
                  event.currentTarget.releasePointerCapture(event.pointerId);
              }}
            >
              <g
                transform={`translate(${camera.x} ${camera.y}) translate(250 190) scale(${camera.zoom}) translate(-250 -190)`}
              >
                {layer.areas.map((a) => {
                  const f = shapes.get(a.id);
                  if (!f) return null;
                  const text =
                    a.label +
                    ": " +
                    formatMapNumber(
                      areaValues(layer, year || null).get(a.id) ?? null,
                      layer.unit,
                      layer.options,
                    );
                  const select = () => {
                    useTeaching.getState().setFrame(year || "");
                    useTeaching
                      .getState()
                      .apply([
                        { type: "select", source: layer.id, element: a.id },
                      ]);
                  };
                  return (
                    <g key={a.id}>
                      <path
                        d={path(f)}
                        fill={
                          layer.style === "outline" || layer.style === "dots"
                            ? "#12211f"
                            : color(layer, a.id, year)
                        }
                        fillRule="evenodd"
                        stroke="#d7e5dc"
                        strokeWidth={0.7 / camera.zoom}
                        tabIndex={0}
                        role="button"
                        aria-label={text}
                        onClick={select}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            select();
                          }
                        }}
                      >
                        <title>{text}</title>
                      </path>
                      {layer.style === "dots" &&
                        dotsIn(
                          f.geometry,
                          areaValues(layer, year || null).get(a.id) ?? 0,
                          layer.options?.dotsPer ??
                            dotValue(
                              [
                                ...areaValues(layer, year || null).values(),
                              ].reduce<number>(
                                (sum, v) => sum + Math.max(0, v ?? 0),
                                0,
                              ),
                            ),
                          layer.id + a.id,
                        ).map((p, j) => {
                          const [cx, cy] = project(p);
                          return (
                            <circle
                              key={j}
                              cx={cx}
                              cy={cy}
                              r={1.2 / camera.zoom}
                              fill={areaAccent(layer)}
                              pointerEvents="none"
                            />
                          );
                        })}
                    </g>
                  );
                })}
              </g>
            </svg>
            <footer>
              {["heat", "diverging"].includes(layer.style) &&
                comparisonRange(layer) && (
                  <span className="comparison-scale">
                    <span>
                      {formatMapNumber(
                        comparisonRange(layer)!.min,
                        layer.unit,
                        layer.options,
                      )}
                    </span>
                    <i
                      style={{
                        background: `linear-gradient(90deg, ${comparisonRamp(layer).join(",")})`,
                      }}
                    />
                    <span>
                      {formatMapNumber(
                        comparisonRange(layer)!.max,
                        layer.unit,
                        layer.options,
                      )}
                    </span>
                  </span>
                )}
              {layer.options?.howToRead ||
                "Comparable numeric maps share a scale; hover for exact figures."}{" "}
              {layer.sources[0] && (
                <a href={layer.sources[0].url} target="_blank" rel="noreferrer">
                  Source
                </a>
              )}
            </footer>
          </figure>
        ))}
      </div>
    </section>
  );
}
