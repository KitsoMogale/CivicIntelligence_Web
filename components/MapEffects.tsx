"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { Feature, Geometry, Position } from "geojson";
import { useTeaching } from "@/lib/teaching-store";
import { currentSection } from "@/lib/tour-runtime";
import type { MapEffect } from "@/lib/tour-schema";
import { areaFeatures, geometryAnchor } from "@/lib/map-geometry";
import { headlineText } from "@/lib/headline";
import { mainFrameLabel } from "@/lib/map-style";
import type { TeachingDocument } from "@/lib/teaching";

const TRACE = "lesson-effect-trace",
  TRAVEL = "lesson-effect-travel";

/** A gentle arc from a to b, as the map draws curved links. */
function arc(a: Position, b: Position, bend = 0.18): Position[] {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const c = [a[0] + dx / 2 - dy * bend, a[1] + dy / 2 + dx * bend];
  return Array.from({ length: 25 }, (_, i) => {
    const t = i / 24;
    return [
      (1 - t) ** 2 * a[0] + 2 * (1 - t) * t * c[0] + t ** 2 * b[0],
      (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * c[1] + t ** 2 * b[1],
    ];
  });
}

type Located = Map<string, { at: [number, number]; line?: Position[][] }>;

/** Where a map ID is: a place, a shape's middle, a link's path, or an area's centre. */
async function locate(doc: TeachingDocument, ids: string[]): Promise<Located> {
  // A link (a drawn line or arrow, or a flow) is traced along its path: its ends and stops, located first.
  const links = new Map<string, { path: string[]; curved: boolean }>();
  for (const layer of doc.layers)
    if (layer.kind === "links")
      for (const k of layer.links)
        if (ids.includes(k.id) && !links.has(k.id))
          links.set(k.id, { path: [k.from, ...k.via, k.to], curved: layer.curved });
  const ends = [...new Set([...links.values()].flatMap((l) => l.path))];
  const found: Located = ends.length
    ? await locate(doc, ends.filter((id) => !links.has(id)))
    : new Map();
  for (const [id, { path, curved }] of links) {
    const points = path.map((p) => found.get(p)?.at);
    if (points.some((p) => !p)) continue;
    const line = points as Position[];
    found.set(id, {
      at: line[Math.floor(line.length / 2)] as [number, number],
      line: [curved && line.length === 2 ? arc(line[0], line[1]) : line],
    });
  }
  const areas: string[] = [];
  for (const id of ids.filter((x) => !links.has(x))) {
    let hit = false;
    for (const layer of doc.layers) {
      if (layer.kind === "places") {
        const p = layer.places.find((x) => x.id === id);
        if (p) {
          found.set(id, { at: [p.longitude, p.latitude] });
          hit = true;
        }
      } else if (layer.kind === "shapes") {
        const s = layer.shapes.find((x) => x.id === id);
        if (s) {
          const g = s.geometry as Geometry;
          const lines =
            g.type === "LineString"
              ? [g.coordinates]
              : g.type === "MultiLineString"
                ? g.coordinates
                : [];
          const at = geometryAnchor(g);
          if (at) found.set(id, { at, line: lines.length ? lines : undefined });
          hit = true;
        }
      }
      if (hit) break;
    }
    if (!hit) areas.push(id);
  }
  if (areas.length) {
    const shapes = await areaFeatures(areas);
    for (const [id, f] of shapes) {
      const at = geometryAnchor(f.geometry);
      if (at) found.set(id, { at });
    }
  }
  return found;
}

function lineLength(line: Position[]) {
  let total = 0;
  for (let i = 1; i < line.length; i++)
    total += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
  return total;
}
/** The first `t` (0-1) of a line, by length. */
function partOf(line: Position[], t: number): Position[] {
  if (t >= 1) return line;
  const goal = lineLength(line) * Math.max(0, t);
  const out: Position[] = [line[0]];
  let done = 0;
  for (let i = 1; i < line.length; i++) {
    const step = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
    if (done + step >= goal) {
      const f = step ? (goal - done) / step : 0;
      out.push([line[i - 1][0] + (line[i][0] - line[i - 1][0]) * f, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * f]);
      return out;
    }
    out.push(line[i]);
    done += step;
  }
  return out;
}

function ensureLayers(map: maplibregl.Map) {
  for (const id of [TRACE, TRAVEL])
    if (!map.getSource(id)) map.addSource(id, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  if (!map.getLayer(TRACE + "-glow"))
    map.addLayer({ id: TRACE + "-glow", type: "line", source: TRACE, layout: { "line-cap": "round", "line-join": "round" },
                   paint: { "line-color": "#ffd479", "line-width": 12, "line-opacity": 0.28, "line-blur": 5 } });
  if (!map.getLayer(TRACE))
    map.addLayer({ id: TRACE, type: "line", source: TRACE, layout: { "line-cap": "round", "line-join": "round" },
                   paint: { "line-color": "#ffd479", "line-width": 4.5 } });
  if (!map.getLayer(TRAVEL))
    map.addLayer({ id: TRAVEL, type: "line", source: TRAVEL, layout: { "line-cap": "round", "line-join": "round" },
                   paint: { "line-color": "#7fd1ff", "line-width": 3.5, "line-dasharray": [1.5, 1.2] } });
}

function setLines(map: maplibregl.Map, source: string, lines: Position[][]) {
  const data: { type: "FeatureCollection"; features: Feature[] } = {
    type: "FeatureCollection",
    features: lines.filter((l) => l.length >= 2).map((coordinates) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } })),
  };
  (map.getSource(source) as maplibregl.GeoJSONSource | undefined)?.setData(data);
}

/** The headline card: a big number counting up, with what it means. */
function Headline({ effect, fresh }: { effect: Extract<MapEffect, { kind: "headline" }>; fresh: boolean }) {
  const [shown, setShown] = useState(fresh ? 0 : effect.value);
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!fresh || reduced) {
      setShown(effect.value);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 1400);
      setShown(effect.value * (1 - Math.pow(1 - t, 3)));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [effect.id, effect.version, effect.value, fresh]);
  return (
    <figure className={"map-headline" + (fresh ? " fresh" : "")} role="status" aria-label={`${headlineText(effect.value, effect.unit)} ${effect.label}`}>
      <strong>{headlineText(shown, effect.unit, effect.value)}</strong>
      <figcaption>
        <span>{effect.label}</span>
        {effect.detail && <small>{effect.detail}</small>}
      </figcaption>
    </figure>
  );
}

/**
 * Runs the map effects that storyboard scenes start: headline numbers, traced
 * routes, journeys through places and time-lapses. Only the current beat's
 * effects animate; earlier ones are shown in their final state.
 */
export default function MapEffects({ map }: { map: maplibregl.Map | null }) {
  const doc = useTeaching((s) => s.document);
  const beat = useTeaching((s) => s.beat);
  // Grows each time a part is shown, so replaying a part restarts its animations.
  const beatRun = useTeaching((s) => s.beatRun);
  const effects = useMemo(() => doc.intelligence?.effects ?? [], [doc.intelligence?.effects]);
  const section = currentSection(doc);
  const freshKey = JSON.stringify(section?.beats?.[beat]?.actions ?? effects.map((e) => e.id));
  const fresh = useMemo(() => new Set<string>(JSON.parse(freshKey)), [freshKey]);
  const [styleVersion, setStyleVersion] = useState(0);
  const marker = useRef<maplibregl.Marker | null>(null);
  useEffect(() => {
    if (!map) return;
    const reload = () => setStyleVersion((v) => v + 1);
    map.on("style.load", reload);
    return () => {
      map.off("style.load", reload);
    };
  }, [map]);

  // Traced routes and journeys.
  const drawn = effects.filter((e) => e.kind === "trace" || e.kind === "travel");
  const key = JSON.stringify([drawn.map((e) => [e.id, e.version, fresh.has(e.id)]), drawn.some((e) => fresh.has(e.id)) ? beatRun : 0]);
  useEffect(() => {
    if (!map) return;
    let cancelled = false,
      frame = 0;
    const lines = effects.filter((e): e is Extract<MapEffect, { kind: "trace" }> => e.kind === "trace");
    const trips = effects.filter((e): e is Extract<MapEffect, { kind: "travel" }> => e.kind === "travel");
    const run = async () => {
      if (!map.isStyleLoaded()) await new Promise((r) => map.once("idle", r));
      if (cancelled) return;
      ensureLayers(map);
      const where = await locate(doc, [...lines.flatMap((e) => e.targets), ...trips.flatMap((e) => e.stops)]);
      if (cancelled) return;
      const traced = lines.map((e) => ({ e, paths: e.targets.flatMap((t) => where.get(t)?.line ?? []) }));
      const routes = trips.map((e) => ({ e, path: e.stops.map((s) => where.get(s)?.at).filter((p): p is [number, number] => !!p) }));
      marker.current?.remove();
      marker.current = null;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const moving = routes.find((r) => fresh.has(r.e.id) && r.path.length >= 2);
      if (moving && !reduced) {
        const el = document.createElement("div");
        el.className = "map-traveller";
        const label = document.createElement("span");
        label.textContent = moving.e.label;
        el.append(label);
        marker.current = new maplibregl.Marker({ element: el }).setLngLat(moving.path[0]).addTo(map);
      }
      const start = performance.now();
      const tick = (now: number) => {
        if (cancelled) return;
        let busy = false;
        const traceLines: Position[][] = [];
        for (const { e, paths } of traced) {
          const t = fresh.has(e.id) && !reduced ? Math.min(1, (now - start) / e.durationMs) : 1;
          busy ||= t < 1;
          for (const p of paths) traceLines.push(partOf(p, t));
        }
        const travelLines: Position[][] = [];
        for (const { e, path } of routes) {
          const t = fresh.has(e.id) && !reduced ? Math.min(1, (now - start) / e.durationMs) : 1;
          busy ||= t < 1;
          const part = partOf(path, t);
          travelLines.push(part);
          if (moving && e.id === moving.e.id && marker.current) {
            marker.current.setLngLat(part[part.length - 1] as [number, number]);
            // Once it arrives, the label gives way to the place and its card.
            marker.current.getElement().classList.toggle("arrived", t >= 1);
          }
        }
        setLines(map, TRACE, traceLines);
        setLines(map, TRAVEL, travelLines);
        if (busy) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    };
    void run();
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
    // The effect list, freshness and base map decide what is drawn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key, styleVersion]);
  useEffect(
    () => () => {
      marker.current?.remove();
    },
    [],
  );

  // Time-lapse: step through the layer's periods, ending on the latest.
  const play = effects.find((e): e is Extract<MapEffect, { kind: "play" }> => e.kind === "play");
  const playFresh = !!play && fresh.has(play.id);
  useEffect(() => {
    if (!play || !playFresh) return;
    const layer = doc.layers.find((l) => l.id === play.layerId);
    if (!layer || layer.kind !== "areas" || !layer.frames.length) return;
    const main = mainFrameLabel(layer);
    const labels = [...new Set([...layer.frames.map((f) => f.label), main])].sort((a, b) =>
      /^\d{4}/.test(a) && /^\d{4}/.test(b) ? a.localeCompare(b) : a === main ? 1 : b === main ? -1 : 0,
    );
    const store = useTeaching.getState();
    let i = 0;
    store.setFrame(labels[0] === main ? "" : labels[0]);
    const timer = setInterval(() => {
      i += 1;
      if (i >= labels.length) return clearInterval(timer);
      useTeaching.getState().setFrame(labels[i] === main ? "" : labels[i]);
    }, play.intervalMs);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [play?.id, play?.version, playFresh, playFresh ? beatRun : 0]);

  const headline = effects.find((e): e is Extract<MapEffect, { kind: "headline" }> => e.kind === "headline");
  const headlineFresh = !!headline && fresh.has(headline.id);
  return headline ? (
    <Headline key={headlineFresh ? `${headline.id}:${beatRun}` : headline.id} effect={headline} fresh={headlineFresh} />
  ) : null;
}
