// Replay a real, validated lesson without another paid AI call, then exercise
// map actions through the same chat stream used in production.
// node scripts/map-orchestration-browser-test.mjs lesson-document.json [baseURL]
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright-core";
import {
  mockStreetTiles,
  mockSatelliteTiles,
} from "./browser-map-fixtures.mjs";

if (!process.argv[2])
  throw new Error("Pass a saved lesson document JSON file.");
const lesson = JSON.parse(await fs.readFile(process.argv[2], "utf8"));
const base = process.argv[3] || "http://127.0.0.1:3000";
const placeLayer = lesson.layers.find(
  (l) => l.kind === "places" && l.places.length,
);
assert.ok(placeLayer, "The lesson must contain a sourced place to inspect.");
const site =
  placeLayer.places.find((p) => p.category === "port") ||
  placeLayer.places.at(-1);
const results = [],
  contexts = [],
  errors = [];
let mode = "zoom";
await fs.mkdir("test-results", { recursive: true });
const browser = await chromium.launch({
  executablePath:
    process.env.BROWSER_EXECUTABLE ||
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: true,
  timeout: 120000,
  args: [
    "--enable-webgl",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--renderer-process-limit=2",
  ],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
page.setDefaultTimeout(90000);
const check = (name) => {
  results.push(name);
  console.log("PASS " + name);
};
const map = page.locator(".learn-map-canvas");
const camera = async () => JSON.parse(await map.getAttribute("data-camera"));
try {
  page.on("pageerror", (e) => errors.push(e.message));
  await mockStreetTiles(page);
  await mockSatelliteTiles(page);
  await page.route("https://api.maptiler.com/**", (route) => route.abort());
  await page.route("**/api/health", (route) =>
    route.fulfill({ json: { ai: "configured", model: "gpt-6-luna" } }),
  );
  await page.addInitScript((doc) => {
    localStorage.setItem(
      "civic-learning-v2",
      JSON.stringify({
        version: 2,
        state: { document: doc, active: true, collapsed: [], depth: "deep" },
      }),
    );
  }, lesson);
  await page.route("**/api/chat", async (route) => {
    const request = route.request().postDataJSON();
    contexts.push(request.context.learningMap);
    const command =
      mode === "zoom"
        ? {
            type: "set_map_view",
            view: {
              targets: [site.id],
              scale: "local",
              basemap: "satellite",
              layers: [placeLayer.id],
              zoom: 13.5,
              bearing: 20,
              pitch: 25,
              year: null,
            },
          }
        : mode === "keep"
          ? {
              type: "set_map_view",
              view: {
                targets: [],
                scale: "auto",
                basemap: "plain",
                layers: null,
                zoom: null,
                bearing: 20,
                pitch: 25,
                year: null,
              },
            }
          : { type: "go_to_step", index: 0 };
    const events = [
      { type: "lesson", commands: [command] },
      { type: "delta", text: "Updated the existing map view." },
      {
        type: "done",
        commands: [command],
        actions: [],
        sourceIds: [],
        sources: [],
        citations: [],
        revision: request.revision,
        engine: "gpt-6-luna",
      },
    ];
    await route.fulfill({
      contentType: "application/x-ndjson",
      body: events.map((e) => JSON.stringify(e)).join("\n") + "\n",
    });
  });
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.locator(".tour-bar").waitFor();
  await page.waitForFunction(
    () => !!document.querySelector(".learn-map-canvas")?.dataset.camera,
  );
  await fs.writeFile(
    "test-results/map-orchestration-initial.txt",
    await page.locator(".learn-view").ariaSnapshot(),
  );
  const initial = await camera();
  check("real lesson loads with the actual camera reported");
  if (
    lesson.components.some(
      (c) =>
        c.kind === "chart" && new Set(c.series.map((s) => s.unit)).size > 1,
    )
  ) {
    await page.waitForFunction(
      () => document.querySelectorAll(".teaching-chart-group").length >= 2,
    );
    check("incompatible GDP and percentage series render as separate charts");
  }

  // Go through the real tour to a local study and verify zoom, rather than just text.
  const closeIndex = lesson.tour.steps.findIndex(
    (s) => s.scale === "local" && s.fit.length,
  );
  if (closeIndex >= 0) {
    for (let i = lesson.tour.current; i < closeIndex; i++) {
      await page
        .locator(".tour-bar")
        .getByRole("button", { name: "Next", exact: true })
        .click();
    }
    await page.waitForFunction((z) => {
      const c = document.querySelector(".learn-map-canvas")?.dataset.camera;
      return c && JSON.parse(c).zoom > z + 2;
    }, initial.zoom);
    check("the real tour zooms from its overview into a local study");
  }
  await page.screenshot({ path: "test-results/kenya-gdp-local.png" });
  const ask = async (text) => {
    if (!(await page.getByLabel("Ask the AI teacher").isVisible()))
      await page.getByRole("button", { name: "Ask AI", exact: true }).click();
    await page.getByLabel("Ask the AI teacher").fill(text);
    await page
      .getByRole("button", { name: "Send message", exact: true })
      .click();
  };
  await ask("Zoom into this site on satellite");
  await page.waitForFunction(() => {
    const c = document.querySelector(".learn-map-canvas")?.dataset.camera;
    return c && Math.abs(JSON.parse(c).zoom - 13.5) < 0.05;
  });
  assert.equal(
    await page.locator(".learn-map").getAttribute("data-base"),
    "satellite",
  );
  const zoomed = await camera();
  assert.ok(
    Math.abs(zoomed.center[0] - site.longitude) < 0.1 &&
      Math.abs(zoomed.center[1] - site.latitude) < 0.1,
  );
  assert.equal(
    await page.locator(".tour-bar h3").innerText(),
    lesson.tour.steps[closeIndex >= 0 ? closeIndex : lesson.tour.current].title,
  );
  assert.ok(contexts[0]?.center && typeof contexts[0]?.zoom === "number");
  check(
    "chat map actions change the real camera and basemap without replacing the tour",
  );

  mode = "keep";
  await ask("Switch to the plain map and keep this view");
  await page.locator('.learn-map[data-base="plain"]').waitFor();
  await page.waitForFunction(
    () => document.querySelector(".learn-map-canvas")?.dataset.base === "plain",
  );
  const kept = await camera();
  assert.ok(Math.abs(kept.zoom - zoomed.zoom) < 0.05);
  assert.ok(Math.abs(kept.center[0] - zoomed.center[0]) < 0.01);
  assert.ok(Math.abs(contexts[1].zoom - zoomed.zoom) < 0.05);
  check(
    "a basemap-only request preserves position and sends live view context",
  );

  mode = "return";
  await ask("Return to the first step");
  await page.waitForFunction((z) => {
    const c = document.querySelector(".learn-map-canvas")?.dataset.camera;
    return c && JSON.parse(c).zoom < z - 2;
  }, zoomed.zoom);
  await page
    .locator(".tour-bar")
    .getByRole("heading", { name: lesson.tour.steps[0].title, exact: true })
    .waitFor();
  check("AI navigation restores the original tour scene");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "test-results/kenya-gdp-mobile.png" });
  assert.deepEqual(errors, []);
  await fs.writeFile(
    "test-results/map-orchestration.json",
    JSON.stringify({ results, errors, initial, zoomed, kept }, null, 2),
  );
} catch (error) {
  await fs.writeFile(
    "test-results/map-orchestration-failure.txt",
    await page
      .locator(".learn-view")
      .ariaSnapshot()
      .catch(() => "No view"),
  );
  await page
    .screenshot({ path: "test-results/map-orchestration-failure.png" })
    .catch(() => {});
  throw error;
} finally {
  await browser.close();
}
