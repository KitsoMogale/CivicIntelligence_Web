"use client";
import { useEffect, useState } from "react";
import type { Map as LibreMap, ImageSource } from "maplibre-gl";
import { X, Sparkles } from "lucide-react";
import { useTeaching } from "@/lib/teaching-store";
import type { GridLayer } from "@/lib/teaching";
import {
  gridKey,
  gridCell,
  gridColor,
  gridPalettes,
  NAIROBI_GRID,
  validatePopulationGrid,
  WORLDPOP_SOURCE,
  type PopulationGrid as GridData,
  type GridPalette,
} from "@/lib/population-grid";

const loaded = new Map<string, Promise<GridData>>();
const refreshers = new Map<string, Set<() => void>>();
function load(layer: GridLayer) {
  const key = gridKey(layer);
  if (!loaded.has(key)) {
    const url =
      key === gridKey(NAIROBI_GRID)
        ? "/data/population/nairobi-2025-100m.json"
        : "/api/population-grid?" +
          new URLSearchParams({
            year: String(layer.year),
            resolution: layer.resolution,
            bounds: layer.bounds.join(","),
          });
    const promise = fetch(url).then(async (response) => {
      if (!response.ok) throw new Error("Population grid unavailable");
      const grid = validatePopulationGrid(await response.json());
      if (
        grid.year !== layer.year ||
        grid.resolution !== layer.resolution ||
        grid.provider !== layer.provider
      )
        throw new Error("Population grid metadata mismatch");
      const tolerance = layer.resolution === "100m" ? 2 / 1200 : 2 / 120;
      if (
        grid.bounds.some(
          (value, i) => Math.abs(value - layer.bounds[i]) > tolerance,
        )
      )
        throw new Error("Population grid area mismatch");
      return grid;
    });
    loaded.set(key, promise);
    if (loaded.size > 12) loaded.delete(loaded.keys().next().value!);
    promise.catch(() => {
      if (loaded.get(key) === promise) loaded.delete(key);
    });
  }
  return loaded.get(key)!;
}
function useGrid(layer: GridLayer) {
  const [data, setData] = useState<GridData | null>(null),
    [error, setError] = useState(false),
    [retry, setRetry] = useState(0);
  const key = gridKey(layer);
  useEffect(() => {
    let current = true;
    const refresh = () => setRetry((value) => value + 1);
    const watchers = refreshers.get(key) ?? new Set<() => void>();
    watchers.add(refresh);
    refreshers.set(key, watchers);
    setData(null);
    setError(false);
    load(layer)
      .then((value) => {
        if (current) setData(value);
      })
      .catch(() => {
        if (current) setError(true);
      });
    return () => {
      current = false;
      watchers.delete(refresh);
      if (!watchers.size) refreshers.delete(key);
    };
    // The request is completely represented by key.
  }, [key, retry]);
  return {
    data,
    error,
    retry: () => {
      loaded.delete(key);
      refreshers.get(key)?.forEach((refresh) => refresh());
    },
  };
}

/** One raster image retains native cells, including transparent NoData; no point smoothing. */
export function PopulationGridOverlay({
  map,
  layer,
  styleVersion,
}: {
  map: LibreMap;
  layer: GridLayer;
  styleVersion: number;
}) {
  const { data } = useGrid(layer);
  const id = "lesson-grid-" + layer.id;
  useEffect(() => {
    if (!data || !styleVersion || !map.getStyle()) return;
    const canvas = document.createElement("canvas");
    canvas.width = data.width;
    canvas.height = Math.min(2048, data.height * 8);
    const context = canvas.getContext("2d");
    if (!context) return;
    const pixels = context.createImageData(canvas.width, canvas.height);
    const nativePixels = new Uint8ClampedArray(data.values.length * 4);
    data.values.forEach((value, i) =>
      nativePixels.set(gridColor(value, layer.palette, layer.maximum), i * 4),
    );
    // Reproject row positions to Web Mercator; colours are copied by nearest native cell.
    // This avoids stretching latitude-spaced rows incorrectly at high latitudes.
    const north = Math.asinh(Math.tan((data.bounds[3] * Math.PI) / 180));
    const south = Math.asinh(Math.tan((data.bounds[1] * Math.PI) / 180));
    for (let y = 0; y < canvas.height; y++) {
      const latitude =
        (Math.atan(
          Math.sinh(north + ((south - north) * (y + 0.5)) / canvas.height),
        ) *
          180) /
        Math.PI;
      const row = Math.max(
        0,
        Math.min(
          data.height - 1,
          Math.floor(
            ((data.bounds[3] - latitude) / (data.bounds[3] - data.bounds[1])) *
              data.height,
          ),
        ),
      );
      pixels.data.set(
        nativePixels.subarray(row * data.width * 4, (row + 1) * data.width * 4),
        y * data.width * 4,
      );
    }
    context.putImageData(pixels, 0, 0);
    const [w, s, e, n] = data.bounds;
    const coordinates: [
      [number, number],
      [number, number],
      [number, number],
      [number, number],
    ] = [
      [w, n],
      [e, n],
      [e, s],
      [w, s],
    ];
    const image = canvas.toDataURL("image/png");
    const source = map.getSource(id) as ImageSource | undefined;
    if (source) source.updateImage({ url: image, coordinates });
    else map.addSource(id, { type: "image", url: image, coordinates });
    if (!map.getLayer(id))
      map.addLayer(
        {
          id,
          type: "raster",
          source: id,
          paint: {
            "raster-opacity": layer.options?.opacity ?? 0.8,
            "raster-resampling": "nearest",
            "raster-fade-duration": 0,
          },
          minzoom: layer.options?.minZoom ?? 0,
          maxzoom: layer.options?.maxZoom ?? 22,
        },
        map.getLayer("lesson-zones-fill")
          ? "lesson-zones-fill"
          : map.getLayer("lesson-places")
            ? "lesson-places"
            : undefined,
      );
    map.setPaintProperty(id, "raster-opacity", layer.options?.opacity ?? 0.8);
    map.getContainer().dataset.populationGrid = JSON.stringify({
      layer: layer.id,
      width: data.width,
      height: data.height,
      year: data.year,
      cells: data.values.length,
      resampling: "nearest",
    });
    const click = (event: {
      lngLat: { lng: number; lat: number };
      point: { x: number; y: number };
    }) => {
      const cell = gridCell(data, event.lngLat.lng, event.lngLat.lat);
      if (!cell) return;
      const marker =
        map.getLayer("lesson-places") &&
        map.queryRenderedFeatures([event.point.x, event.point.y], {
          layers: ["lesson-places"],
        }).length;
      if (marker) return;
      useTeaching
        .getState()
        .apply([{ type: "select", source: layer.id, element: cell.id }]);
    };
    map.on("click", click);
    return () => {
      map.off("click", click);
      try {
        if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource(id)) map.removeSource(id);
        delete map.getContainer().dataset.populationGrid;
      } catch {
        /* The parent may have already disposed the map. */
      }
    };
  }, [
    map,
    data,
    id,
    layer.palette,
    layer.maximum,
    layer.options?.opacity,
    layer.options?.minZoom,
    layer.options?.maxZoom,
    styleVersion,
  ]);
  return null;
}

export function PopulationGridKey({ layer }: { layer: GridLayer }) {
  const { data, error, retry } = useGrid(layer);
  const apply = (patch: Partial<GridLayer>) =>
    useTeaching
      .getState()
      .apply([{ type: "set_layer", layer: { ...layer, ...patch } }]);
  const stops = [0, 1, 10, 100, layer.maximum]
    .filter((n, i, all) => n <= layer.maximum && all.indexOf(n) === i)
    .sort((a, b) => a - b);
  return (
    <div className="population-grid-key">
      <strong>
        {layer.year} · modelled people per {layer.resolution} cell
      </strong>
      <span
        className="population-grid-scale"
        style={{
          background: `linear-gradient(90deg, ${gridPalettes[layer.palette].map((c) => `rgb(${c.join(",")})`).join(",")})`,
        }}
      />
      <div className="population-grid-values">
        {stops.map((n) => (
          <span
            key={n}
            style={{
              left: `${(Math.log1p(n) / Math.log1p(layer.maximum)) * 100}%`,
              transform:
                n === 0
                  ? "none"
                  : n === layer.maximum
                    ? "translateX(-100%)"
                    : "translateX(-50%)",
            }}
          >
            {n === layer.maximum ? "≥ " : ""}
            {n.toLocaleString()}
          </span>
        ))}
      </div>
      <em>
        Logarithmic colour scale · cells stay distinct when zoomed in.
        Transparent cells have zero or no data; click to distinguish them.
      </em>
      <label>
        Opacity{" "}
        <input
          aria-label={"Opacity for " + layer.title}
          type="range"
          min="0"
          max="1"
          step="0.05"
          value={layer.options?.opacity ?? 0.8}
          onChange={(e) =>
            apply({
              options: { ...layer.options, opacity: Number(e.target.value) },
            })
          }
        />
      </label>
      <label>
        Colours{" "}
        <select
          aria-label={"Colours for " + layer.title}
          value={layer.palette}
          onChange={(e) => apply({ palette: e.target.value as GridPalette })}
        >
          <option value="heat">Heat</option>
          <option value="purples">Purples</option>
          <option value="greens">Greens</option>
        </select>
      </label>
      {error ? (
        <span role="status">
          Population grid unavailable.{" "}
          <button onClick={retry}>Retry population grid</button>
        </span>
      ) : (
        <small>
          {data
            ? `${data.width.toLocaleString()} × ${data.height.toLocaleString()} native cells · CC BY 4.0`
            : "Loading population cells…"}
        </small>
      )}
      <em>
        {layer.resolution === "100m"
          ? "3 arc-seconds, about 100 m at the equator."
          : "30 arc-seconds, about 1 km at the equator."}{" "}
        Model estimates, not counted households.
      </em>
    </div>
  );
}

export function PopulationGridDetails({
  layer,
  element,
}: {
  layer: GridLayer;
  element: string;
}) {
  const { data, error } = useGrid(layer);
  const [row, column] = element.slice(5).split("-").map(Number);
  const value =
    data && row < data.height && column < data.width
      ? data.values[row * data.width + column]
      : null;
  const longitude = data
    ? data.bounds[0] +
      ((column + 0.5) * (data.bounds[2] - data.bounds[0])) / data.width
    : null;
  const latitude = data
    ? data.bounds[3] -
      ((row + 0.5) * (data.bounds[3] - data.bounds[1])) / data.height
    : null;
  const close = () =>
    useTeaching
      .getState()
      .apply([{ type: "select", source: null, element: null }]);
  return (
    <section className="map-inspector" aria-label="Selected map item">
      <button
        className="icon-button map-inspector-close"
        aria-label="Close details"
        onClick={close}
      >
        <X size={14} />
      </button>
      <span className="map-inspector-layer">{layer.title}</span>
      <h3>Population grid cell</h3>
      <p className="map-inspector-facts">
        {!data
          ? error
            ? "Grid unavailable"
            : "Loading cell…"
          : value === null
            ? "No data for this cell"
            : `≈ ${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} people · ${layer.year}`}
      </p>
      <p>
        {layer.resolution} nominal resolution · modelled estimate, not an
        address-level census count. Zero and missing data are different; neither
        identifies individual households.
      </p>
      {longitude !== null && latitude !== null && (
        <small>
          Cell centre: {latitude.toFixed(5)}, {longitude.toFixed(5)}
        </small>
      )}
      <details>
        <summary>Source and licence</summary>
        <a href={WORLDPOP_SOURCE.url} target="_blank" rel="noreferrer">
          {WORLDPOP_SOURCE.title}
        </a>
        {data && (
          <p>
            {data.nativeResolution} · retrieved {data.retrievedAt}
          </p>
        )}
      </details>
      <div className="map-inspector-actions">
        <button
          className="ask"
          onClick={() =>
            useTeaching
              .getState()
              .ask(
                `Explain the selected ${layer.year} WorldPop population cell ${element} in ${layer.title}. It has ${value === null ? "no data" : value + " estimated people"} per ${layer.resolution} cell at ${latitude}, ${longitude}. Explain uncertainty without treating it as a household count.`,
              )
          }
        >
          <Sparkles size={12} /> Ask AI about this cell
        </button>
      </div>
    </section>
  );
}
