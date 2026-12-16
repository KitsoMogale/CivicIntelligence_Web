// Browser check of storyboard lessons: narrated parts, watch mode, map effects
// (headline numbers, time-lapse, a travelling token), the teacher's pen (a
// region's name, a drawn arrow, distance rings, what lies within reach) and
// real features found by kind (railways in the look of their status), with a
// compiled lesson that arrives in streamed parts
// (scripts/fixtures/storyboard-lesson.ndjson). No AI calls.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright-core";
import { mockStreetTiles, mockSatelliteTiles } from "./browser-map-fixtures.mjs";

const base = process.env.TEST_BASE_URL || process.argv[2] || "http://127.0.0.1:3100";
await fs.mkdir("test-results", { recursive: true });
const fixture = await fs.readFile(new URL("./fixtures/storyboard-lesson.ndjson", import.meta.url), "utf8");
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_EXECUTABLE || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: true,
  timeout: 120000,
  args: ["--enable-webgl", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--renderer-process-limit=2"],
});
const checks = [],
  errors = [];
const check = (label) => {
  checks.push(label);
  console.log("PASS " + label);
};
let page;
try {
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(60000);
  page.on("pageerror", (error) => errors.push(error.message.split("?")[0]));
  await mockStreetTiles(page);
  await mockSatelliteTiles(page);
  await page.route("https://api.maptiler.com/**", (route) => route.abort());
  await page.route("https://demotiles.maplibre.org/**", (route) => route.abort());
  await page.route("**/api/health", (route) => route.fulfill({ json: { ai: "configured", model: "gpt-6-luna" } }));
  await page.route("**/api/chat", (route) => route.fulfill({ contentType: "application/x-ndjson", body: fixture }));
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.locator(".learn-map").waitFor();
  await page.getByRole("button", { name: "Ask AI", exact: true }).click();
  await page.getByLabel("Ask the AI teacher").fill("Explain Kenya's economy");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  const tour = page.locator(".tour-bar");
  const nextScene = async (title) => {
    for (let i = 0; i < 10 && !(await tour.getByRole("heading", { name: title }).isVisible()); i++) {
      await tour.locator(".tour-actions .tour-primary").click();
      await page.waitForTimeout(300);
    }
    await tour.getByRole("heading", { name: title }).waitFor();
  };
  await tour.getByRole("heading", { name: "Where output is produced" }).waitFor();
  assert.match(await tour.locator(".tour-count").innerText(), /\b1 of 5$/i);
  // Like subtitles: only the paragraphs reached so far are shown.
  assert.equal(await tour.locator(".tour-beats li").count(), 1);
  await tour.getByText("Part 1 of 3").waitFor();
  assert.equal(await tour.locator(".tour-beats li.current").innerText(), "Counties are shaded by their economic output.");
  check("a streamed storyboard lesson opens on its first scene, narrated part by part");

  await tour.getByRole("button", { name: "Next part" }).click();
  await tour.getByText("Part 2 of 3").waitFor();
  assert.equal(await tour.locator(".tour-beats li").count(), 2);
  assert.equal(await tour.locator(".tour-beats li.done").count(), 1);
  const headline = page.locator(".map-headline");
  await headline.waitFor();
  await page.waitForTimeout(1600);
  assert.match(await headline.innerText(), /%[\s\S]*Nairobi/);
  check("a 'number' part shows a headline figure over the map, counting up");

  await tour.getByRole("button", { name: "Next part" }).click();
  await tour.getByText("Part 3 of 3").waitFor();
  await page.locator(".map-headline").waitFor();
  await tour.locator(".tour-beats li").first().getByRole("button").click();
  await tour.getByText("Part 1 of 3").waitFor();
  assert.equal(await page.locator(".map-headline").count(), 0);
  check("parts can be revisited; earlier states are rebuilt exactly");

  // Next walks through the remaining paragraphs, then on to the next scene.
  await tour.locator(".tour-actions .tour-primary").click();
  await tour.getByText("Part 2 of 3").waitFor();
  await nextScene("Output per person over time");
  check("Next steps through the paragraphs before moving to the next scene");
  // The legend starts folded; open it to read the year being shown.
  const legend = page.locator(".layer-legend");
  if ((await legend.locator(".legend-frames").count()) === 0)
    await legend.getByRole("button", { name: /On this map/ }).click();
  const year = page.locator(".legend-frames strong").first();
  await year.waitFor();
  // Restart the part, so the time-lapse plays again from its first year.
  await tour.locator(".tour-beats li").first().getByRole("button").click();
  const seen = new Set();
  for (let i = 0; i < 20 && seen.size < 3; i++) {
    seen.add(await year.innerText());
    await page.waitForTimeout(500);
  }
  assert.ok(seen.size >= 3, "the years advance: " + [...seen].join(", "));
  check("a 'change' part plays the years as a time-lapse");

  await nextScene("From the highlands to the port");
  await page.locator(".map-traveller").waitFor();
  // The token carries the bit's title as it travels.
  assert.equal(await page.locator(".map-traveller span").innerText(), "From the highlands to the port");
  check("a 'travel' part sends a token through the stops in order");

  // The teacher's pen: drawings anchored on the lesson's places, shown as drawn, not as mapped routes.
  await nextScene("Drawn on the map");
  const region = page.locator(".map-region-name");
  await region.waitFor();
  assert.equal(await region.innerText(), "RIFT VALLEY");
  if ((await legend.locator("ul").count()) === 0)
    await legend.getByRole("button", { name: /On this map/ }).click();
  await legend.getByText("Distance drawn to explain, not a surveyed boundary").waitFor();
  const arrowRow = legend.locator("li", { hasText: "Goods by rail to the port" });
  assert.match(await arrowRow.getAttribute("class"), /later/);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "test-results/storyboard-region.png" });
  check("a part names a region across the map, with drawn rings marked as drawn");

  await tour.getByRole("button", { name: "Next part" }).click();
  await tour.getByText("Part 2 of 3").waitFor();
  await arrowRow.getByText("Arrow drawn to explain, not a mapped route").waitFor();
  await page.locator(".map-region-name").waitFor({ state: "detached", timeout: 5000 });
  check("the next part draws the arrow it traces, and the previous part's name goes");

  await tour.getByRole("button", { name: "Next part" }).click();
  await tour.getByText("Part 3 of 3").waitFor();
  await legend.getByText("8 places within 150 km").waitFor();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "test-results/storyboard-pen.png" });
  check("a part lights up and counts what lies within reach of a place");

  // Real things found by kind: railways drawn in the look of their status, with stations.
  await nextScene("Kenya's railways");
  if ((await legend.locator("ul").count()) === 0)
    await legend.getByRole("button", { name: /On this map/ }).click();
  await legend.getByText("Railway (planned)", { exact: true }).waitFor();
  await legend.getByText("Railway (disused)", { exact: true }).waitFor();
  assert.ok((await legend.locator(".line.ticks").count()) >= 3, "railways are keyed with their sleepers");
  await legend.getByText("As mapped in OpenStreetMap, which may be incomplete.").waitFor();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: "test-results/storyboard-features.png" });
  check("found railways are drawn in the look of their kind and status, with a key for each");

  for (let i = 0; i < 20 && !(await tour.getByRole("heading", { name: "Where output is produced" }).isVisible()); i++) {
    await tour.getByRole("button", { name: "Back" }).click();
    await page.waitForTimeout(300);
  }
  await tour.getByRole("heading", { name: "Where output is produced" }).waitFor();
  await tour.getByRole("button", { name: "Watch" }).click();
  await tour.getByText("Part 2 of 3").waitFor({ timeout: 15000 });
  await tour.getByRole("heading", { name: "Output per person over time" }).waitFor({ timeout: 30000 });
  await tour.getByRole("button", { name: "Pause" }).click();
  assert.ok(await tour.getByRole("checkbox", { name: "Read aloud" }).isVisible());
  check("Watch plays the parts and moves on to the next scene by itself");

  await page.screenshot({ path: "test-results/storyboard-desktop.png" });
  assert.deepEqual(errors, []);
  await fs.writeFile("test-results/storyboard-results.json", JSON.stringify({ checks, errors }, null, 2));
} catch (error) {
  if (page) await page.screenshot({ path: "test-results/storyboard-failure.png" }).catch(() => {});
  await fs.writeFile("test-results/storyboard-failure.json", JSON.stringify({ checks, error: String(error).split("?")[0], errors }, null, 2));
  throw error;
} finally {
  await browser.close();
}
