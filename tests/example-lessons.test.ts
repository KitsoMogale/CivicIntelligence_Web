import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import {
  exampleLessons,
  exampleLessonCommands,
  exampleLessonDocument,
} from "../lib/example-lessons";
import { countryProfile } from "../lib/country-profiles";
import { reduceTeaching, type MapLayer } from "../lib/teaching";
import { useTeaching } from "../lib/teaching-store";
import { currentSection } from "../lib/tour-runtime";

test("every Kenya scene enters, plays and revisits without stale legacy reveal references", () => {
  useTeaching.setState({
    document: exampleLessonDocument("kenya-economy-story"),
    branches: [],
    past: [],
    future: [],
  });
  const state = useTeaching.getState();
  for (let index = 0; index < 15; index++) {
    state.apply([{ type: "go_to_step", index }]);
    const actions = currentSection(
      useTeaching.getState().document,
    )!.teachingActions.filter((a) => a.trigger !== "onClick");
    for (const action of actions) {
      state.nextAction();
      assert.equal(useTeaching.getState().actionError, null, action.id);
    }
    state.apply([{ type: "go_to_step", index }]);
    assert.equal(useTeaching.getState().actionCursor, 0);
  }
});

test("all ten examples form complete sourced lessons through the AI command contract", () => {
  assert.equal(exampleLessons.length, 10);
  assert.equal(new Set(exampleLessons.map((e) => e.id)).size, 10);
  for (const example of exampleLessons) {
    const doc = exampleLessonDocument(example.id);
    assert.equal(
      doc.tour.steps.length,
      example.id === "kenya-economy-story" ? 15 : 4,
      example.id,
    );
    assert.equal(doc.tour.current, 0);
    assert.ok(doc.tour.steps.at(-1)?.recap);
    assert.equal(doc.tour.steps.at(-1)?.points.length, 3);
    assert.ok(doc.layers.every((layer) => layer.sources.length > 0));
    assert.ok(doc.components.every((panel) => panel.sources.length > 0));
    for (let index = 0; index < doc.tour.steps.length; index++) {
      assert.doesNotThrow(
        () => reduceTeaching(doc, [{ type: "go_to_step", index }]),
        example.id,
      );
    }
  }
});

test("the economy example teaches the saved script with progressive visuals and sourced narration", () => {
  const doc = exampleLessonDocument("kenya-economy-story");
  assert.ok(
    doc.tour.steps.every((s) => s.goal && s.sources?.length && s.detail),
  );
  assert.ok(
    doc.tour.steps
      .slice(0, -1)
      .every((s) => s.points.length === 0 && s.layers.length <= 3),
  );
  assert.equal(doc.tour.steps[0].panel, null);
  assert.equal(doc.tour.steps[1].panel, "economy-products");
  assert.equal(doc.tour.steps[3].basemap, "satellite");
  assert.equal(doc.tour.steps[12].panel, "economy-share-ranking");
  assert.match(doc.tour.steps[12].detail, /27.4%.*2024/);
  assert.match(doc.tour.steps[2].text, /Toror.*598 million kilograms/);
  assert.match(doc.tour.steps[4].text, /Bamburi.*cement/);
  assert.match(doc.tour.steps[5].text, /Safaricom.*M-PESA/);
  assert.match(doc.tour.steps[7].text, /KenGen.*geothermal/);
});

test("the economy story covers production, businesses, work and skills without using population as a proxy", () => {
  const doc = exampleLessonDocument("kenya-economy-story");
  assert.equal(doc.tour.steps.length, 15);
  assert.ok(doc.tour.steps.every((s) => s.layers.length > 0));
  assert.ok(
    doc.layers.every(
      (l) => l.kind !== "grid" && !/population|census/i.test(l.title),
    ),
  );
  assert.equal(doc.tour.steps[9].year, "2024");
  assert.match(
    doc.tour.steps[9].text,
    /21.6 million.*2025.*20.8 million.*2024/,
  );
  assert.match(doc.tour.steps[9].text, /leaves out small-scale agriculture/);
  assert.match(doc.tour.steps[10].detail, /subset.*not an additional/);
  assert.match(
    doc.tour.steps[11].text,
    /Limuru.*electrical installation.*welding.*ICT/,
  );
  assert.ok(
    doc.tour.steps[13].marks.some(
      (m) => m.kind === "measure" && m.to !== "mombasa",
    ),
  );
  assert.deepEqual(doc.tour.steps[13].task?.answers, ["mombasa"]);
  const total = doc.layers.find((l) => l.id === "economy-employment");
  const informal = doc.layers.find((l) => l.id === "economy-informal-work");
  assert.ok(total?.kind === "areas" && informal?.kind === "areas");
  if (total?.kind !== "areas" || informal?.kind !== "areas") return;
  assert.deepEqual(
    total.areas.map((a) => [a.id, a.value]),
    [["KE", 21.6]],
  );
  assert.deepEqual(
    informal.areas.map((a) => [a.id, a.value]),
    [["KE", 18.1]],
  );
  assert.equal(total.frames[0].values[0].value, 20.8);
  assert.equal(informal.frames[0].values[0].value, 17.4);
  assert.equal(total.asOf, "2025");
  assert.equal(total.unit, "million workers");
  const imports = doc.layers.find((l) => l.id === "freight-links");
  const exports = doc.layers.find((l) => l.id === "economy-exports");
  assert.ok(imports?.kind === "links" && exports?.kind === "links");
  if (imports?.kind !== "links" || exports?.kind !== "links") return;
  for (let i = 0; i < imports.links.length; i++) {
    assert.equal(exports.links[i].from, imports.links[i].to);
    assert.equal(exports.links[i].to, imports.links[i].from);
    assert.equal(exports.links[i].physical, false);
    assert.equal(exports.links[i].value, null);
  }
  const shares = doc.layers.find((l) => l.id === "economy-county-shares");
  assert.ok(
    shares?.kind === "areas" &&
      shares.asOf === "2020–2024 average" &&
      shares.areas[0].value === 27.5,
  );
  assert.ok(!doc.tour.steps[12].compare);
  assert.throws(
    () =>
      reduceTeaching(doc, [
        {
          type: "extend_tour",
          after: null,
          steps: Array.from({ length: 60 }, (_, i) => ({
            ...doc.tour.steps[0],
            id: "extra-" + i,
          })),
        },
      ]),
    /too long/,
  );
});

test("example choropleths and province outlines use IDs with shipped real geometry", async () => {
  const ids = new Set<string>();
  for (const code of ["KE", "ZA"]) {
    const boundary = countryProfile(code).boundary as {
      file: string | null;
      files?: string[];
    };
    for (const file of boundary.files ??
      (boundary.file ? [boundary.file] : [])) {
      const data = JSON.parse(await fs.readFile("public" + file, "utf8"));
      for (const feature of data.features) ids.add(feature.properties.entityId);
    }
  }
  for (const example of exampleLessons) {
    for (const layer of exampleLessonDocument(example.id).layers) {
      if (layer.kind !== "areas") continue;
      for (const area of layer.areas) {
        if (/^[A-Z]{2}$/.test(area.id)) continue;
        assert.ok(ids.has(area.id), "Missing real outline: " + area.id);
      }
    }
  }
});

test("opening an example is one reversible lesson change", () => {
  const previous = exampleLessonDocument("kenya-population");
  useTeaching.setState({
    document: previous,
    past: [],
    future: [],
    revision: 0,
  });
  useTeaching.getState().apply(exampleLessonCommands("sa-electricity"));
  assert.equal(useTeaching.getState().past.length, 1);
  assert.equal(useTeaching.getState().document.layers[0].id, "power-stations");
  useTeaching.getState().undo();
  assert.deepEqual(useTeaching.getState().document, previous);
});

test("comparison years carry distinct observations and teaching geometry stays explicit", () => {
  const history = exampleLessonDocument("east-africa-time");
  const layer = history.layers[0];
  assert.equal(layer.kind, "areas");
  if (layer.kind !== "areas") return;
  assert.deepEqual(
    layer.frames.map((f) => f.label),
    ["2000", "2010", "2020"],
  );
  assert.equal(layer.asOf, "2024");
  assert.notEqual(layer.frames[0].values[0].value, layer.areas[0].value);
  assert.equal(history.tour.steps[2].compare?.extra?.length, 2);
  const freight = exampleLessonDocument("kenya-freight").layers.find(
    (l: MapLayer) => l.kind === "links",
  );
  assert.ok(
    freight?.kind === "links" &&
      freight.links.every((link) => !link.physical && link.value === null),
  );
  const distance = exampleLessonDocument("kenya-distance").layers.find(
    (l) => l.id === "study-envelope",
  );
  assert.ok(
    distance?.kind === "zones" &&
      distance.polygons?.every((p) => /not an official/.test(p.detail)),
  );
});
