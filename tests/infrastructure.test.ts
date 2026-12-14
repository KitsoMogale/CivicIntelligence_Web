import assert from "node:assert/strict";
import test from "node:test";
import snapshot from "../data/rustenburg-water-example.json";
import { exampleLessonDocument } from "../lib/example-lessons";
import {
  reduceTeaching,
  assetRecordSchema,
  validateTeachingDocument,
} from "../lib/teaching";

test("Rustenburg example retains the actual historical reservoir records and pipe geometry", () => {
  const doc = exampleLessonDocument("rustenburg-water");
  const reservoirs = doc.layers.find((layer) => layer.kind === "places");
  const pipes = doc.layers.find((layer) => layer.kind === "shapes");
  assert.ok(reservoirs?.kind === "places" && pipes?.kind === "shapes");
  assert.equal(reservoirs.places.length, 14);
  assert.equal(
    reservoirs.places.filter((place) => place.asset?.kind === "Reservoir")
      .length,
    13,
  );
  assert.equal(
    reservoirs.places.filter(
      (place) => place.asset?.kind === "Water treatment works",
    ).length,
    1,
  );
  assert.equal(pipes.shapes.length, 92);
  assert.deepEqual(
    pipes.shapes[0].geometry,
    snapshot.layers.find((layer) => layer.kind === "shapes")?.shapes?.[0]
      .geometry,
  );
  assert.ok(
    [...reservoirs.places, ...pipes.shapes].every(
      (feature) => feature.asset?.source.date === "2011",
    ),
  );
  assert.ok(
    pipes.shapes.every((pipe) =>
      pipe.asset?.missing.includes("Last maintenance date not recorded"),
    ),
  );
  assert.ok(
    doc.components[0].sources.some((source) => source.date === "2026-01-09"),
  );
});

test("selecting and restyling an imported pipe preserves its source record and lesson", () => {
  const doc = exampleLessonDocument("rustenburg-water");
  const layer = doc.layers.find((item) => item.kind === "shapes")!;
  assert.equal(layer.kind, "shapes");
  if (layer.kind !== "shapes") return;
  const selected = reduceTeaching(doc, [
    { type: "select", source: layer.id, element: layer.shapes[0].id },
  ]);
  const changed = reduceTeaching(selected, [
    {
      type: "set_layer",
      layer: { ...layer, color: "teal", options: { opacity: 0.5 } },
    },
  ]);
  assert.deepEqual(changed.selection, selected.selection);
  assert.deepEqual(changed.tour, doc.tour);
  assert.deepEqual(
    changed.layers.find((item) => item.id === layer.id)?.kind === "shapes" &&
      changed.layers.find((item) => item.id === layer.id),
    { ...layer, color: "teal", options: { opacity: 0.5 } },
  );
  assert.doesNotThrow(() => validateTeachingDocument(changed));
});

test("asset source records cannot introduce executable source URLs", () => {
  assert.equal(
    assetRecordSchema.safeParse({
      kind: "Pipe",
      source: { title: "Unsafe", url: "javascript:alert(1)", date: null },
      retrievedAt: "2026-11-21",
      fields: [],
      missing: [],
    }).success,
    false,
  );
});

test("researched scheme facts attach to a selected pipe without overwriting the original record", () => {
  const doc = exampleLessonDocument("rustenburg-water");
  const layer = doc.layers.find((item) => item.kind === "shapes")!;
  if (layer.kind !== "shapes") throw new Error("Missing pipe layer");
  const pipe = layer.shapes[0];
  const fact = {
    label: "Example scheme evidence",
    value: "This is a clearly synthetic test fact.",
    scope: "scheme" as const,
    source: {
      title: "Test fixture",
      url: "https://example.org/fixture",
      date: "2026-11-21",
    },
  };
  const changed = reduceTeaching(doc, [
    {
      type: "set_asset_evidence",
      layer: layer.id,
      element: pipe.id,
      facts: [fact],
    },
  ]);
  const edited = changed.layers.find((item) => item.id === layer.id)!;
  assert.ok(edited.kind === "shapes");
  assert.deepEqual(edited.shapes[0].asset, pipe.asset);
  assert.deepEqual(edited.shapes[0].geometry, pipe.geometry);
  assert.deepEqual(edited.shapes[0].evidence, [fact]);
  assert.deepEqual(changed.tour, doc.tour);
  assert.ok(edited.sources.some((source) => source.url === fact.source.url));
});
