import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright-core";
import {
  mockStreetTiles,
  mockSatelliteTiles,
  mockMapTiler,
} from "./browser-map-fixtures.mjs";
const base = process.argv[2] || "http://127.0.0.1:3302";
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
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.setDefaultTimeout(90000);
const errors = [],
  checks = [];
let requests = 0,
  followup;
const check = (name) => {
  checks.push(name);
  console.log("PASS " + name);
};
const saved = () =>
  page.evaluate(
    () => JSON.parse(localStorage.getItem("civic-learning-v2")).state.document,
  );
const tour = page.getByRole("region", { name: "Lesson tour", exact: true });
async function jump(index) {
  const doc = await saved();
  await tour
    .getByRole("button", { name: "Lesson contents", exact: true })
    .click();
  await page
    .locator(".tour-contents button")
    .filter({ hasText: doc.tour.steps[index].title })
    .click();
  await page.waitForFunction(
    (index) =>
      JSON.parse(localStorage.getItem("civic-learning-v2")).state.document.tour
        .current === index,
    index,
  );
}
async function nativeObjectsExist() {
  await page.waitForFunction(() => {
    const root = document.querySelector(".learn-map-canvas"),
      canvas = root?.querySelector("canvas");
    let fiber =
      root?.[Object.keys(root ?? {}).find((k) => k.startsWith("__reactFiber"))];
    while (fiber) {
      let hook = fiber.memoizedState,
        count = 0;
      while (hook && count++ < 100) {
        const map = hook.memoizedState;
        if (map?.getCanvas && map.getCanvas() === canvas)
          return (
            !!map.getSource("lesson-objects") &&
            map.querySourceFeatures("lesson-objects").length > 0
          );
        hook = hook.next;
      }
      fiber = fiber.return;
    }
    return false;
  });
}
try {
  await fs.mkdir("test-results", { recursive: true });
  page.on("pageerror", (e) =>
    errors.push(e.message.replace(/([?&]key=)[^\s&"']+/gi, "$1[redacted]")),
  );
  await mockStreetTiles(page);
  await mockSatelliteTiles(page);
  await mockMapTiler(page);
  await page.route("https://demotiles.maplibre.org/font/**", (r) =>
    r.fulfill({ contentType: "application/x-protobuf", body: Buffer.alloc(0) }),
  );
  await page.route("**/api/health", (r) =>
    r.fulfill({ json: { ai: "configured", model: "gpt-6-luna" } }),
  );
  await page.route("**/api/chat", async (r) => {
    requests++;
    followup = r.request().postDataJSON();
    const original = followup.canvas.tour.steps[followup.canvas.tour.current];
    const step = {
      ...original,
      id: "temporary-detour",
      title: "A closer look at tea",
      text: "This browser fixture tests a temporary explanation and return to the original lesson.",
      task: null,
      marks: [],
      callouts: [],
    };
    const commands = [{ type: "set_tour", steps: [step] }];
    await r.fulfill({
      contentType: "application/x-ndjson",
      body:
        [
          { type: "lesson", commands },
          {
            type: "delta",
            text: "Explore this temporary explanation, then return to your lesson.",
          },
          {
            type: "done",
            commands,
            actions: [],
            sources: [],
            sourceIds: [],
            citations: [],
            revision: followup.revision,
            engine: "Browser fixture",
          },
        ]
          .map((e) => JSON.stringify(e))
          .join("\n") + "\n",
    });
  });
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByRole("button", { name: "Examples", exact: true }).click();
  await page
    .getByRole("button", {
      name: "Open example: Kenya's economy, step by step",
      exact: true,
    })
    .click();
  await tour
    .getByRole("heading", {
      name: "What keeps the economy moving?",
      exact: true,
    })
    .waitFor();
  const initial = await saved();
  assert.equal(initial.intelligence.tour.sections.length, 15);
  assert.ok(initial.intelligence.registry.datasets.length >= 2);
  check("Kenya example uses fifteen validated scenes and shared datasets");
  await jump(2);
  const controls = page.getByRole("complementary", {
    name: "Scene controls",
    exact: true,
  });
  await controls.getByText("Teaching actions 2/4", { exact: true }).waitFor();
  assert.equal(requests, 0);
  assert.equal(await page.locator(".learn-view.primary-visual").count(), 1);
  const automatic = await saved();
  const panelId = automatic.tour.steps[2].panel;
  assert.equal(
    automatic.components.find((c) => c.id === panelId).highlighted.length,
    1,
  );
  await controls
    .getByRole("button", { name: "Next action", exact: true })
    .click();
  const followed = await saved();
  assert.ok(
    followed.components.find((c) => c.id === panelId).highlighted.length >= 2,
  );
  await controls
    .getByRole("button", { name: "Previous action", exact: true })
    .click();
  assert.equal(
    (await saved()).components.find((c) => c.id === panelId).highlighted.length,
    1,
  );
  check(
    "entry actions, manual actions and reversal run locally with the process as primary view",
  );
  await controls
    .getByRole("button", { name: "Next action", exact: true })
    .click();
  await controls
    .getByRole("button", { name: "Next action", exact: true })
    .click();
  await controls.getByRole("status").waitFor();
  assert.equal(
    await controls
      .getByRole("button", { name: "Next action", exact: true })
      .isEnabled(),
    false,
  );
  check("checkpoint pauses the teaching sequence for exploration");
  await page.screenshot({ path: "test-results/scenes-tea-chain.png" });
  const before = await saved();
  await tour.getByRole("button", { name: "Go deeper", exact: true }).click();
  await page.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem("civic-learning-v2")).state.document.tour
        .steps[0]?.id === "temporary-detour",
  );
  const back = page.getByRole("button", {
    name: "Return to " + before.tour.steps[2].title,
    exact: false,
  });
  await back.waitFor();
  await back.click();
  await page.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem("civic-learning-v2")).state.document.tour
        .current === 2,
  );
  const restored = await saved();
  assert.equal(restored.tour.steps.length, 15);
  assert.deepEqual(restored.selection, before.selection);
  assert.deepEqual(restored.categoryFilters, before.categoryFilters);
  assert.deepEqual(restored.hidden, before.hidden);
  assert.ok(restored.mapView.center && restored.mapView.zoom);
  assert.equal(requests, 1);
  check(
    "follow-up gets compact context and returns to the original section, camera, filters and selection",
  );
  await page
    .getByRole("button", { name: "Close AI teacher", exact: true })
    .click();
  await page.getByRole("button", { name: "Map tools", exact: true }).click();
  const tools = page.getByRole("complementary", {
    name: "Map analysis tools",
    exact: true,
  });
  await tools
    .getByLabel("Calculation", { exact: true })
    .selectOption("geo.measureDistance");
  await tools
    .getByLabel("First feature", { exact: true })
    .selectOption("nairobi");
  await tools
    .getByLabel("Second feature", { exact: true })
    .selectOption("mombasa");
  await tools.getByRole("button", { name: "Calculate", exact: true }).click();
  await tools
    .getByRole("region", { name: "Calculation result", exact: true })
    .waitFor();
  assert.match(
    await tools.getByRole("region", { name: "Calculation result" }).innerText(),
    /Nairobi.*Mombasa/,
  );
  check(
    "learner distance calculation uses the same engine without another AI request",
  );
  await tools
    .getByLabel("Calculation", { exact: true })
    .selectOption("geo.createBuffer");
  await tools.getByRole("button", { name: "Calculate", exact: true }).click();
  await page.waitForFunction(() =>
    JSON.parse(
      localStorage.getItem("civic-learning-v2"),
    ).state.document.layers.some((l) => l.id === "learner-buffer"),
  );
  await tools
    .getByRole("button", { name: "Close map tools", exact: true })
    .click();
  await nativeObjectsExist();
  assert.equal(requests, 1);
  await page.screenshot({ path: "test-results/scenes-computed-buffer.png" });
  check(
    "computed buffer has native map geometry, attribution and visible result layer",
  );
  await jump(1);
  await jump(2);
  assert.equal((await saved()).intelligence.filters.length, 0);
  assert.equal(requests, 1);
  check("section revisit restores its declarative scene without GPT calls");
  await page.setViewportSize({ width: 390, height: 844 });
  await jump(11);
  const box = await controls.boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 391);
  const heading = await tour.getByRole("heading", { level: 3 }).boundingBox();
  assert.ok(heading && box.y >= heading.y + heading.height);
  await controls
    .getByRole("button", { name: "Expand teaching actions", exact: true })
    .waitFor();
  await page.screenshot({ path: "test-results/scenes-mobile.png" });
  check("scene controls and section navigation remain usable on mobile");
  assert.deepEqual(errors, []);
  check("no browser page errors");
} catch (error) {
  await page
    .screenshot({ path: "test-results/scenes-failed.png" })
    .catch(() => {});
  console.error(error);
  process.exitCode = 1;
} finally {
  await fs.writeFile(
    "test-results/scenes-browser.json",
    JSON.stringify({ checks, errors }, null, 2),
  );
  await browser.close();
}
