/**
 * How a lesson layer is coloured and which values it shows. Shared by the map
 * and its legend, so the key always matches what is drawn.
 */
import type { AreasLayer, MapLayer, TeachingDocument } from "./teaching";
import {
  HIGHLIGHT,
  categoryColors,
  namedColor,
  paletteRamp,
  valueRange,
} from "./map-geometry";

/** The period an areas layer shows: the learner's pick, else the tour step's year, if the layer has it. */
export function activeFrame(
  layer: AreasLayer,
  learnerFrame: string | null,
  stepYear: string,
) {
  const labels = layer.frames.map((f) => f.label);
  if (learnerFrame !== null)
    return labels.includes(learnerFrame) ? learnerFrame : null;
  return labels.includes(stepYear) ? stepYear : null;
}
/** Values by area ID for a period; null frame means the layer's main values. */
export function areaValues(layer: AreasLayer, frame: string | null) {
  const values = new Map(layer.areas.map((a) => [a.id, a.value]));
  const chosen = frame ? layer.frames.find((f) => f.label === frame) : null;
  if (chosen) {
    for (const id of values.keys()) values.set(id, null);
    for (const v of chosen.values)
      if (values.has(v.id)) values.set(v.id, v.value);
  }
  return values;
}
/**
 * The value range of a layer across all its periods, so colours mean the same
 * thing when the learner moves between years.
 */
export function layerRange(layer: AreasLayer) {
  return valueRange([
    ...layer.areas.map((a) => a.value),
    ...layer.frames.flatMap((f) => f.values.map((v) => v.value)),
  ]);
}
export function layerMaxAbs(layer: AreasLayer) {
  const range = layerRange(layer);
  return range ? Math.max(Math.abs(range.min), Math.abs(range.max)) : 0;
}
export function areaRamp(layer: AreasLayer) {
  return paletteRamp(
    layer.palette === "auto" ? undefined : layer.palette,
    layer.style === "diverging",
  );
}
/** Category colours: the ones the AI named, the rest from the standard set. */
export function categoryColorMap(layer: AreasLayer) {
  const chosen = new Map(
    layer.colors
      .filter((c) => c.color !== "auto")
      .map((c) => [c.category, namedColor(c.color, "")]),
  );
  const auto = categoryColors(
    layer.areas.map((a) => a.category).filter((c) => !chosen.has(c)),
  );
  const out = new Map<string, string>();
  for (const a of layer.areas)
    if (a.category && !out.has(a.category))
      out.set(a.category, chosen.get(a.category) || auto.get(a.category)!);
  return out;
}
/** The colour for highlight, outline and dot layers. */
export function areaAccent(layer: AreasLayer) {
  return namedColor(
    layer.color,
    layer.style === "dots"
      ? "#f3d27a"
      : layer.style === "outline"
        ? "#ffd479"
        : HIGHLIGHT,
  );
}
export function isHatched(
  layer: AreasLayer,
  area: AreasLayer["areas"][number],
) {
  return (
    layer.hatched.includes(area.id) ||
    (!!area.category && layer.hatched.includes(area.category))
  );
}
/** Line style for a layer: "auto" means solid for real routes and dashed for relationships. */
export function dashStyle(
  dash: "auto" | "solid" | "dashed" | "dotted",
  fallback: "solid" | "dashed" | "dotted",
) {
  return dash === "auto" ? fallback : dash;
}
/** A category the learner switched off in the legend. */
export const categoryKey = (layer: string, category: string) =>
  layer + ":" + category;
export function hiddenCategory(
  hidden: readonly string[],
  layer: MapLayer,
  category: string,
) {
  return hidden.includes(categoryKey(layer.id, category));
}
/** The period label for a layer's main values. */
export function mainFrameLabel(layer: AreasLayer) {
  return layer.asOf || "Latest";
}
/** Year the current step asks for, if any. */
export function stepYear(doc: TeachingDocument) {
  return doc.tour.steps[doc.tour.current]?.year ?? "";
}
