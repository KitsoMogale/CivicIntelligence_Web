import assert from "node:assert/strict";
import test from "node:test";
import {
  areasLayerSchema,
  emptyTeachingDocument,
  reduceTeaching,
  tourStepSchema,
  validateTeachingDocument,
  visibleLayers,
} from "../lib/teaching";
import { sharedBorder } from "../lib/map-annotations";
import { formatMapNumber } from "../lib/map-tool-options";
import { contrastRatio, readableMapColor } from "../lib/map-contrast";
import { styleLessonFeatures } from "../lib/lesson-layer-style";
import type { Geometry } from "geojson";
import { chartMapReference } from "../lib/chart-map-links";
import { newTeachingComponent } from "../lib/teaching";

const layer = (id: string) =>
  areasLayerSchema.parse({
    id,
    kind: "areas",
    title: "Published population",
    unit: "people",
    style: "heat",
    areas: [
      { id: "KE", label: "Kenya", detail: "", value: 54e6, category: "A" },
      { id: "UG", label: "Uganda", detail: "", value: 49e6, category: "B" },
      { id: "TZ", label: "Tanzania", detail: "", value: 67e6, category: "A" },
    ],
    sources: [
      {
        title: "Example source",
        url: "https://www.worldbank.org/",
        date: "2024",
      },
    ],
    asOf: "2024",
  });
const step = (ids: string[]) =>
  tourStepSchema.parse({
    id: "compare",
    chapter: "",
    title: "Compare",
    text: "Compare the published values.",
    layers: ids,
    focus: [],
    fit: ["KE", "UG", "TZ"],
    panel: null,
    points: [],
    callouts: [],
    spotlight: [],
    basemap: "plain",
    scale: "auto",
  });

test("AI filters operate the same persisted layer state without rebuilding a tour", () => {
  const before = reduceTeaching(emptyTeachingDocument, [
    { type: "set_layer", layer: layer("population") },
    { type: "set_tour", steps: [step(["population"])] },
  ]);
  const filtered = reduceTeaching(before, [
    {
      type: "set_category_visibility",
      layer: "population",
      category: "A",
      visible: false,
    },
  ]);
  assert.deepEqual(filtered.categoryFilters, ["population:A"]);
  assert.deepEqual(filtered.tour, before.tour);
  assert.deepEqual(filtered.layers, before.layers);
  const shown = reduceTeaching(filtered, [
    {
      type: "set_category_visibility",
      layer: "population",
      category: "A",
      visible: true,
    },
  ]);
  assert.deepEqual(shown.categoryFilters, []);
  assert.throws(() =>
    reduceTeaching(before, [
      {
        type: "set_category_visibility",
        layer: "population",
        category: "invented",
        visible: false,
      },
    ]),
  );
});

test("four-map comparisons and staged layers stay valid after removing an optional comparison", () => {
  const s = {
    ...step(["a", "b", "c", "d"]),
    compare: {
      left: "a",
      right: "b",
      leftYear: "",
      rightYear: "",
      layout: "small-maps",
      extra: [
        { layer: "c", year: "" },
        { layer: "d", year: "" },
      ],
    },
    reveal: true,
    revealOrder: ["a", "c"],
  };
  const doc = reduceTeaching(emptyTeachingDocument, [
    ...["a", "b", "c", "d"].map((id) => ({
      type: "set_layer",
      layer: layer(id),
    })),
    { type: "set_tour", steps: [s] },
  ]);
  const removed = reduceTeaching(doc, [{ type: "remove_layer", id: "c" }]);
  assert.deepEqual(removed.tour.steps[0].compare?.extra, [
    { layer: "d", year: "" },
  ]);
  assert.deepEqual(removed.tour.steps[0].revealOrder, ["a"]);
  assert.throws(() =>
    validateTeachingDocument({
      ...doc,
      tour: {
        current: 0,
        steps: [
          {
            ...s,
            compare: { ...s.compare, extra: [{ layer: "missing", year: "" }] },
          },
        ],
      },
    }),
  );
});

test("off-until-enabled, always-visible and zoom-limited layers retain separate meanings", () => {
  const hidden = { ...layer("hidden"), options: { visibility: "hidden" } };
  const always = { ...layer("always"), options: { visibility: "always" } };
  const doc = reduceTeaching(emptyTeachingDocument, [
    { type: "set_layer", layer: hidden },
    { type: "set_layer", layer: always },
    { type: "set_tour", steps: [step([])] },
  ]);
  assert.deepEqual(doc.hidden, ["hidden"]);
  assert.deepEqual(
    visibleLayers(doc).map((l) => l.id),
    ["always"],
  );
  const feature = {
    type: "Feature" as const,
    geometry: { type: "Point" as const, coordinates: [36, 0] },
    properties: { layer: "always", opacity: 1 },
  };
  const styledLayer = {
    ...layer("always"),
    options: { minZoom: 8, opacity: 0.25 },
  };
  assert.equal(
    styleLessonFeatures("lesson-places", [feature], [styledLayer], 7).length,
    0,
  );
  assert.equal(
    styleLessonFeatures("lesson-places", [feature], [styledLayer], 9)[0]
      .properties?.opacity,
    0.25,
  );
});

test("a shared border contains overlapping segments and never bridges separate areas", () => {
  const box = (w: number, e: number): Geometry => ({
    type: "Polygon",
    coordinates: [
      [
        [w, 0],
        [e, 0],
        [e, 1],
        [w, 1],
        [w, 0],
      ],
    ],
  });
  assert.deepEqual(sharedBorder(box(0, 1), box(1, 2)), [
    [
      [1, 0],
      [1, 1],
    ],
  ]);
  assert.deepEqual(sharedBorder(box(0, 1), box(1.2, 2)), []);
  const partial: Geometry = {
    type: "Polygon",
    coordinates: [
      [
        [1, 0.25],
        [2, 0.25],
        [2, 0.75],
        [1, 0.75],
        [1, 0.25],
      ],
    ],
  };
  assert.deepEqual(sharedBorder(box(0, 1), partial), [
    [
      [1, 0.25],
      [1, 0.75],
    ],
  ]);
});

test("percentages, approximate values and known colours remain readable", () => {
  assert.equal(
    formatMapNumber(35, "%", {
      format: {
        style: "percent",
        compact: false,
        approximate: true,
        decimals: 1,
      },
    }),
    "≈ 35%",
  );
  assert.equal(formatMapNumber(null, "USD"), "No data");
  assert.equal(
    formatMapNumber(2024, "", {
      format: {
        style: "year",
        compact: false,
        approximate: false,
        decimals: 0,
      },
    }),
    "2024",
  );
  assert.ok(contrastRatio(readableMapColor("#123456"), "#071013") >= 3);
});

test("chart map links survive split series and support Sankey nodes", () => {
  const chart = newTeachingComponent("chart");
  chart.series = [
    {
      name: "Population",
      unit: "people",
      points: [{ label: "Kenya", value: 10, mapRef: "KE" }],
    },
    {
      name: "Share",
      unit: "%",
      points: [{ label: "Uganda", value: 20, mapRef: "UG" }],
    },
  ];
  assert.equal(
    chartMapReference(chart, {
      seriesName: "Share",
      seriesIndex: 0,
      name: "Uganda",
      dataIndex: 0,
    }),
    "UG",
  );
  assert.equal(
    chartMapReference(chart, { seriesName: "Population", name: "Kenya" }),
    "KE",
  );
  chart.chartType = "sankey";
  chart.nodes = [{ id: "port", label: "Port", detail: "", mapRef: "KE" }];
  assert.equal(chartMapReference(chart, { name: "Port" }), "KE");
  assert.equal(chartMapReference(chart, { name: "Unknown" }), null);
});

test("unknown comparison years cannot relabel existing values", () => {
  const l = layer("a"),
    s = step(["a"]);
  const doc = reduceTeaching(emptyTeachingDocument, [
    { type: "set_layer", layer: l },
  ]);
  assert.throws(
    () =>
      reduceTeaching(doc, [
        {
          type: "set_tour",
          steps: [
            {
              ...s,
              compare: {
                left: "a",
                right: "a",
                leftYear: "2050",
                rightYear: "",
              },
            },
          ],
        },
      ]),
    /year is unavailable/,
  );
  assert.doesNotThrow(() =>
    reduceTeaching(doc, [
      {
        type: "set_tour",
        steps: [
          {
            ...s,
            compare: { left: "a", right: "a", leftYear: "2024", rightYear: "" },
          },
        ],
      },
    ]),
  );
});
