import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright-core";
import {
  mockStreetTiles,
  mockSatelliteTiles,
  mockMapTiler,
} from "./browser-map-fixtures.mjs";
const base = process.argv[2] || "http://127.0.0.1:3301";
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
page.setDefaultTimeout(120000);
const errors = [],
  results = [];
const check = (text) => {
  results.push(text);
  console.log("PASS " + text);
};
const saved = () =>
  page.evaluate(
    () => JSON.parse(localStorage.getItem("civic-learning-v2")).state.document,
  );
const gridReady = () =>
  page.waitForFunction(
    () => !!document.querySelector(".learn-map-canvas")?.dataset.populationGrid,
  );
try {
  await fs.mkdir("test-results", { recursive: true });
  page.on("pageerror", (error) =>
    errors.push(error.message.replace(/([?&]key=)[^\s&"']+/gi, "$1[redacted]")),
  );
  await mockStreetTiles(page);
  await mockSatelliteTiles(page);
  await mockMapTiler(page);
  await page.route("**/api/health", (route) =>
    route.fulfill({ json: { ai: "configured", model: "gpt-6-luna" } }),
  );
  let fail = true;
  await page.route("**/data/population/nairobi-2025-100m.json", (route) =>
    fail
      ? route.fulfill({ status: 503, body: "Test unavailable" })
      : route.continue(),
  );
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByRole("button", { name: "Examples", exact: true }).click();
  await page
    .getByRole("button", {
      name: "Open example: Nairobi, cell by cell",
      exact: true,
    })
    .click();
  const retry = page.getByRole("button", {
    name: "Retry population grid",
    exact: true,
  });
  await retry.waitFor();
  fail = false;
  await retry.click();
  await gridReady();
  const status = await page
    .locator(".learn-map-canvas")
    .getAttribute("data-population-grid");
  assert.equal(JSON.parse(status).cells, 63865);
  assert.equal(JSON.parse(status).resampling, "nearest");
  check(
    "real population cells recover from a provider failure and load at native resolution",
  );
  const original = await saved(),
    title = original.layers.find((l) => l.kind === "grid").title;
  await page
    .getByRole("combobox", { name: "Colours for " + title })
    .selectOption("purples");
  const opacity = page.getByRole("slider", { name: "Opacity for " + title });
  await opacity.fill("0.4");
  await gridReady();
  const changed = await saved();
  assert.equal(
    changed.layers.find((l) => l.kind === "grid").palette,
    "purples",
  );
  assert.equal(
    changed.layers.find((l) => l.kind === "grid").options.opacity,
    0.4,
  );
  assert.deepEqual(changed.tour, original.tour);
  check(
    "palette and opacity controls change the heatmap without rebuilding its tour",
  );
  await page
    .getByRole("combobox", { name: "Colours for " + title })
    .selectOption("heat");
  await opacity.fill("0.8");
  await page
    .locator(".tour-bar")
    .getByRole("button", { name: "Next", exact: true })
    .click();
  await gridReady();
  await page.waitForFunction(() => {
    const status = document.querySelector(".learn-map-canvas")?.dataset.camera;
    return status && JSON.parse(status).zoom > 13;
  });
  const canvas = await page.locator(".learn-map-canvas").boundingBox();
  await page.mouse.click(
    canvas.x + canvas.width * 0.56,
    canvas.y + canvas.height * 0.3,
  );
  await page.locator(".map-inspector-facts").waitFor();
  const selection = (await saved()).selection;
  assert.equal(selection.source, "nairobi-population-grid");
  const match = /^cell-(\d+)-(\d+)$/.exec(selection.element);
  assert.ok(match);
  const originalGrid = JSON.parse(
    await fs.readFile("public/data/population/nairobi-2025-100m.json", "utf8"),
  );
  const expectedValue =
    originalGrid.values[
      Number(match[1]) * originalGrid.width + Number(match[2])
    ];
  assert.equal(typeof expectedValue, "number");
  const displayed = await page.evaluate(
    (value) => value.toLocaleString(undefined, { maximumFractionDigits: 2 }),
    expectedValue,
  );
  await page
    .locator(".map-inspector-facts")
    .filter({ hasText: displayed })
    .waitFor();
  assert.match(await page.locator(".map-inspector").innerText(), /2025/);
  await page.screenshot({ path: "test-results/heatmap-cell.png" });
  check(
    "a real map click shows the native cell value, data year and source correctly",
  );
  await page
    .getByRole("button", { name: "Close details", exact: true })
    .click();
  await page
    .locator(".tour-bar")
    .getByRole("button", { name: "Next", exact: true })
    .click();
  await page.waitForFunction(
    () =>
      document.querySelector(".learn-map")?.getAttribute("data-base") ===
      "satellite",
  );
  await gridReady();
  await page.waitForFunction(() => {
    const camera = document.querySelector(".learn-map-canvas")?.dataset.camera;
    return camera && JSON.parse(camera).zoom < 13;
  });
  await page.waitForTimeout(1000);
  await page.screenshot({ path: "test-results/heatmap-overview.png" });
  await page
    .locator(".tour-bar")
    .getByRole("button", { name: "Next", exact: true })
    .click();
  assert.equal((await saved()).tour.current, 3);
  check("the heatmap survives background changes and all four guided steps");
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("button", { name: "Make the tour bar smaller", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "Close How to read a detailed population grid",
      exact: true,
    })
    .click();
  const legend = page.getByRole("button", { name: "On this map", exact: true });
  if ((await legend.getAttribute("aria-expanded")) === "false")
    await legend.click();
  assert.ok(await opacity.isVisible());
  await opacity.scrollIntoViewIfNeeded();
  await opacity.click({ position: { x: 40, y: 8 } });
  assert.notEqual(
    (await saved()).layers.find((layer) => layer.kind === "grid").options
      .opacity,
    0.8,
  );
  await page.screenshot({ path: "test-results/heatmap-mobile.png" });
  check("heatmap controls remain available on mobile");
  assert.equal(
    await page
      .locator(".learn-map-canvas")
      .getAttribute("data-lesson-style-error"),
    null,
  );
  assert.deepEqual(errors, []);
  const api = await page.request.get(
    base +
      "/api/population-grid?year=2025&resolution=100m&bounds=36.72,-1.37,36.94,-1.17",
  );
  assert.equal(api.status(), 200);
  assert.equal((await api.json()).values.length, 63865);
  check("same-origin population endpoint serves the pinned real grid");
  await fs.writeFile(
    "test-results/heatmap.json",
    JSON.stringify({ results, errors }, null, 2),
  );
} catch (error) {
  await page
    .screenshot({ path: "test-results/heatmap-failure.png" })
    .catch(() => {});
  await fs.writeFile(
    "test-results/heatmap-failure.txt",
    String(error) + "\n" + errors.join("\n"),
  );
  throw error;
} finally {
  await browser.close();
}
