import type {
  Map as GLMap,
  GeoJSONSource,
  LayerSpecification,
} from "maplibre-gl";
import type { Feature, Geometry, FeatureCollection } from "geojson";
import type { TeachingDocument, MapLayer } from "./teaching";
import { namedColor } from "./map-geometry";
import { featurePassesFilters } from "./tour-runtime";

export const REGISTRY_LAYERS = [
  "lesson-objects-fill",
  "lesson-objects-line",
  "lesson-objects-point",
  "lesson-objects-heat",
];
function parts(geometry: Geometry): Geometry[] {
  return geometry.type === "GeometryCollection"
    ? geometry.geometries.flatMap(parts)
    : [geometry];
}
export function filterLessonFeatures(
  doc: TeachingDocument,
  features: Feature[],
) {
  const state = doc.intelligence;
  if (!state) return features;
  return features.filter((f) => {
    const p = f.properties ?? {};
    if (!p.layer) return true;
    if (state.isolated.length && !state.isolated.includes(p.id)) return false;
    const layer = doc.layers.find((l) => l.id === p.layer);
    const items =
      layer?.kind === "areas"
        ? layer.areas
        : layer?.kind === "places"
          ? layer.places
          : layer?.kind === "shapes"
            ? layer.shapes
            : [];
    const item = items.find((i) => i.id === p.id);
    return featurePassesFilters({ ...item, ...p }, p.layer, state);
  });
}
/** Generic geometry shares the registry; scenes contain only IDs. */
export function drawRegistryLayers(
  map: GLMap,
  doc: TeachingDocument,
  shown: MapLayer[],
  font: string[],
  emphasis: Set<string> = new Set(),
) {
  const features: Feature[] = [],
    clustered = new Set<string>();
  for (const layer of shown) {
    if (layer.kind !== "features") continue;
    const records = layer.featureIds
      .map((id) => doc.intelligence?.registry.features.find((f) => f.id === id))
      .filter((f) => !!f);
    const numeric = records
      .map((f) => f.attributes.find((a) => a.name === layer.valueField)?.value)
      .filter((v) => typeof v === "number") as number[];
    const min = Math.min(...numeric),
      max = Math.max(...numeric),
      maxAbs = Math.max(1, ...numeric.map(Math.abs));
    const collection: Feature[] = [];
    for (const record of records) {
      const attributes = Object.fromEntries(
        record.attributes.map((a) => [a.name, a.value]),
      );
      if (
        !featurePassesFilters(
          { ...attributes, id: record.id, label: record.label },
          layer.id,
          doc.intelligence,
        )
      )
        continue;
      if (
        doc.intelligence?.isolated.length &&
        !doc.intelligence.isolated.includes(record.id)
      )
        continue;
      const value = layer.valueField ? attributes[layer.valueField] : null;
      const normalized =
        typeof value === "number" ? (value - min) / (max - min || 1) : 0;
      const selected =
        doc.selection.element === record.id || emphasis.has(record.id);
      for (const geometry of parts(record.geometry as Geometry))
        collection.push({
          type: "Feature",
          id: record.id,
          geometry,
          properties: {
            ...attributes,
            id: record.id,
            layer: layer.id,
            label: record.label,
            tip:
              record.label +
              (typeof value === "number"
                ? " · " + value.toLocaleString() + " " + layer.unit
                : "") +
              " · " +
              (attributes.measure_classification ?? record.classification),
            color: selected
              ? "#fff3c4"
              : layer.valueField && typeof value !== "number"
                ? "#687577"
                : layer.valueField && layer.style === "fill"
                  ? `hsl(${185 - normalized * 45}, 65%, ${25 + normalized * 40}%)`
                  : namedColor(layer.color, "#5fd1c4"),
            opacity: layer.options?.opacity ?? 0.65,
            width: layer.options?.width ?? 2.5,
            radius:
              layer.style === "bubbles" && typeof value === "number"
                ? 4 + 25 * Math.sqrt(Math.max(0, value) / maxAbs)
                : selected
                  ? 8
                  : 5,
            heat: layer.style === "heat",
            weight:
              typeof value === "number"
                ? Math.max(0, value) / maxAbs
                : layer.valueField
                  ? 0
                  : 1,
            fill: layer.style !== "outline",
            labelled: !!layer.options?.labels,
            classification: record.classification,
          },
        });
    }
    if (layer.clusterRadius) {
      const sourceId = "lesson-cluster-" + layer.id;
      clustered.add(sourceId);
      if (!map.getSource(sourceId)) {
        map.addSource(sourceId, {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
          cluster: true,
          clusterRadius: layer.clusterRadius,
          clusterMaxZoom: 14,
        });
        map.addLayer({
          id: sourceId,
          type: "circle",
          source: sourceId,
          paint: {
            "circle-color": "#5fd1c4",
            "circle-radius": ["case", ["has", "point_count"], 16, 6],
            "circle-stroke-width": 1,
            "circle-stroke-color": "#ffffff",
          },
        });
        map.addLayer({
          id: sourceId + "-count",
          type: "symbol",
          source: sourceId,
          filter: ["has", "point_count"],
          layout: {
            "text-field": ["get", "point_count_abbreviated"],
            "text-font": font,
            "text-size": 12,
          },
          paint: { "text-color": "#10201f" },
        });
      }
      (map.getSource(sourceId) as GeoJSONSource).setData({
        type: "FeatureCollection",
        features: collection,
      });
    } else features.push(...collection);
  }
  for (const id of Object.keys(map.getStyle()?.sources ?? {}).filter(
    (id) => id.startsWith("lesson-cluster-") && !clustered.has(id),
  )) {
    if (map.getLayer(id + "-count")) map.removeLayer(id + "-count");
    if (map.getLayer(id)) map.removeLayer(id);
    map.removeSource(id);
  }
  const source = "lesson-objects";
  if (!map.getSource(source)) {
    map.addSource(source, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    const layers: LayerSpecification[] = [
      {
        id: REGISTRY_LAYERS[0],
        type: "fill",
        source,
        filter: [
          "all",
          ["==", ["geometry-type"], "Polygon"],
          ["==", ["get", "fill"], true],
        ],
        paint: {
          "fill-color": ["get", "color"],
          "fill-opacity": ["get", "opacity"],
        },
      },
      {
        id: REGISTRY_LAYERS[1],
        type: "line",
        source,
        filter: ["!=", ["geometry-type"], "Point"],
        paint: {
          "line-color": ["get", "color"],
          "line-width": ["get", "width"],
          "line-opacity": ["get", "opacity"],
        },
      },
      {
        id: REGISTRY_LAYERS[2],
        type: "circle",
        source,
        filter: [
          "all",
          ["==", ["geometry-type"], "Point"],
          ["!=", ["get", "heat"], true],
        ],
        paint: {
          "circle-color": ["get", "color"],
          "circle-radius": ["get", "radius"],
          "circle-opacity": ["get", "opacity"],
          "circle-stroke-width": 1,
          "circle-stroke-color": "#ffffff",
        },
      },
      {
        id: REGISTRY_LAYERS[3],
        type: "heatmap",
        source,
        filter: ["==", ["get", "heat"], true],
        paint: {
          "heatmap-weight": ["get", "weight"],
          "heatmap-radius": 30,
          "heatmap-opacity": 0.75,
        },
      },
      {
        id: source + "-labels",
        type: "symbol",
        source,
        filter: ["==", ["get", "labelled"], true],
        layout: {
          "text-field": ["get", "label"],
          "text-font": font,
          "text-size": 12,
          "text-offset": [0, 1.3],
        },
        paint: {
          "text-color": "#ffffff",
          "text-halo-color": "#10201f",
          "text-halo-width": 1.5,
        },
      },
    ];
    layers.forEach((l) => map.addLayer(l));
  }
  (map.getSource(source) as GeoJSONSource).setData({
    type: "FeatureCollection",
    features,
  } as FeatureCollection);
}
