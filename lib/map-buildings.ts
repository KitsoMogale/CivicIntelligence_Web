import type { Map as LibreMap } from "maplibre-gl";

/** Use reported vector-tile heights; never manufacture buildings or heights. */
export function showBuildings(map: LibreMap, enabled: boolean) {
  const id = "lesson-building-heights";
  if (!enabled) {
    if (map.getLayer(id)) map.removeLayer(id);
    return "off";
  }
  if (map.getLayer(id)) return "available";
  const style = map.getStyle();
  const building = style?.layers.find(
    (l) =>
      "source-layer" in l &&
      /building/i.test(l["source-layer"] ?? "") &&
      "source" in l,
  );
  if (
    !building ||
    !("source" in building) ||
    typeof building.source !== "string" ||
    !("source-layer" in building)
  )
    return "unavailable";
  const before = style?.layers.find((l) => l.type === "symbol")?.id;
  map.addLayer(
    {
      id,
      type: "fill-extrusion",
      source: building.source,
      "source-layer": building["source-layer"],
      minzoom: 13,
      filter: [
        ">",
        ["coalesce", ["get", "render_height"], ["get", "height"], 0],
        0,
      ],
      paint: {
        "fill-extrusion-height": [
          "coalesce",
          ["get", "render_height"],
          ["get", "height"],
          0,
        ],
        "fill-extrusion-base": [
          "coalesce",
          ["get", "render_min_height"],
          ["get", "min_height"],
          0,
        ],
        "fill-extrusion-color": "#a9bbb1",
        "fill-extrusion-opacity": 0.8,
      },
    },
    before,
  );
  return "available";
}
