import type { Feature } from "geojson";
import type { MapLayer } from "./teaching";
import { layerAtZoom } from "./map-tool-options";

/** The same checked style options are applied to every source, including annotations' labels. */
export function styleLessonFeatures(
  source: string,
  features: Feature[],
  layers: MapLayer[],
  zoom: number,
): Feature[] {
  const byId = new Map(layers.map((l) => [l.id, l]));
  return features
    .flatMap((feature): Feature[] => {
      const layer = byId.get(feature.properties?.layer),
        options = layer?.options;
      if (!options) return [feature];
      if (!layerAtZoom(options, zoom)) return [];
      const p = { ...feature.properties };
      if (source.includes("labels")) {
        if (zoom < (options.labels?.minZoom ?? 0)) return [];
        p.halo = options.labels?.halo === false ? 0 : 1.8;
        p.bold = options.labels?.weight === "bold";
      }
      if (options.opacity != null) {
        // A layer's chosen opacity covers its lines as well as its fills.
        p.opacity = options.opacity;
        if (p.lineOpacity != null) p.lineOpacity = options.opacity;
      }
      if (options.width != null) {
        p.lineWidth = options.width;
        p.strokeWidth = options.width;
      }
      if (options.widthByValue && layer) {
        const items =
          layer.kind === "links"
            ? layer.links
            : layer.kind === "shapes"
              ? layer.shapes
              : [];
        const max = Math.max(
          0,
          ...items.map((item) => Math.abs(item.value ?? 0)),
        );
        const val = items.find((item) => item.id === p.id)?.value;
        if (max && val != null)
          p.lineWidth = 1 + (Math.abs(val) / max) * (options.width ?? 8);
      }
      if (options.fill === "hatched") p.hatched = true;
      if (options.emphasis === "outline") {
        p.lineWidth = Math.max(3.5, p.lineWidth ?? 0);
        p.strokeWidth = Math.max(3, p.strokeWidth ?? 0);
      }
      p.glow = options.emphasis === "glow" || options.emphasis === "pulse";
      p.pulse = options.emphasis === "pulse";
      p.front = options.emphasis === "front" ? 1 : 0;
      return [{ ...feature, properties: p }];
    })
    .sort((a, b) => (a.properties?.front ?? 0) - (b.properties?.front ?? 0));
}
