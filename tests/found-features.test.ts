import { test } from "node:test";
import assert from "node:assert/strict";
import {
  emptyTeachingDocument,
  placeCategories,
  reduceTeaching,
  type TeachingCommand,
} from "../lib/teaching";
import { featureStyle, placeColors } from "../lib/map-geometry";

const source = {
  title: "OpenStreetMap contributors (ODbL), via Postpass",
  url: "https://www.openstreetmap.org/copyright",
  date: "2026-12-16",
};
const railway = (
  id: string,
  status: "existing" | "construction" | "planned" | "disused",
  width = 2,
) => ({
  id,
  label: "SGR " + id,
  detail: "Railway. Mapped in OpenStreetMap.",
  value: null,
  ref: "feature-" + id,
  geometry: {
    type: "LineString",
    coordinates: [
      [39.66, -4.04],
      [36.83, -1.32],
    ],
  },
  look: {
    kind: "Railway",
    status,
    color: "grey",
    width,
    dash: "solid",
    ticks: true,
  },
});
const layer = (shapes: unknown[]) => ({
  id: "osm-railway-ke-sgr",
  kind: "shapes",
  title: "Railways in Kenya",
  unit: "",
  shapes,
  sources: [source],
  asOf: "OpenStreetMap, 2026-12-16",
});
const set = (l: unknown) =>
  reduceTeaching(emptyTeachingDocument, [
    { type: "set_layer", layer: l },
  ] as TeachingCommand[]);

test("a found feature carries the look of its kind and status onto the canvas", () => {
  const doc = set(
    layer([railway("phase-1", "existing"), railway("phase-2b", "planned")]),
  );
  const shapes = doc.layers[0].kind === "shapes" ? doc.layers[0].shapes : [];
  assert.deepEqual(
    shapes.map((s) => [s.id, s.look?.status, s.look?.ticks]),
    [
      ["phase-1", "existing", true],
      ["phase-2b", "planned", true],
    ],
  );
  assert.throws(() => set(layer([railway("wide", "existing", 20)])));
  assert.throws(() =>
    set(layer([{ ...railway("odd", "existing"), look: { kind: "Railway" } }])),
  );
});

test("a found place can be planned, under construction or disused", () => {
  const place = (status: string) => ({
    id: "places-" + status,
    kind: "places",
    title: "Dams",
    unit: "",
    places: [
      {
        id: "polihali-dam",
        label: "Polihali Dam (under construction)",
        detail: "Dam, under construction. Mapped in OpenStreetMap.",
        longitude: 28.84,
        latitude: -29.29,
        precision: "exact",
        category: "dam",
        value: null,
        sourceUrl: "https://www.openstreetmap.org/way/1",
        status,
      },
    ],
    sources: [
      source,
      {
        title: "OpenStreetMap · Polihali Dam",
        url: "https://www.openstreetmap.org/way/1",
        date: null,
      },
    ],
    asOf: null,
  });
  const doc = set(place("construction"));
  assert.equal(
    doc.layers[0].kind === "places" && doc.layers[0].places[0].status,
    "construction",
  );
  assert.throws(() => set(place("abandoned-ish")));
});

test("status changes how a feature is drawn: planned dashed, building hatched, disused grey", () => {
  const look = {
    color: "blue",
    width: 2.6,
    dash: "solid" as const,
  };
  const existing = featureStyle({ ...look, status: "existing" });
  const planned = featureStyle({ ...look, status: "planned" });
  const building = featureStyle({ ...look, status: "construction" });
  const disused = featureStyle({ ...look, status: "disused" });
  assert.equal(existing.dash, "solid");
  assert.ok(planned.dash === "dashed" && planned.lineOpacity < existing.lineOpacity);
  assert.ok(building.dash === "construction" && building.hatched);
  assert.ok(disused.dash === "dotted" && disused.color !== existing.color);
  assert.equal(
    featureStyle({ ...look, dash: "dotted", status: "existing" }).dash,
    "dotted",
    "a tunnel stays dotted while it is in use",
  );
});

test("every place category has its own colour", () => {
  const missing = placeCategories.filter((c) => !placeColors[c]);
  assert.deepEqual(missing, []);
});
