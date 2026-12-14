/**
 * Base maps for lessons. With a MapTiler key the lesson map is a detailed
 * vector map (place names, roads, rivers, borders), a terrain map or labelled
 * satellite imagery. Without one, OpenStreetMap tiles stand in.
 */
import type { SourceSpecification, StyleSpecification } from "maplibre-gl";
import { MAPTILER_KEY, SATELLITE_CREDIT } from "./basemaps";
import { STREET_ATTRIBUTION, STREET_TILES } from "./streets";

export type LessonBase = "detailed" | "terrain" | "satellite" | "plain" | "simple";
export const lessonBaseLabels: Record<LessonBase, string> = {
  detailed: "Detailed map",
  terrain: "Terrain",
  satellite: "Satellite",
  plain: "Plain (for data)",
  simple: "Simple map",
};
const MAPTILER_STYLE: Record<Exclude<LessonBase, "simple">, string> = {
  detailed: "streets-v2-dark",
  terrain: "outdoor-v2-dark",
  satellite: "hybrid",
  // A quiet background with few labels, so coloured data reads clearly.
  plain: "dataviz-dark",
};
/**
 * Elevation for 3D views: MapTiler terrain with a key, otherwise the public
 * Terrarium tiles (AWS Open Data, from Mapzen).
 */
export function terrainSource(keyless = !MAPTILER_KEY): SourceSpecification {
  return keyless
    ? {
        type: "raster-dem",
        tiles: [
          "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png",
        ],
        encoding: "terrarium",
        tileSize: 256,
        maxzoom: 14,
        attribution:
          '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noreferrer">Terrain: Mapzen, AWS</a>',
      }
    : {
        type: "raster-dem",
        url:
          "https://api.maptiler.com/tiles/terrain-rgb-v2/tiles.json?key=" +
          encodeURIComponent(MAPTILER_KEY),
        tileSize: 256,
      };
}
/** Public MapLibre fonts for the key-free maps. */
const OPEN_GLYPHS =
  "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf";

export type LessonStyle = {
  style: string | StyleSpecification;
  /** Fonts the style's glyph server provides, for lesson labels. */
  font: string[];
  attribution: { publisher: string; url: string };
  /** The style has no land of its own: draw the countries from the app's shapes. */
  ownLand?: boolean;
};

function rasterStyle(
  tiles: string,
  attribution: string,
  maxzoom: number,
  paint: Record<string, number>,
): StyleSpecification {
  return {
    version: 8,
    glyphs: OPEN_GLYPHS,
    sources: {
      base: {
        type: "raster",
        tiles: [tiles],
        tileSize: 256,
        maxzoom,
        attribution,
      },
    },
    layers: [
      {
        id: "background",
        type: "background",
        paint: { "background-color": "#0d1a21" },
      },
      { id: "base", type: "raster", source: "base", paint },
    ],
  };
}

/** The style for a base map; `keyless` forces the OpenStreetMap fallback. */
export function lessonStyle(
  base: LessonBase,
  keyless = !MAPTILER_KEY,
): LessonStyle {
  if (base === "simple" || (base === "plain" && keyless))
    return {
      ownLand: true,
      style: {
        version: 8,
        glyphs: OPEN_GLYPHS,
        sources: {},
        layers: [
          {
            id: "background",
            type: "background",
            paint: { "background-color": "#0d1a21" },
          },
        ],
      },
      font: ["Open Sans Semibold"],
      attribution: {
        publisher: "Natural Earth",
        url: "https://www.naturalearthdata.com/",
      },
    };
  if (!keyless)
    return {
      style:
        "https://api.maptiler.com/maps/" +
        MAPTILER_STYLE[base] +
        "/style.json?key=" +
        encodeURIComponent(MAPTILER_KEY),
      font: ["Noto Sans Regular"],
      attribution: {
        publisher: "MapTiler · OpenStreetMap contributors",
        url: "https://www.maptiler.com/copyright/",
      },
    };
  if (base === "satellite")
    return {
      style: rasterStyle(
        "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg",
        SATELLITE_CREDIT,
        14,
        { "raster-brightness-max": 0.85 },
      ),
      font: ["Open Sans Semibold"],
      attribution: {
        publisher: "EOX · Copernicus Sentinel 2016",
        url: "https://cloudless.eox.at",
      },
    };
  // Darkened OpenStreetMap so lesson colours stand out.
  return {
    style: rasterStyle(STREET_TILES, STREET_ATTRIBUTION, 19, {
      "raster-brightness-max": 0.62,
      "raster-saturation": -0.35,
      "raster-contrast": 0.1,
    }),
    font: ["Open Sans Semibold"],
    attribution: {
      publisher: "OpenStreetMap contributors",
      url: "https://www.openstreetmap.org/copyright",
    },
  };
}
