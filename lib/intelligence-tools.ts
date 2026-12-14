import { z } from "zod";
import {
  annotationSchema,
  datasetSchema,
  featureFilterSchema,
  geometrySchema,
  intelligenceSchema,
  mapSceneSchema,
  networkSchema,
  objectId,
  registeredFeatureSchema,
  sceneCameraSchema,
  tourSchema,
  teachingColor,
} from "./tour-schema.ts";

const ids = z.array(objectId).max(500);
const bbox = z.tuple([
  z.number().min(-180).max(180),
  z.number().min(-85).max(85),
  z.number().min(-180).max(180),
  z.number().min(-85).max(85),
]);
const operations: Record<string, z.ZodObject> = {};
function op(names: string[], args: z.ZodRawShape) {
  for (const name of names)
    operations[name] = z
      .object({ operation: z.literal(name), args: z.object(args).strict() })
      .strict();
}
op(
  [
    "map.focusPlace",
    "map.selectPlace",
    "map.highlightBoundary",
    "map.drillDown",
    "map.drillUp",
  ],
  { featureId: objectId },
);
op(["map.flyTo"], { camera: sceneCameraSchema });
op(["map.fitBounds"], { bounds: bbox });
op(["map.zoomTo"], { zoom: z.number().min(1).max(18) });
op(["map.panTo"], {
  center: z.tuple([z.number().min(-180).max(180), z.number().min(-85).max(85)]),
});
op(["map.rotateTo"], { bearing: z.number().min(-180).max(180) });
op(["map.setPitch"], { pitch: z.number().min(0).max(60) });
op(["map.setStyle"], { basemap: sceneCameraSchema.shape.basemap });
op(["map.setDetailLevel"], {
  level: z.enum(["overview", "regional", "local"]),
});
op(["map.saveView", "map.restoreView"], { bookmarkId: objectId });
op(["map.getViewport", "map.getVisibleFeatures", "map.inspectState"], {});
op(["map.addFeature", "map.updateFeature"], {
  feature: registeredFeatureSchema,
});
op(["map.addFeatures"], {
  features: z.array(registeredFeatureSchema).min(1).max(250),
});
op(["map.removeFeature"], { featureId: objectId });
const layer = z
  .object({
    id: objectId,
    title: z.string().min(1).max(180),
    featureIds: ids,
    style: z.enum([
      "auto",
      "line",
      "fill",
      "outline",
      "heat",
      "bubbles",
      "contour",
    ]),
    color: teachingColor,
    unit: z.string().max(80),
    valueField: z.string().max(80).nullable(),
  })
  .strict();
op(["map.addLayer", "map.updateLayer"], { layer });
op(["map.removeLayer"], { layerId: objectId });
op(["map.groupLayers"], {
  id: objectId,
  title: z.string().max(180),
  layerIds: z.array(objectId).max(24),
});
op(["map.reorderLayers"], { layerIds: z.array(objectId).max(24) });
op(["map.setLayerVisibility"], { layerId: objectId, visible: z.boolean() });
op(["map.setLayerOpacity"], {
  layerId: objectId,
  opacity: z.number().min(0).max(1),
});
op(["map.setLayerStyle"], {
  layerId: objectId,
  color: teachingColor,
  width: z.number().min(0.5).max(12),
  opacity: z.number().min(0).max(1),
});
op(["map.filterLayer"], { filter: featureFilterSchema });
op(["map.highlightFeatures", "map.isolateFeatures"], { featureIds: ids });
op(["map.clusterMarkers"], {
  layerId: objectId,
  radius: z.number().min(10).max(100),
});
op(["map.createHeatmap", "map.createBubbleMap", "map.createFlowMap"], {
  layer,
});
op(["map.registerDataset", "compare.showScenario"], { dataset: datasetSchema });
op(["map.joinData", "map.createChoropleth", "map.createDotDensity"], {
  layerId: objectId,
  datasetId: objectId,
});
op(["map.addLabels", "map.addLegend", "map.bindPopup"], {
  layerId: objectId,
  text: z.string().max(240),
});
op(["map.setFeatureInteraction"], {
  event: z.enum(["featureClick", "filterChange", "mapClick"]),
  behavior: z.enum([
    "inspectFeature",
    "highlight",
    "filter",
    "openDetails",
    "runActions",
  ]),
  targetIds: ids,
});
op(["network.create"], { network: networkSchema });
op(["network.addNode"], {
  networkId: objectId,
  node: networkSchema.shape.nodes.element,
});
op(["network.addEdge"], {
  networkId: objectId,
  edge: networkSchema.shape.edges.element,
});
op(["network.removeNode", "network.removeEdge", "network.inspectConnection"], {
  networkId: objectId,
  elementId: objectId,
});
op(
  [
    "network.findPath",
    "network.shortestPath",
    "network.highlightPath",
    "network.comparePaths",
  ],
  {
    networkId: objectId,
    from: objectId,
    to: objectId,
    metric: z.enum(["hops", "kilometres", "seconds", "cost"]),
  },
);
op(
  [
    "network.traceUpstream",
    "network.traceDownstream",
    "network.findConnected",
    "network.findDisconnected",
    "network.expandNode",
    "network.collapseNode",
  ],
  { networkId: objectId, nodeId: objectId },
);
op(["network.filterConnections"], {
  networkId: objectId,
  connectionType: z.string().max(80),
});
op(
  [
    "network.drawRoute",
    "network.drawSchematicLink",
    "network.showDirection",
    "network.animateFlow",
    "network.scaleByVolume",
  ],
  { networkId: objectId, layerId: objectId },
);
op(
  [
    "geo.within",
    "geo.contains",
    "geo.intersects",
    "geo.overlaps",
    "geo.measureDistance",
    "geo.union",
    "geo.difference",
    "geo.clip",
  ],
  { featureIds: ids, otherIds: ids },
);
op(["geo.measureArea"], { featureIds: ids });
op(["geo.nearest", "geo.withinDistance"], {
  featureIds: ids,
  otherIds: ids,
  distanceKm: z.number().positive().max(20000),
});
op(["geo.createBuffer", "geo.calculateCoverage", "geo.findGaps"], {
  featureIds: ids,
  otherIds: ids,
  distanceKm: z.number().positive().max(2000),
  resultId: objectId,
});
op(["geo.spatialJoin", "geo.aggregateByRegion"], {
  featureIds: ids,
  regionIds: ids,
  field: z.string().max(80),
  statistic: z.enum(["count", "sum", "mean"]),
  resultId: objectId,
});
op(["geo.cluster", "geo.calculateDensity"], {
  featureIds: ids,
  distanceKm: z.number().positive().max(1000),
  resultId: objectId,
});
op(["geo.createGrid"], {
  bounds: bbox,
  cellKm: z.number().min(0.1).max(1000),
  shape: z.enum(["square", "hex"]),
  resultId: objectId,
});
op(["geo.calculateRoute"], {
  networkId: objectId,
  from: objectId,
  to: objectId,
  metric: z.enum(["kilometres", "seconds", "cost"]),
  profile: z.enum(["driving-car", "cycling-regular", "foot-walking"]).nullish(),
});
op(["geo.calculateIsochrone"], {
  networkId: objectId,
  from: objectId,
  seconds: z.number().positive().max(14400),
  profile: z.enum(["driving-car", "cycling-regular", "foot-walking"]).nullish(),
});
op(["geo.compareRegions"], { datasetId: objectId, featureIds: ids });
op(["geo.elevationProfile"], { pathId: objectId, sampleIds: ids });

op(["time.setDate"], { date: z.string().min(1).max(40) });
op(["time.setRange", "compare.compareTimePeriods"], {
  from: z.string().max(40),
  to: z.string().max(40),
  layerId: objectId,
});
op(["time.createSlider", "time.play", "time.pause"], { layerId: objectId });
op(["time.setSpeed"], {
  layerId: objectId,
  milliseconds: z.number().min(400).max(10000),
});
op(["time.createSnapshot", "compare.setBaseline"], { bookmarkId: objectId });
op(["compare.createSplitView", "compare.createSwipeView"], {
  left: objectId,
  right: objectId,
  leftYear: z.string().max(40),
  rightYear: z.string().max(40),
});
op(["compare.syncCameras", "compare.syncSelections"], { enabled: z.boolean() });
op(
  [
    "compare.calculateChange",
    "compare.createDifferenceMap",
    "compare.highlightChanges",
  ],
  {
    beforeId: objectId,
    afterId: objectId,
    resultId: objectId,
    mode: z.enum(["absolute", "percent"]),
  },
);
op(["compare.normalizeValues"], {
  datasetId: objectId,
  resultId: objectId,
  multiplier: z.number().positive().max(1000000),
});
op(["compare.rankRegions", "compare.compareEntities"], {
  datasetId: objectId,
  featureIds: ids,
});
op(["compare.animateTransition"], { camera: sceneCameraSchema });
op(["map.teach.annotate"], { annotations: z.array(annotationSchema).max(10) });
op(["map.teach.spotlight", "map.teach.focus", "map.teach.highlight"], {
  targets: z.array(objectId).max(40),
});
op(["map.teach.reveal"], { layerIds: z.array(objectId).max(24) });
op(["map.teach.clearTemporary"], {});
op(["map.teach.presentSteps"], { tour: tourSchema });
op(["map.teach.pauseAtCheckpoint"], { prompt: z.string().max(300) });
op(["map.teach.saveScene", "map.teach.restoreScene"], { bookmarkId: objectId });
op(["map.teach.applyScene"], { scene: mapSceneSchema });
export const intelligenceOperations = operations;
export const intelligenceRequestSchema = z.union(
  Object.values(operations) as [z.ZodObject, z.ZodObject, ...z.ZodObject[]],
);
export const intelligenceGroups: Record<string, string[]> = {
  map_navigate: Object.keys(operations).filter((k) =>
    /^map\.(focusPlace|flyTo|fitBounds|zoomTo|panTo|rotateTo|setPitch|setStyle|selectPlace|highlightBoundary|drillDown|drillUp|setDetailLevel|saveView|restoreView|getViewport|getVisibleFeatures)$/.test(
      k,
    ),
  ),
  map_compose: Object.keys(operations).filter(
    (k) =>
      k.startsWith("map.") &&
      !k.startsWith("map.teach.") &&
      !/^map\.(inspectState|focusPlace|flyTo|fitBounds|zoomTo|panTo|rotateTo|setPitch|setStyle|selectPlace|highlightBoundary|drillDown|drillUp|setDetailLevel|saveView|restoreView|getViewport|getVisibleFeatures)$/.test(
        k,
      ),
  ),
  network_operate: Object.keys(operations).filter((k) =>
    k.startsWith("network."),
  ),
  geo_analyze: Object.keys(operations).filter((k) => k.startsWith("geo.")),
  map_compare: Object.keys(operations).filter(
    (k) => k.startsWith("time.") || k.startsWith("compare."),
  ),
  map_teach: Object.keys(operations).filter((k) => k.startsWith("map.teach.")),
  map_inspect_state: ["map.inspectState"],
};
export function intelligenceContract() {
  return {
    version: 1,
    state: z.toJSONSchema(intelligenceSchema),
    groups: Object.fromEntries(
      Object.entries(intelligenceGroups).map(([name, keys]) => [
        name,
        z.toJSONSchema(
          z
            .object({
              request: z.union(
                keys.map((k) => operations[k]) as [
                  z.ZodObject,
                  z.ZodObject,
                  ...z.ZodObject[],
                ],
              ),
            })
            .strict(),
        ),
      ]),
    ),
  };
}
