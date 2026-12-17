import { test } from "node:test";
import assert from "node:assert/strict";
import {
  emptyTeachingDocument,
  reduceTeaching,
  framingIds,
  visibleLayers,
  tourStepSchema,
} from "../lib/teaching";
import {
  lessonCameraBounds,
  lessonCameraKey,
  lessonCameraPadding,
  LABEL_ROOM,
  OVERVIEW_ROOM,
} from "../lib/lesson-camera";
import { useTeaching } from "../lib/teaching-store";

const source = {
  title: "Test locations",
  url: "https://example.org/locations",
  date: null,
};
const cities = {
  id: "cities",
  kind: "places",
  title: "Test cities",
  unit: "",
  places: [
    { id: "nairobi", label: "Nairobi", longitude: 36.82, latitude: -1.29 },
    { id: "mombasa", label: "Mombasa", longitude: 39.67, latitude: -4.04 },
  ].map((p) => ({
    ...p,
    detail: "Test only",
    precision: "approximate",
    category: "city",
    value: null,
    sourceUrl: source.url,
  })),
  sources: [source],
  asOf: null,
};
const step = tourStepSchema.parse({
  id: "study",
  title: "A close study",
  text: "Test scene",
  layers: ["cities"],
  focus: ["nairobi"],
  fit: [],
  panel: null,
  points: [],
  callouts: [],
  spotlight: [],
  marks: [],
  basemap: "detailed",
  scale: "local",
});
const lesson = () =>
  reduceTeaching(emptyTeachingDocument, [
    { type: "set_layer", layer: cities },
    { type: "set_tour", steps: [step] },
  ]);
const view = {
  targets: ["mombasa"],
  scale: "local",
  basemap: "satellite",
  layers: ["cities"],
  zoom: 14,
  bearing: 25,
  pitch: 30,
  year: null,
};

test("map actions reuse the lesson, expose selected layers and reset on tour navigation", () => {
  const initial = lesson();
  const hidden = reduceTeaching(initial, [
    { type: "toggle_layer", id: "cities", visible: false },
  ]);
  const result = reduceTeaching(hidden, [{ type: "set_map_view", view }]);
  assert.deepEqual(framingIds(result), ["mombasa"]);
  assert.equal(visibleLayers(result).length, 1);
  assert.equal(result.layers, initial.layers);
  assert.equal(result.tour, initial.tour);
  assert.deepEqual(result.mapView, view);
  assert.deepEqual(
    framingIds(
      reduceTeaching(initial, [
        { type: "set_map_view", view: { ...view, targets: [], zoom: null } },
      ]),
    ),
    [],
  );
  assert.equal(
    reduceTeaching(result, [{ type: "go_to_step", index: 0 }]).mapView,
    null,
  );
  assert.throws(
    () =>
      reduceTeaching(initial, [
        { type: "set_map_view", view: { ...view, targets: ["made-up"] } },
      ]),
    /target/,
  );
  assert.throws(
    () =>
      reduceTeaching(initial, [
        { type: "set_map_view", view: { ...view, layers: ["missing"] } },
      ]),
    /layer/,
  );
  assert.throws(() =>
    reduceTeaching(initial, [
      { type: "set_map_view", view: { ...view, zoom: 100 } },
    ]),
  );
});

test("focus frames a selected site rather than every point in its layer", () => {
  const doc = lesson();
  assert.deepEqual(framingIds(doc), ["nairobi"]);
  assert.notEqual(
    lessonCameraKey(doc),
    lessonCameraKey({
      ...doc,
      tour: { ...doc.tour, steps: [{ ...step, fit: ["mombasa"] }] },
    }),
  );
});

test("camera fits a local site and small country without a forced wide span", () => {
  const local = lessonCameraBounds([39.67, -4.04, 39.67, -4.04], "local");
  assert.ok(local.bounds[2] - local.bounds[0] < 0.012);
  assert.equal(local.maxZoom, 15.5);
  // A point standing for a city or a body gets its surroundings, not a street view.
  const region = lessonCameraBounds([28.04, -26.2, 28.04, -26.2], "region");
  assert.ok(region.bounds[2] - region.bounds[0] >= 0.25);
  assert.equal(region.maxZoom, 11.5);
  const small = lessonCameraBounds([0, 0, 0.04, 0.03], "country");
  assert.deepEqual(small.bounds, [0, 0, 0.04, 0.03]);
  // A small screen keeps 180 px for the subject, even if the panel covers part of it.
  const padding = lessonCameraPadding(390, 500, 350);
  assert.ok(500 - padding.top - padding.bottom >= 180);
  // On a laptop screen the reading panel's full height is kept clear, with room
  // above it for the bubbles and labels of the places just above it.
  const tall = lessonCameraPadding(1440, 900, 460);
  assert.equal(tall.bottom, 460 + LABEL_ROOM);
  assert.ok(LABEL_ROOM >= 40);
  // A long paragraph makes the panel tall: the subject gets smaller, not hidden.
  const long = lessonCameraPadding(1060, 826, 482);
  assert.equal(long.bottom, 482 + LABEL_ROOM);
  assert.ok(826 - long.top - long.bottom >= 180);
  // A headline figure across the top pushes the subject below it, still above the panel.
  const figure = lessonCameraPadding(1440, 827, 460, true);
  assert.ok(
    figure.top >= 130 && figure.top > lessonCameraPadding(1440, 827, 460).top,
  );
  assert.ok(827 - figure.top - figure.bottom >= 180);
  assert.ok(figure.bottom >= 460 + 28);
  // A close view keeps the subject clear of the overview map: 146 px wide,
  // 12 px from the right edge, with room beside it for labels and cards.
  const close = lessonCameraPadding(1020, 826, 352, false, true);
  assert.equal(close.right, OVERVIEW_ROOM);
  assert.ok(close.right >= 12 + 146 + 30);
  assert.equal(lessonCameraPadding(1020, 826, 352).right, 28);
  // On a narrow map that room takes no more than a quarter of the width.
  assert.equal(lessonCameraPadding(600, 700, 300, false, true).right, 150);
});

test("AI camera operations are viewing actions and do not consume lesson undo history", () => {
  useTeaching.setState({
    document: lesson(),
    past: [],
    future: [],
    revision: 4,
  });
  useTeaching.getState().applyAI([{ type: "set_map_view", view }]);
  assert.equal(useTeaching.getState().past.length, 0);
  assert.equal(useTeaching.getState().revision, 4);
  assert.deepEqual(useTeaching.getState().document.mapView, view);
});
