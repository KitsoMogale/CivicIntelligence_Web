// Curated examples use real shapes and sourced values. Mock public background tiles.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright-core";
import {
  mockStreetTiles,
  mockSatelliteTiles,
  mockMapTiler,
} from "./browser-map-fixtures.mjs";
const base = process.argv[2] || "http://127.0.0.1:3301";
const names = [
  "Where do Kenyans live?",
  "From the coast to the interior",
  "Three ways to make electricity",
  "Why three capitals?",
  "Population across time",
  "A big province is not a big population",
  "Distance is not travel time",
  "Nairobi, cell by cell",
];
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
const results = [],
  errors = [];
const check = (name) => {
  results.push(name);
  console.log("PASS " + name);
};
const saved = () =>
  page.evaluate(
    () => JSON.parse(localStorage.getItem("civic-learning-v2")).state.document,
  );
async function open(index) {
  await page.getByRole("button", { name: "Examples", exact: true }).click();
  await page
    .getByRole("button", { name: "Open example: " + names[index], exact: true })
    .click();
  await page.waitForFunction(() => !document.querySelector("dialog[open]"));
  const doc = await saved();
  assert.equal(doc.tour.current, 0);
  assert.equal(doc.tour.steps.length, 4);
  await page
    .locator(".tour-bar h3")
    .filter({ hasText: doc.tour.steps[0].title })
    .waitFor();
  return doc;
}
async function next(index) {
  await page
    .locator(".tour-bar")
    .getByRole("button", { name: "Next", exact: true })
    .click();
  await page.waitForFunction(
    (i) =>
      JSON.parse(localStorage.getItem("civic-learning-v2")).state.document.tour
        .current === i,
    index,
  );
}
try {
  await fs.mkdir("test-results", { recursive: true });
  page.on("pageerror", (e) =>
    errors.push(e.message.replace(/([?&]key=)[^\s&"']+/gi, "$1[redacted]")),
  );
  await mockStreetTiles(page);
  await mockSatelliteTiles(page);
  await mockMapTiler(page);
  await page.route("**/api/health", (r) =>
    r.fulfill({ json: { ai: "configured", model: "gpt-6-luna" } }),
  );
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByRole("button", { name: "Examples", exact: true }).click();
  assert.equal(await page.locator(".lesson-examples-grid > li").count(), 10);
  await page.screenshot({ path: "test-results/example-lessons-picker.png" });
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("dialog[open]"));
  check(
    "ten example lessons are discoverable and the picker closes with Escape",
  );
  for (let lesson = 0; lesson < names.length; lesson++) {
    const doc = await open(lesson);
    await page.waitForTimeout(1600);
    for (let index = 1; index < 4; index++) {
      await next(index);
      if (lesson === 2 && index === 1) {
        const toggle = page.getByTitle("Hide coal", { exact: true });
        if (!(await toggle.isVisible()))
          await page
            .getByRole("button", { name: "On this map", exact: true })
            .click();
        await toggle.click();
        assert.ok(
          (await saved()).categoryFilters.includes("power-stations:coal"),
        );
        await page.getByTitle("Show coal", { exact: true }).click();
      }
      if (lesson === 4 && index === 2) {
        await page.locator(".comparison-grid figure").nth(3).waitFor();
        assert.equal(await page.locator(".comparison-grid figure").count(), 4);
        await page
          .getByRole("button", { name: "Zoom comparison maps in", exact: true })
          .click();
        await page.screenshot({
          path: "test-results/example-population-comparison.png",
        });
      }
      if (lesson === 5 && index === 1)
        await page
          .getByRole("button", { name: "Drag size comparison", exact: true })
          .waitFor();
      if (lesson === 6 && index === 1) {
        const handle = page.getByRole("button", {
          name: "Drag distance end",
          exact: true,
        });
        await handle.waitFor();
        await handle.focus();
        await page.keyboard.press("ArrowRight");
        assert.equal((await saved()).tour.current, 1);
      }
      await page.waitForTimeout(1200);
      assert.equal(
        await page
          .locator(".learn-map-canvas")
          .getAttribute("data-lesson-style-error"),
        null,
      );
    }
    assert.equal((await saved()).layers.length, doc.layers.length);
    check(
      names[lesson] + ": all four teaching steps open and map tools render",
    );
  }
  // Replacing a lesson must preserve one complete Undo step.
  const previous = await saved();
  await open(0);
  await page
    .getByRole("button", { name: "Undo lesson change", exact: true })
    .click();
  assert.deepEqual((await saved()).layers, previous.layers);
  check("opening another example can be undone as one complete lesson change");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Examples", exact: true }).click();
  assert.ok(
    await page
      .getByRole("button", { name: "Close example lessons", exact: true })
      .isVisible(),
  );
  assert.equal(
    await page
      .locator(".lesson-examples")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
    true,
  );
  await page.screenshot({ path: "test-results/example-lessons-mobile.png" });
  await page
    .getByRole("button", { name: "Open example: " + names[6], exact: true })
    .click();
  await page
    .locator(".tour-bar h3")
    .filter({ hasText: "Equal distance does not mean equal access" })
    .waitFor();
  check("mobile picker fits the viewport and opens an example");
  assert.deepEqual(errors, []);
  await fs.writeFile(
    "test-results/example-lessons.json",
    JSON.stringify({ results, errors }, null, 2),
  );
} catch (error) {
  await page
    .screenshot({ path: "test-results/example-lessons-failure.png" })
    .catch(() => {});
  await fs.writeFile(
    "test-results/example-lessons-failure.txt",
    String(error) + "\n" + errors.join("\n"),
  );
  throw error;
} finally {
  await browser.close();
}
