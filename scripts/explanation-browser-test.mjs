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
page.setDefaultTimeout(90000);
const errors = [],
  results = [];
let followup = null;
const check = (message) => {
  results.push(message);
  console.log("PASS " + message);
};
const saved = () =>
  page.evaluate(
    () => JSON.parse(localStorage.getItem("civic-learning-v2")).state.document,
  );
const tour = page.getByRole("region", { name: "Lesson tour", exact: true });
async function next(index) {
  await tour.getByRole("button", { name: "Next", exact: true }).click();
  await page.waitForFunction((i) => {
    const tour = JSON.parse(localStorage.getItem("civic-learning-v2")).state
      .document.tour;
    const step = tour.steps[i];
    return (
      tour.current === i &&
      document.querySelector(".tour-bar h3")?.textContent === step.title &&
      document.querySelectorAll(".dock-panel").length === (step.panel ? 1 : 0)
    );
  }, index);
}
async function rendered(source, expected, requiredLayers = []) {
  await page.waitForFunction(
    ({ source, expected, requiredLayers }) => {
      const root = document.querySelector(".learn-map-canvas"),
        canvas = root?.querySelector("canvas");
      if (!root) return false;
      let fiber =
          root[Object.keys(root).find((k) => k.startsWith("__reactFiber"))],
        map = null;
      while (fiber && !map) {
        let hook = fiber.memoizedState,
          i = 0;
        while (hook && i++ < 100) {
          const value = hook.memoizedState;
          if (value?.getCanvas && value.getCanvas() === canvas) {
            map = value;
            break;
          }
          hook = hook.next;
        }
        fiber = fiber.return;
      }
      if (!map || map.isMoving() || !map.getSource(source)) return false;
      const layers = map
        .getStyle()
        .layers.filter((l) => l.source === source)
        .map((l) => l.id);
      if (!layers.length) return false;
      const features = map.queryRenderedFeatures({ layers });
      return (
        features.some((f) => expected.includes(f.properties.id)) &&
        requiredLayers.every((id) =>
          features.some((f) => f.properties.layer === id),
        )
      );
    },
    { source, expected, requiredLayers },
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
  await page.route("https://demotiles.maplibre.org/font/**", (r) =>
    r.fulfill({ contentType: "application/x-protobuf", body: Buffer.alloc(0) }),
  );
  await page.route("**/api/health", (r) =>
    r.fulfill({ json: { ai: "configured", model: "gpt-6-luna" } }),
  );
  await page.route("**/api/chat", async (r) => {
    followup = r.request().postDataJSON();
    await r.fulfill({
      contentType: "application/x-ndjson",
      body:
        [
          { type: "delta", text: "Test follow-up received." },
          {
            type: "done",
            commands: [],
            actions: [],
            sourceIds: [],
            sources: [],
            citations: [],
            revision: followup.revision,
            engine: "Test fixture",
          },
        ]
          .map((e) => JSON.stringify(e))
          .join("\n") + "\n",
    });
  });
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByRole("button", { name: "Examples", exact: true }).click();
  const openExample = page.getByRole("button", {
    name: "Open example: Kenya's economy, step by step",
    exact: true,
  });
  await openExample.waitFor();
  assert.equal(await page.locator(".lesson-examples-grid > li").count(), 10);
  await openExample.click();
  await tour
    .getByRole("heading", {
      name: "What keeps the economy moving?",
      exact: true,
    })
    .waitFor();
  const original = await saved();
  assert.equal(original.tour.steps.length, 15);
  const kericho = original.layers.find((l) => l.id === "economy-tea-region")
    .areas[0].id;
  const narok = original.layers.find((l) => l.id === "economy-tourism-region")
    .areas[0].id;
  const kiambu = original.layers.find((l) => l.id === "economy-training-region")
    .areas[0].id;
  assert.ok(
    original.layers.every(
      (l) => l.kind !== "grid" && !/population|census/i.test(l.title),
    ),
  );
  for (let index = 0; index < 15; index++) {
    if (index) await next(index);
    const step = (await saved()).tour.steps[index];
    assert.ok(step.layers.length > 0);
    assert.equal(await page.locator(".tour-detail").count(), 0);
    if (index === 0) {
      await rendered("lesson-places", ["nairobi", "mombasa"]);
      assert.equal(await page.locator(".dock-panel").count(), 0);
      await tour
        .getByRole("button", { name: "Read more", exact: true })
        .click();
      assert.match(
        await page.locator(".tour-detail").innerText(),
        /Sector size, growth, exports and employment/,
      );
      await tour.locator(".tour-sources summary").click();
      assert.ok(
        await tour
          .getByRole("link", { name: "IMF · What GDP measures", exact: true })
          .isVisible(),
      );
    } else if (index === 1) {
      await rendered("lesson-areas", [kericho]);
      await page
        .getByRole("region", { name: "Food and export products", exact: true })
        .waitFor();
      assert.equal(await tour.locator(".tour-sources[open]").count(), 0);
    } else if (index === 2) {
      await rendered("lesson-links", ["economy-tea-trade-link"]);
      await page
        .getByRole("region", { name: "From tea leaves to a sale", exact: true })
        .waitFor();
      await page
        .locator(".react-flow__node")
        .filter({ hasText: "Grow and collect" })
        .waitFor();
      await page.screenshot({ path: "test-results/explanation-tea-chain.png" });
    } else if (index === 3) {
      await rendered("lesson-places", ["naivasha"]);
      assert.equal(step.basemap, "satellite");
      await page
        .getByRole("region", {
          name: "Freshness is part of the product",
          exact: true,
        })
        .waitFor();
      await page
        .locator(".react-flow__node")
        .filter({ hasText: "Grade, pack and cool" })
        .waitFor();
      await page.screenshot({ path: "test-results/explanation-section-4.png" });
    } else if (index === 4 || index === 5) {
      await rendered(
        "lesson-places",
        index === 4 ? ["nairobi", "mombasa"] : ["nairobi"],
      );
      const business = page.getByRole("region", {
        name: "Businesses and what they provide",
        exact: true,
      });
      await business.waitFor();
      assert.ok(
        await business.getByText("Bamburi", { exact: true }).isVisible(),
      );
      assert.ok(
        await business.getByText("Safaricom", { exact: true }).isVisible(),
      );
    } else if (index === 6) {
      await rendered("lesson-areas", [narok]);
      await rendered("lesson-places", ["mombasa"]);
    } else if (index === 7) {
      await rendered("lesson-links", ["economy-power-business-link"]);
      await page
        .getByRole("region", {
          name: "Power is a production input",
          exact: true,
        })
        .waitFor();
    } else if (index === 8) {
      await rendered(
        "lesson-links",
        ["mombasa-nairobi", "export-mombasa-nairobi"],
        ["freight-links", "economy-exports"],
      );
      await page
        .getByRole("figure", { name: "Where this is in Kenya", exact: true })
        .waitFor();
      await page.screenshot({ path: "test-results/explanation-trade.png" });
    } else if (index === 9) {
      await rendered("lesson-areas", ["KE"], ["economy-employment"]);
      await page
        .getByRole("region", {
          name: "Recorded employment · national observations",
          exact: true,
        })
        .locator("canvas")
        .waitFor();
      await page
        .getByRole("button", { name: "On this map", exact: true })
        .click();
      const slider = page.getByRole("slider", {
        name: "Period for Recorded employment · national total",
        exact: true,
      });
      await slider.waitFor();
      await slider.focus();
      await slider.press("End");
      await page.waitForFunction(
        () =>
          document
            .querySelector(
              'input[aria-label="Period for Recorded employment · national total"]',
            )
            ?.getAttribute("aria-valuetext") === "2025",
      );
      assert.equal((await saved()).tour.current, 9);
      await rendered("lesson-areas", ["KE"], ["economy-employment"]);
      await page
        .getByRole("button", { name: "On this map", exact: true })
        .click();
      await page.screenshot({ path: "test-results/explanation-jobs.png" });
    } else if (index === 10) {
      await rendered("lesson-areas", ["KE"], ["economy-informal-work"]);
      assert.match(await tour.innerText(), /18.1 million/);
      assert.equal(step.year, "2025");
    } else if (index === 11) {
      await rendered("lesson-areas", [kiambu]);
      const skills = page.getByRole("region", {
        name: "Skills behind the work",
        exact: true,
      });
      await skills.waitFor();
      assert.ok(
        await skills
          .getByText("Limuru TVC · Kiambu", { exact: true })
          .isVisible(),
      );
      await page.screenshot({ path: "test-results/explanation-skills.png" });
    } else if (index === 12) {
      await rendered(
        "lesson-areas",
        original.layers
          .find((l) => l.id === "economy-county-shares")
          .areas.map((a) => a.id),
        ["economy-county-shares"],
      );
      await page
        .getByRole("region", {
          name: "Selected county production shares",
          exact: true,
        })
        .waitFor();
      await page.screenshot({
        path: "test-results/explanation-production.png",
      });
    } else if (index === 13) {
      const handle = page.getByRole("button", {
        name: "Drag distance end",
        exact: true,
      });
      await handle.waitFor();
      await handle.focus();
      await handle.press("ArrowRight");
      assert.equal((await saved()).tour.current, 13);
      await page
        .getByRole("group", { name: "Try it on the map", exact: true })
        .waitFor();
      const place = original.layers
        .find((l) => l.id === "freight-cities")
        .places.find((p) => p.id === "mombasa");
      const target = await page.waitForFunction(
        ([longitude, latitude]) => {
          const root = document.querySelector(".learn-map-canvas"),
            canvas = root?.querySelector("canvas");
          let fiber =
              root?.[
                Object.keys(root).find((k) => k.startsWith("__reactFiber"))
              ],
            map = null;
          while (fiber && !map) {
            let hook = fiber.memoizedState,
              i = 0;
            while (hook && i++ < 100) {
              const value = hook.memoizedState;
              if (value?.getCanvas && value.getCanvas() === canvas) {
                map = value;
                break;
              }
              hook = hook.next;
            }
            fiber = fiber.return;
          }
          if (!map || map.isMoving()) return false;
          const position = map.project([longitude, latitude]),
            box = root.getBoundingClientRect();
          for (const [dx, dy] of [
            [0, 0],
            [6, 0],
            [-6, 0],
            [0, 6],
            [0, -6],
          ]) {
            const x = box.left + position.x + dx,
              y = box.top + position.y + dy;
            if (
              document.elementFromPoint(x, y) === canvas &&
              map
                .queryRenderedFeatures([position.x + dx, position.y + dy], {
                  layers: ["lesson-places"],
                })
                .some((f) => f.properties.id === "mombasa")
            )
              return { x, y };
          }
          return false;
        },
        [place.longitude, place.latitude],
      );
      const point = await target.jsonValue();
      await page.mouse.click(point.x, point.y);
      await page.locator(".tour-task.right").waitFor();
      const close = page.getByRole("button", {
        name: "Close details",
        exact: true,
      });
      if (await close.count()) await close.click();
      await page.screenshot({ path: "test-results/explanation-distance.png" });
    } else if (index === 14) {
      await rendered("lesson-links", ["mombasa-nairobi", "mombasa-naivasha"]);
      assert.equal(await page.locator(".tour-points li").count(), 3);
    }
    assert.equal(
      await page
        .locator(".learn-map-canvas")
        .getAttribute("data-lesson-style-error"),
      null,
    );
    check(
      `section ${index + 1}: ${step.title} — relevant economic evidence and working map controls`,
    );
  }
  await tour.getByRole("button", { name: "Go deeper", exact: true }).click();
  await page.getByText("Test follow-up received.", { exact: true }).waitFor();
  assert.match(followup.message, /Go deeper on step 15/);
  assert.match(followup.message, /create a focused tour/);
  assert.equal(followup.canvas.tour.current, 14);
  await page
    .getByRole("button", { name: "Close AI teacher", exact: true })
    .click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(
    () =>
      document
        .querySelector(".layer-legend-head")
        ?.getAttribute("aria-expanded") === "false",
  );
  assert.ok(
    await tour.getByRole("button", { name: "Finish", exact: true }).isVisible(),
  );
  assert.equal(
    await tour.locator(".tour-actions button").evaluateAll((buttons) =>
      buttons.every((button) => {
        const box = button.getBoundingClientRect();
        return box.left >= 0 && box.right <= window.innerWidth;
      }),
    ),
    true,
  );
  await page.screenshot({ path: "test-results/explanation-mobile.png" });
  await tour
    .getByRole("button", { name: "Lesson contents", exact: true })
    .click();
  await page
    .getByRole("navigation", { name: "Steps in this lesson", exact: true })
    .getByRole("button", {
      name: "1 What keeps the economy moving?",
      exact: true,
    })
    .click();
  await tour
    .getByRole("heading", {
      name: "What keeps the economy moving?",
      exact: true,
    })
    .waitFor();
  assert.equal((await saved()).tour.current, 0);
  check(
    "15-section contents, follow-up context, mobile controls and restart from section 1 work",
  );
  assert.deepEqual(errors, []);
  await fs.writeFile(
    "test-results/explanation-browser.json",
    JSON.stringify({ results, errors }, null, 2),
  );
} catch (error) {
  await page
    .screenshot({ path: "test-results/explanation-failure.png" })
    .catch(() => {});
  throw error;
} finally {
  await browser.close();
}
