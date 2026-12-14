import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import {
  gridCell,
  gridColor,
  NAIROBI_GRID,
  validateGridRequest,
  validatePopulationGrid,
} from "../lib/population-grid";
import { exampleLessonDocument } from "../lib/example-lessons";
import { reduceTeaching } from "../lib/teaching";
import { GET } from "../app/api/population-grid/route";

test("the real Nairobi crop retains native cells, missing values and independently checked point values", async () => {
  const data = validatePopulationGrid(
    JSON.parse(
      await fs.readFile(
        "public/data/population/nairobi-2025-100m.json",
        "utf8",
      ),
    ),
  );
  assert.equal(data.width, 265);
  assert.equal(data.height, 241);
  assert.equal(data.values.length, 63865);
  assert.equal(data.values.filter((n) => n === null).length, 10702);
  assert.ok(
    Math.abs(gridCell(data, 36.82, -1.28)!.value! - 109.6) < 0.01,
    "WorldPop point endpoint independently reports 109.6 people",
  );
  const total = data.values.reduce<number>((sum, n) => sum + (n ?? 0), 0);
  assert.ok(
    Math.abs(total - 5037908.19) < 1,
    "The provider's raster summary agrees with the retained cell sum",
  );
  assert.equal(gridCell(data, 0, 0), null);
});
test("grid rendering distinguishes missing values from zero and clamps colours without changing values", () => {
  const data = validatePopulationGrid({
    ...NAIROBI_GRID,
    bounds: [36, -2, 37, -1],
    width: 2,
    height: 2,
    values: [null, 0, 10, 1000],
    dataset: "WorldPop Global2 R2025A",
    nativeResolution: "test",
    licence: "CC BY 4.0",
    retrievedAt: "2026-11-21",
  });
  assert.equal(gridCell(data, 36.1, -1.1)?.value, null);
  assert.equal(gridCell(data, 36.9, -1.1)?.value, 0);
  assert.deepEqual(gridColor(null, "heat", 100), [0, 0, 0, 0]);
  assert.deepEqual(gridColor(10000, "heat", 100), gridColor(100, "heat", 100));
  assert.equal(gridCell(data, 36.9, -1.9)?.value, 1000);
});
test("grid selection, palette and opacity use the shared commands and preserve the tour", () => {
  const original = exampleLessonDocument("nairobi-heatmap");
  const layer = original.layers.find((l) => l.kind === "grid")!;
  const selected = reduceTeaching(original, [
    { type: "select", source: layer.id, element: "cell-132-120" },
  ]);
  const changed = reduceTeaching(selected, [
    {
      type: "set_layer",
      layer: { ...layer, palette: "purples", options: { opacity: 0.4 } },
    },
  ]);
  assert.deepEqual(changed.tour, original.tour);
  assert.equal(changed.selection.element, "cell-132-120");
  assert.throws(() =>
    reduceTeaching(original, [
      { type: "select", source: layer.id, element: "cell-999-999" },
    ]),
  );
  assert.throws(() =>
    reduceTeaching(original, [
      { type: "set_layer", layer: { ...layer, asOf: "2050" } },
    ]),
  );
  assert.throws(() =>
    reduceTeaching(original, [
      { type: "set_layer", layer: { ...layer, unit: "GDP" } },
    ]),
  );
});
test("grid endpoint serves the pinned real crop and rejects unbounded requests", async () => {
  const response = await GET(
    new Request(
      "http://localhost/api/population-grid?" +
        new URLSearchParams({
          year: "2025",
          resolution: "100m",
          bounds: NAIROBI_GRID.bounds.join(","),
        }),
    ),
  );
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.values.length, 63865);
  const invalid = await GET(
    new Request(
      "http://localhost/api/population-grid?year=2025&resolution=100m&bounds=0,0,100,80",
    ),
  );
  assert.equal(invalid.status, 400);
  assert.throws(() =>
    validateGridRequest({ ...NAIROBI_GRID, bounds: [37, -1, 36, -2] }),
  );
});
