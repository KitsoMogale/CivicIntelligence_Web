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
const errors = [];
const saved = () =>
  page.evaluate(
    () => JSON.parse(localStorage.getItem("civic-learning-v2")).state.document,
  );

async function clickCoordinates(coordinates, element) {
  const handle = await page.waitForFunction(
    ({ points, element }) => {
      const map = document.querySelector(".learn-map-canvas"),
        rect = map.getBoundingClientRect();
      const canvas = map.querySelector("canvas");
      let fiber =
          map[Object.keys(map).find((key) => key.startsWith("__reactFiber"))],
        instance = null;
      while (fiber && !instance) {
        let hook = fiber.memoizedState,
          i = 0;
        while (hook && i++ < 100) {
          const value = hook.memoizedState;
          if (value?.getCanvas && value.getCanvas() === canvas) {
            instance = value;
            break;
          }
          hook = hook.next;
        }
        fiber = fiber.return;
      }
      if (!instance || instance.isMoving()) return false;
      const layers = instance
        .getStyle()
        .layers.filter((layer) =>
          ["lesson-places", "lesson-shapes"].includes(layer.source),
        )
        .map((layer) => layer.id);
      for (const point of points) {
        const projected = instance.project(point);
        for (const [dx, dy] of [
          [0, 0],
          [6, 0],
          [-6, 0],
          [0, 6],
          [0, -6],
        ]) {
          const x = rect.x + projected.x + dx,
            y = rect.y + projected.y + dy;
          if (
            x > rect.left + 10 &&
            x < rect.right - 10 &&
            y > rect.top + 10 &&
            y < rect.bottom - 10 &&
            document
              .elementFromPoint(x, y)
              ?.classList.contains("maplibregl-canvas") &&
            instance
              .queryRenderedFeatures([projected.x + dx, projected.y + dy], {
                layers,
              })
              .some((feature) => feature.properties?.id === element)
          )
            return { x, y };
        }
      }
      return false;
    },
    { points: coordinates, element },
    { timeout: 30000 },
  );
  const target = await handle.jsonValue();
  assert.ok(target, "A sourced feature has an unobscured map position");
  await page.mouse.click(target.x, target.y);
}

try {
  await fs.mkdir("test-results", { recursive: true });
  page.on("pageerror", (error) =>
    errors.push(error.message.replace(/([?&]key=)[^\s&"']+/gi, "$1[redacted]")),
  );
  await mockStreetTiles(page);
  await mockSatelliteTiles(page);
  await mockMapTiler(page);
  // Font requests must not stall native feature tiles during offline browser checks.
  await page.route("https://demotiles.maplibre.org/font/**", (route) =>
    route.fulfill({
      contentType: "application/x-protobuf",
      body: Buffer.alloc(0),
    }),
  );
  await page.route("**/api/chat", async (route) => {
    const request = route.request().postDataJSON(),
      selection = request.canvas.selection;
    const commands = [
      {
        type: "set_asset_evidence",
        layer: selection.source,
        element: selection.element,
        facts: [
          {
            label: "Browser test evidence",
            value: "Clearly synthetic scheme-level test fact.",
            scope: "scheme",
            source: {
              title: "Browser test fixture",
              url: "https://example.org/fixture",
              date: "2026-11-21",
            },
          },
        ],
      },
    ];
    await route.fulfill({
      contentType: "application/x-ndjson",
      body:
        [
          { type: "lesson", commands },
          { type: "delta", text: "Test follow-up." },
          {
            type: "done",
            commands,
            actions: [],
            sources: [],
            sourceIds: [],
            citations: [],
            revision: request.revision,
            engine: "gpt-6-luna",
          },
        ]
          .map((event) => JSON.stringify(event))
          .join("\n") + "\n",
    });
  });
  await page.route("**/api/health", (route) =>
    route.fulfill({ json: { ai: "configured", model: "gpt-6-luna" } }),
  );
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByRole("button", { name: "Examples", exact: true }).click();
  await page
    .getByRole("button", {
      name: "Open example: Rustenburg's water network",
      exact: true,
    })
    .click();
  await page.locator(".tour-bar").waitFor();
  const doc = await saved(),
    points = doc.layers.find((l) => l.kind === "places"),
    pipes = doc.layers.find((l) => l.kind === "shapes");
  assert.equal(points.places.length, 14);
  assert.equal(pipes.shapes.length, 92);
  await page.waitForTimeout(2200);
  await page.screenshot({ path: "test-results/rustenburg-water-overview.png" });
  console.log(
    "PASS real historical reservoir and bulk-pipeline features open through the example UI",
  );
  await page
    .locator(".tour-bar")
    .getByRole("button", { name: "Next", exact: true })
    .click();
  await page.waitForTimeout(2000);
  const reservoir = points.places[0];
  await clickCoordinates(
    [[reservoir.longitude, reservoir.latitude]],
    reservoir.id,
  );
  await page.getByRole("region", { name: "Source asset record" }).waitFor();
  assert.match(await page.locator(".asset-record").innerText(), /2011/);
  assert.match(
    await page.locator(".asset-record").innerText(),
    /Last maintenance date not recorded/,
  );
  assert.equal((await saved()).selection.element, reservoir.id);
  console.log(
    "PASS a real reservoir click shows historical source fields and explicit maintenance gaps",
  );
  await page
    .getByRole("button", { name: "Close details", exact: true })
    .click();
  await page
    .locator(".tour-bar")
    .getByRole("button", { name: "Next", exact: true })
    .click();
  await page.waitForTimeout(2000);
  const pipe = pipes.shapes[0],
    lines =
      pipe.geometry.type === "LineString"
        ? [pipe.geometry.coordinates]
        : pipe.geometry.coordinates;
  await clickCoordinates(lines.flat(), pipe.id);
  await page.getByRole("region", { name: "Source asset record" }).waitFor();
  assert.equal((await saved()).selection.source, pipes.id);
  assert.match(
    await page.locator(".asset-record").innerText(),
    /Bulk water pipeline/,
  );
  assert.match(
    await page.locator(".asset-record").innerText(),
    /Last maintenance date not recorded/,
  );
  await page.screenshot({ path: "test-results/rustenburg-water-pipe.png" });
  console.log(
    "PASS a real pipe click selects source geometry and displays its source record",
  );
  await page
    .getByRole("button", { name: "Ask AI about this", exact: true })
    .click();
  await page.getByText("Test follow-up.", { exact: true }).waitFor();
  const enriched = await saved();
  const selectedAsset = enriched.layers
    .find((layer) => layer.id === pipes.id)
    .shapes.find((shape) => shape.id === enriched.selection.element);
  assert.equal(selectedAsset.evidence[0].scope, "scheme");
  assert.equal((await saved()).layers.length, 2);
  assert.deepEqual(errors, []);
  console.log(
    "PASS asset follow-up opens AI without clearing the existing network; no page errors",
  );
} finally {
  await browser.close();
}
