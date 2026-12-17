"use client";
import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Layers, Pause, Play } from "lucide-react";
import { useTeaching } from "@/lib/teaching-store";
import type { AreasLayer, MapLayer } from "@/lib/teaching";
import {
  BIVARIATE,
  classColor,
  dotValue,
  featureStyle,
  namedColor,
  paletteRamp,
  placeColors,
  shortNumber,
  STATUS_WORDS,
} from "@/lib/map-geometry";
import {
  activeFrame,
  areaAccent,
  areaRamp,
  areaValues,
  categoryColorMap,
  categoryKey,
  layerMaxAbs,
  layerRange,
  mainFrameLabel,
} from "@/lib/map-style";
import { CATEGORY_ICONS } from "@/lib/map-icons";
import { visibleLayers } from "@/lib/teaching";
import { PopulationGridKey } from "./PopulationGrid";

const fmt = (n: number) =>
  Math.abs(n) >= 1e4
    ? shortNumber(n)
    : n.toLocaleString(undefined, { maximumFractionDigits: 2 });
const nice = (category: string) => category.replace("-", " & ");

/** A category the learner can switch off and on. */
function Toggle({
  layer,
  category,
  children,
}: {
  layer: MapLayer;
  category: string;
  children: React.ReactNode;
}) {
  const key = categoryKey(layer.id, category);
  const hidden = useTeaching((s) => s.document.categoryFilters.includes(key));
  return (
    <button
      type="button"
      className={"legend-row legend-toggle" + (hidden ? " off" : "")}
      aria-pressed={!hidden}
      title={hidden ? "Show " + category : "Hide " + category}
      onClick={() => useTeaching.getState().toggleCategory(key)}
    >
      {children}
    </button>
  );
}

/** Moves between the periods of a layer that has values for several years. */
function FrameSlider({ layer }: { layer: AreasLayer }) {
  const learnerFrame = useTeaching((s) => s.frame);
  const year = useTeaching(
    (s) =>
      s.document.mapView?.year ??
      s.document.tour.steps[s.document.tour.current]?.year ??
      "",
  );
  const [playing, setPlaying] = useState(false);
  const requestedPlayback = useTeaching(
    (s) => s.document.intelligence?.playback,
  );
  useEffect(() => {
    if (requestedPlayback?.layerId === layer.id)
      setPlaying(requestedPlayback.playing);
  }, [
    requestedPlayback?.version,
    requestedPlayback?.layerId,
    requestedPlayback?.playing,
    layer.id,
  ]);
  const [speed, setSpeed] = useState(layer.options?.playSpeedMs ?? 1600);
  useEffect(() => {
    setSpeed(layer.options?.playSpeedMs ?? 1600);
  }, [layer.options?.playSpeedMs]);
  const labels = [mainFrameLabel(layer), ...layer.frames.map((f) => f.label)];
  // Periods in time order when they are years; the main values usually come last.
  const ordered = [...new Set(labels)].sort((a, b) =>
    /^\d{4}/.test(a) && /^\d{4}/.test(b) ? a.localeCompare(b) : 0,
  );
  const current = activeFrame(layer, learnerFrame, year) ?? labels[0];
  const index = Math.max(0, ordered.indexOf(current));
  const choose = (label: string) =>
    useTeaching
      .getState()
      .setFrame(label === mainFrameLabel(layer) ? "" : label);
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      const next = ordered[(ordered.indexOf(current) + 1) % ordered.length];
      choose(next);
      if (ordered.indexOf(next) === ordered.length - 1) setPlaying(false);
    }, speed);
    return () => clearInterval(timer);
  });
  return (
    <div className="legend-frames">
      <button
        type="button"
        aria-label={playing ? "Pause" : "Play through the years"}
        onClick={() => {
          if (!playing && index === ordered.length - 1) choose(ordered[0]);
          setPlaying(!playing);
        }}
      >
        {playing ? <Pause size={12} /> : <Play size={12} />}
      </button>
      <input
        type="range"
        min={0}
        max={ordered.length - 1}
        value={index}
        aria-label={"Period for " + layer.title}
        aria-valuetext={ordered[index]}
        onChange={(e) => {
          setPlaying(false);
          choose(ordered[Number(e.target.value)]);
        }}
      />
      <strong>{ordered[index]}</strong>
      <select
        aria-label={"Year playback speed for " + layer.title}
        value={speed}
        onChange={(e) => setSpeed(Number(e.target.value))}
      >
        <option value={800}>Fast</option>
        <option value={1600}>Normal</option>
        <option value={3200}>Slow</option>
        {![800, 1600, 3200].includes(speed) && (
          <option value={speed}>Custom</option>
        )}
      </select>
    </div>
  );
}

function AreaKey({ layer }: { layer: AreasLayer }) {
  const hatched = layer.hatched.length > 0;
  const hatchNote = hatched && (
    <span className="legend-row">
      <i className="swatch hatch" /> Hatched:{" "}
      {layer.hatched.length <= 3
        ? layer.hatched
            .map((h) => layer.areas.find((a) => a.id === h)?.label ?? h)
            .join(", ")
        : "see the map"}
    </span>
  );
  if (layer.style === "highlight" || layer.style === "outline")
    return (
      <span className="legend-categories">
        <span className="legend-row">
          <i
            className={"swatch" + (layer.style === "outline" ? " outline" : "")}
            style={{
              background:
                layer.style === "outline" ? "none" : areaAccent(layer),
              borderColor: areaAccent(layer),
            }}
          />
          {layer.style === "outline"
            ? "Borders of the areas named"
            : "Highlighted areas"}
        </span>
        {hatchNote}
      </span>
    );
  if (layer.style === "categories")
    return (
      <span className="legend-categories">
        {[...categoryColorMap(layer)].map(([name, color]) => (
          <Toggle layer={layer} category={name} key={name}>
            <i className="swatch" style={{ background: color }} />
            {name}
          </Toggle>
        ))}
        {hatchNote}
      </span>
    );
  if (layer.style === "dots") {
    const values = areaValues(layer, null);
    const total = [...values.values()].reduce(
      (s: number, v) => s + Math.max(0, v ?? 0),
      0,
    );
    return (
      <span className="legend-categories">
        <span className="legend-row">
          <i className="dot" style={{ background: areaAccent(layer) }} />1 dot ≈{" "}
          {fmt(layer.options?.dotsPer ?? dotValue(total))} {layer.unit}
        </span>
        <em>
          Dots are spread at random inside each area, not exact locations.
        </em>
      </span>
    );
  }
  if (layer.style === "bivariate" && layer.second)
    return (
      <span className="legend-categories">
        <span className="legend-bivariate">
          <span className="bivariate-grid" aria-hidden>
            {[2, 1, 0].map((row) =>
              [0, 1, 2].map((col) => (
                <i
                  key={row + "-" + col}
                  style={{ background: BIVARIATE[row][col] }}
                />
              )),
            )}
          </span>
          <span>
            <small>→ more {layer.unit || layer.title}</small>
            <small>↑ more {layer.second.unit || layer.second.title}</small>
          </span>
        </span>
        <em>
          Colour shows both figures: {layer.title} and {layer.second.title}.
          Grey: a figure is missing.
        </em>
        {hatchNote}
      </span>
    );
  const ramp = areaRamp(layer);
  const diverging = layer.style === "diverging";
  if (layer.style === "heat" && layer.breaks.length) {
    const breaks = [...layer.breaks].sort((a, b) => a - b);
    const classes = breaks.length + 1;
    return (
      <span className="legend-categories">
        {Array.from({ length: classes }, (_, i) => (
          <span className="legend-row" key={i}>
            <i
              className="swatch"
              style={{
                background: classColor(
                  i ? breaks[i - 1] : -Infinity,
                  breaks,
                  ramp,
                ),
              }}
            />
            {i === 0
              ? "Under " + fmt(breaks[0])
              : i === classes - 1
                ? fmt(breaks[i - 1]) + " and over"
                : fmt(breaks[i - 1]) + " to " + fmt(breaks[i])}
            {layer.unit && i === 0 ? " " + layer.unit : ""}
          </span>
        ))}
        {hatchNote}
      </span>
    );
  }
  const range = layerRange(layer),
    maxAbs = layerMaxAbs(layer);
  if (!range) return null;
  return (
    <span className="legend-categories">
      <span className="legend-scale">
        <small>{diverging ? "−" + fmt(maxAbs) : fmt(range.min)}</small>
        <i
          style={{ background: `linear-gradient(90deg, ${ramp.join(",")})` }}
        />
        <small>{diverging ? "+" + fmt(maxAbs) : fmt(range.max)}</small>
        {layer.unit && <em>{layer.unit}</em>}
      </span>
      <em>
        {diverging
          ? "Left of the middle: below zero. Right: above zero."
          : "Brighter = higher."}{" "}
        Grey or hatched: no figure.
      </em>
      {hatchNote}
    </span>
  );
}

function Key({ layer }: { layer: MapLayer }) {
  switch (layer.kind) {
    case "features":
      return (
        <span className="legend-categories">
          <span>
            {layer.featureIds.length} features · {layer.style}
            {layer.unit ? " · " + layer.unit : ""}
          </span>
          {layer.clusterRadius && (
            <em>Nearby markers group together; click a group to zoom in.</em>
          )}
          {layer.valueField && (
            <em>
              Values use {layer.valueField}; inspect a feature for its source
              and classification.
            </em>
          )}
        </span>
      );
    case "areas":
      return <AreaKey layer={layer} />;
    case "places": {
      const used = [...new Set(layer.places.map((p) => p.category))];
      const valued = layer.places.some((p) => p.value !== null);
      if (layer.display === "heat")
        return (
          <span className="legend-categories">
            <span className="legend-scale">
              <small>Few</small>
              <i
                style={{
                  background: `linear-gradient(90deg, ${paletteRamp(layer.options?.heat?.palette, false).join(",")})`,
                }}
              />
              <small>Many</small>
            </span>
            <em>
              Glow shows where {layer.title.toLowerCase()} cluster
              {valued ? ", weighted by " + (layer.unit || "value") : ""}.
            </em>
          </span>
        );
      return (
        <span className="legend-categories">
          {layer.second &&
            (() => {
              const values = layer.second.values.flatMap((v) =>
                v.value === null ? [] : [v.value],
              );
              const ramp = paletteRamp("blues", false);
              return (
                <>
                  {!!values.length && (
                    <span className="legend-scale">
                      <small>{fmt(Math.min(...values))}</small>
                      <i
                        style={{
                          background: `linear-gradient(90deg, ${ramp.join(",")})`,
                        }}
                      />
                      <small>{fmt(Math.max(...values))}</small>
                    </span>
                  )}
                  <em>
                    Colour shows {layer.second.title}
                    {layer.second.unit ? " (" + layer.second.unit + ")" : ""}.
                    Grey: no figure. Marker shape shows type.
                  </em>
                </>
              );
            })()}
          {used.map((c) => {
            const Icon = CATEGORY_ICONS[c];
            const color = layer.second
              ? "#b6c7be"
              : namedColor(layer.color, placeColors[c]);
            return (
              <Toggle layer={layer} category={c} key={c}>
                {layer.display === "icons" ? (
                  <i className="icon" style={{ background: color }}>
                    <Icon size={10} strokeWidth={2.6} />
                  </i>
                ) : (
                  <i className="dot" style={{ background: color }} />
                )}
                {nice(c)}
              </Toggle>
            );
          })}
          {valued && (
            <em>
              {layer.display === "bubbles" ? "Bigger circle" : "Bigger marker"}{" "}
              = more {layer.unit || "of the value"}
              {layer.ranked ? "; numbers rank them, 1 = largest" : ""}
            </em>
          )}
        </span>
      );
    }
    case "links":
      if (layer.drawn)
        return (
          <span className="legend-categories">
            <span className="legend-row">
              <i
                className={
                  "line" +
                  (layer.dash === "dashed"
                    ? " dashed"
                    : layer.dash === "dotted"
                      ? " dotted"
                      : " solid")
                }
                style={{ borderTopColor: namedColor(layer.color, "#e9b872") }}
              />{" "}
              {layer.links.some((l) => l.directed) ? "Arrow" : "Line"} drawn to
              explain, not a mapped route
            </span>
          </span>
        );
      return (
        <span className="legend-categories">
          {layer.links.some((l) => l.physical) && (
            <span className="legend-row">
              <i className="line solid" /> Route (drawn through its stops)
            </span>
          )}
          {layer.links.some((l) => !l.physical) && (
            <span className="legend-row">
              <i className="line dashed" /> Relationship, not a route
            </span>
          )}
          {layer.links.some((l) => l.directed) && (
            <span className="legend-row">
              ➤ Arrow shows the direction of flow
            </span>
          )}
          {layer.links.some((l) => l.value !== null) && (
            <em>Thicker line = more {layer.unit || "flow"}</em>
          )}
        </span>
      );
    case "zones":
      return (
        <span className="legend-row">
          <i
            className={"swatch zone" + (layer.style === "rings" ? " ring" : "")}
            style={{ borderColor: namedColor(layer.color, "#5fd1c4") }}
          />{" "}
          {layer.drawn
            ? (layer.polygons?.length
                ? "Area drawn to explain"
                : "Distance drawn to explain") + ", not a surveyed boundary"
            : layer.style === "rings"
              ? "Distance from the centre"
              : "Area within the stated distance"}
        </span>
      );
    case "notes":
      return (
        <span className="legend-row">
          {layer.notes.length} explanation card
          {layer.notes.length === 1 ? "" : "s"}
        </span>
      );
    case "grid":
      return <PopulationGridKey layer={layer} />;
    case "shapes": {
      // Found features: a row for each kind and status, drawn as the map draws them.
      const looks = new Map<
        string,
        { look: NonNullable<(typeof layer.shapes)[number]["look"]>; line: boolean }
      >();
      for (const s of layer.shapes)
        if (s.look) {
          const line = s.geometry.type.includes("Line");
          const key = [s.look.kind, s.look.status, line].join("|");
          if (!looks.has(key)) looks.set(key, { look: s.look, line });
        }
      if (looks.size)
        return (
          <span className="legend-categories">
            {[...looks.entries()].map(([key, { look, line }]) => {
              const f = featureStyle(look);
              const status = STATUS_WORDS[look.status];
              return (
                <span className="legend-row" key={key}>
                  {line ? (
                    <i
                      className={
                        "line" +
                        (f.dash === "dotted"
                          ? " dotted"
                          : f.dash === "solid"
                            ? ""
                            : " dashed") +
                        (look.ticks ? " ticks" : "")
                      }
                      style={{
                        borderTopColor: f.color,
                        color: f.color,
                        opacity: f.lineOpacity,
                      }}
                    />
                  ) : (
                    <i
                      className={"swatch" + (f.hatched ? " hatch" : "")}
                      style={{
                        backgroundColor: f.color + "55",
                        border:
                          (f.dash === "solid" ? "1px solid " : "1px dashed ") +
                          f.color,
                      }}
                    />
                  )}{" "}
                  {look.kind}
                  {status ? " (" + status + ")" : ""}
                </span>
              );
            })}
            <em>As mapped in OpenStreetMap, which may be incomplete.</em>
          </span>
        );
      const lines = layer.shapes.some((s) => s.geometry.type.includes("Line"));
      const areas = layer.shapes.some((s) => !s.geometry.type.includes("Line"));
      const color = (line: boolean) =>
        namedColor(layer.color, line ? "#8ecae6" : "#9ad1a0");
      return (
        <span className="legend-categories">
          {lines && (
            <span className="legend-row">
              <i
                className={"line" + (layer.dash === "dashed" ? " dashed" : "")}
                style={{ borderTopColor: color(true) }}
              />{" "}
              Source-mapped route
            </span>
          )}
          {areas && (
            <span className="legend-row">
              <i
                className="swatch"
                style={{
                  background: color(false) + "66",
                  border: "1px solid " + color(false),
                }}
              />{" "}
              Source-mapped outline
            </span>
          )}
        </span>
      );
    }
  }
}

/** "On this map": every lesson layer with its key and an on/off switch. */
export default function LayerLegend() {
  const doc = useTeaching((s) => s.document);
  // Open on wide screens; on a phone it would cover most of the map.
  const [open, setOpen] = useState(
    () => typeof window === "undefined" || window.innerWidth > 760,
  );
  const step = doc.tour.steps[doc.tour.current];
  useEffect(() => {
    const narrow = window.matchMedia("(max-width: 760px)");
    const resize = () => {
      if (narrow.matches) setOpen(false);
    };
    narrow.addEventListener("change", resize);
    return () => narrow.removeEventListener("change", resize);
  }, []);
  useEffect(() => {
    if (
      step?.goal ||
      step?.compare?.layout === "split" ||
      step?.compare?.layout === "small-maps"
    )
      setOpen(false);
  }, [step?.id, step?.goal, step?.compare?.layout]);
  const shown = new Set(visibleLayers(doc).map((l) => l.id));
  return (
    <section
      className={"layer-legend" + (open ? "" : " closed")}
      aria-label="On this map"
    >
      <button
        className="layer-legend-head"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <Layers size={14} /> On this map
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {open && (
        <ul>
          {doc.layers.map((layer) => {
            const visible = !doc.hidden.includes(layer.id);
            const inStep =
              shown.has(layer.id) ||
              (doc.hidden.includes(layer.id) &&
                (!step || step.layers.includes(layer.id)));
            return (
              <li key={layer.id} className={inStep ? "" : "later"}>
                <label>
                  <input
                    type="checkbox"
                    checked={visible}
                    onChange={() =>
                      useTeaching.getState().apply([
                        {
                          type: "toggle_layer",
                          id: layer.id,
                          visible: !visible,
                        },
                      ])
                    }
                  />
                  <strong>{layer.title}</strong>
                </label>
                {!inStep && <small>Not in this step</small>}
                {visible &&
                  inStep &&
                  layer.kind === "areas" &&
                  layer.frames.length > 0 && <FrameSlider layer={layer} />}
                {visible && inStep && <Key layer={layer} />}
                {visible && inStep && layer.options?.howToRead && (
                  <em className="legend-instruction">
                    {layer.options.howToRead}
                  </em>
                )}
                {visible && inStep && layer.options?.extrusion && (
                  <em className="legend-instruction">
                    Height represents{" "}
                    {layer.kind === "areas" ? layer.unit || "value" : "value"},
                    not terrain elevation.
                  </em>
                )}
                {visible &&
                  inStep &&
                  (layer.asOf || layer.sources.length > 0) && (
                    <small className="legend-source">
                      {layer.asOf && (
                        <>
                          {layer.asOf}
                          {layer.sources.length > 0 && " · "}
                        </>
                      )}
                      {layer.sources.slice(0, 2).map((s, i) => (
                        <a
                          key={s.url}
                          href={s.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {i ? ", " : ""}
                          {s.title}
                        </a>
                      ))}
                    </small>
                  )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
