import { z } from "zod";

/** Optional refinements; older saved lessons keep their original defaults. */
export const layerOptionsSchema = z
  .object({
    opacity: z.number().min(0).max(1).nullish(),
    size: z.enum(["small", "medium", "large", "value"]).nullish(),
    width: z.number().min(0.5).max(12).nullish(),
    widthByValue: z.boolean().nullish(),
    arrows: z.enum(["auto", "none", "end", "both"]).nullish(),
    fill: z.enum(["solid", "hatched"]).nullish(),
    emphasis: z.enum(["none", "glow", "pulse", "outline", "front"]).nullish(),
    minZoom: z.number().min(0).max(18).nullish(),
    maxZoom: z.number().min(0).max(22).nullish(),
    visibility: z.enum(["default", "always", "tour", "hidden"]).nullish(),
    howToRead: z.string().max(240).nullish(),
    format: z
      .object({
        style: z.enum(["number", "currency", "percent", "rank", "year"]),
        currency: z
          .string()
          .regex(/^[A-Z]{3}$/)
          .nullish(),
        compact: z.boolean(),
        approximate: z.boolean(),
        decimals: z.number().int().min(0).max(4),
      })
      .strict()
      .nullish(),
    labels: z
      .object({
        size: z.enum(["small", "medium", "large"]).nullish(),
        placement: z
          .enum(["auto", "above", "below", "left", "right"])
          .nullish(),
        weight: z.enum(["normal", "bold"]),
        halo: z.boolean(),
        leader: z.boolean(),
        minZoom: z.number().min(0).max(18),
        bilingual: z.boolean(),
        alongLine: z.boolean(),
      })
      .strict()
      .nullish(),
    heat: z
      .object({
        radius: z.number().min(8).max(100),
        intensity: z.number().min(0.1).max(5),
        palette: z.enum(["heat", "blues", "greens", "purples"]),
      })
      .strict()
      .nullish(),
    dotsPer: z.number().positive().nullish(),
    playSpeedMs: z.number().int().min(400).max(10000).nullish(),
    /** A visual height scale in metres, not a claim about actual elevation. */
    extrusion: z
      .object({ maxHeight: z.number().min(100).max(100000) })
      .strict()
      .nullish(),
  })
  .strict()
  .nullish();
export type LayerOptions = z.infer<typeof layerOptionsSchema>;

export function formatMapNumber(
  n: number | null,
  unit = "",
  options?: LayerOptions,
) {
  if (n === null || !Number.isFinite(n)) return "No data";
  const f = options?.format;
  let result: string;
  if (f?.style === "year") result = String(Math.round(n));
  else if (f?.style === "rank") result = "#" + Math.round(n);
  else {
    const currency = f?.style === "currency" ? f.currency || "USD" : undefined;
    result = new Intl.NumberFormat(undefined, {
      notation: f?.compact === false ? "standard" : "compact",
      maximumFractionDigits: f?.decimals ?? 2,
      ...(currency ? { style: "currency", currency } : {}),
    }).format(n);
    if (f?.style === "percent") result += "%";
    else if (unit && !currency) result += " " + unit;
  }
  return (f?.approximate ? "≈ " : "") + result;
}

export function markerScale(options?: LayerOptions) {
  return options?.size === "small" ? 0.75 : options?.size === "large" ? 1.4 : 1;
}
export function labelName(
  item: {
    label: string;
    localName?: string | null;
    englishName?: string | null;
  },
  options?: LayerOptions,
) {
  if (!options?.labels?.bilingual) return item.label;
  return [
    ...new Set(
      [item.localName, item.englishName || item.label].filter(Boolean),
    ),
  ].join(" / ");
}
export function layerAtZoom(options: LayerOptions, zoom: number) {
  return zoom >= (options?.minZoom ?? 0) && zoom <= (options?.maxZoom ?? 22);
}
