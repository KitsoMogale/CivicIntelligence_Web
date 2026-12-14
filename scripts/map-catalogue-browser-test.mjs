// Exercise the real renderer and chat command stream with clearly synthetic statistics.
// Public background tiles are mocked; actual country geometries remain in use.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright-core";
import {
  mockStreetTiles,
  mockSatelliteTiles,
} from "./browser-map-fixtures.mjs";

const base = process.argv[2] || "http://127.0.0.1:3300";
const source = {
  title: "Synthetic browser-test figures",
  url: "https://example.org/test-data",
  date: "2024",
};
const areas = ["KE", "UG", "TZ"].map((id, i) => ({
  id,
  label: { KE: "Kenya", UG: "Uganda", TZ: "Tanzania" }[id],
  detail: "Synthetic test value",
  value: (i + 1) * 100,
  category: i ? "B" : "A",
}));
const areaLayer = (id) => ({
  id,
  kind: "areas",
  title: "Test " + id,
  style: "heat",
  unit: "people",
  areas,
  sources: [source],
  asOf: "2024",
  frames: [
    {
      label: "2011",
      values: areas.map((a) => ({ id: a.id, value: a.value / 2 })),
    },
  ],
  options: {
    howToRead: "Synthetic figures for renderer verification.",
    playSpeedMs: 800,
  },
});
const facts = JSON.parse(await fs.readFile("data/country-facts.json", "utf8"));
const cities = ["Nairobi", "Mombasa", "Kisumu"].map((name, i) => {
  const city = facts.countries.KE.cities.find((c) => c.name === name);
  assert.ok(city);
  return {
    id: name.toLowerCase(),
    label: name,
    detail: "Published city coordinate; synthetic test measure",
    longitude: city.longitude,
    latitude: city.latitude,
    precision: i === 1 ? "approximate" : "exact",
    category: i === 1 ? "port" : "city",
    value: i + 1,
    sourceUrl: source.url,
    badge: i === 0 ? "A" : "",
  };
});
const step = (id, title, layers, extra = {}) => ({
  id,
  title,
  text: "Synthetic test lesson",
  layers,
  focus: [],
  fit: ["KE", "UG", "TZ"],
  panel: null,
  points: [],
  callouts: [],
  spotlight: [],
  basemap: "plain",
  scale: "auto",
  ...extra,
});
const lesson = {
  layers: [
    areaLayer("population"),
    areaLayer("b"),
    areaLayer("c"),
    areaLayer("d"),
    {
      id: "cities",
      kind: "places",
      title: "Test places",
      unit: "test units",
      places: cities,
      display: "icons",
      ranked: false,
      sources: [source],
      asOf: "2024",
      options: {
        size: "large",
        labels: {
          weight: "bold",
          halo: true,
          leader: true,
          minZoom: 0,
          bilingual: false,
          alongLine: false,
        },
      },
    },
    {
      id: "links",
      kind: "links",
      title: "Test flows",
      unit: "test units",
      links: [
        {
          id: "trade",
          from: "mombasa",
          to: "nairobi",
          via: [],
          directed: true,
          physical: false,
          value: 20,
          label: "Illustrative relationship",
          detail: "",
        },
      ],
      options: { arrows: "both", width: 4, emphasis: "glow" },
      sources: [source],
      asOf: "2024",
    },
    {
      id: "zones",
      kind: "zones",
      title: "Test zones",
      unit: "",
      zones: [
        {
          id: "radius",
          anchor: "nairobi",
          radiusKm: 50,
          label: "Distance",
          detail: "Illustrative radius",
          value: null,
        },
      ],
      polygons: [
        {
          id: "envelope",
          anchors: ["nairobi", "mombasa", "kisumu"],
          label: "Illustrative envelope",
          detail: "Not a surveyed boundary",
          value: null,
        },
      ],
      options: { fill: "hatched", opacity: 0.2 },
      sources: [source],
      asOf: "2024",
    },
  ],
  components: [
    {
      id: "linked-chart",
      kind: "chart",
      title: "Test linked chart",
      text: "",
      nodes: [],
      edges: [],
      series: [
        {
          name: "Synthetic population",
          unit: "people",
          points: areas.map((a) => ({
            label: a.label,
            value: a.value,
            mapRef: a.id,
          })),
        },
      ],
      chartType: "bar",
      columns: [],
      rows: [],
      events: [],
      questions: [],
      highlighted: [],
      collapsed: [],
      sources: [source],
      asOf: "2024",
    },
    {
      id: "history",
      kind: "timeline",
      title: "Test timeline",
      text: "",
      nodes: [],
      edges: [],
      series: [],
      chartType: "bar",
      columns: [],
      rows: [],
      events: [
        {
          id: "year2011",
          date: "2011",
          label: "Earlier observations",
          detail: "Synthetic test values",
          mapRef: "KE",
        },
      ],
      questions: [],
      highlighted: [],
      collapsed: [],
      sources: [source],
      asOf: "2024",
    },
  ],
  tour: {
    current: 0,
    steps: [
      step("tools", "Map tools", ["population", "cities", "links", "zones"], {
        marks: [
          {
            kind: "measure",
            target: "nairobi",
            to: "mombasa",
            text: "Distance",
            color: "amber",
          },
          {
            kind: "size",
            target: "KE",
            to: "TZ",
            text: "Kenya",
            color: "teal",
          },
          {
            kind: "underline",
            target: "KE",
            to: "UG",
            text: "Shared border",
            color: "yellow",
            sketch: true,
          },
          {
            kind: "bracket",
            target: "KE",
            to: "",
            text: "Kenya",
            color: "blue",
          },
          {
            kind: "pointer",
            target: "nairobi",
            to: "",
            text: "Start here",
            color: "amber",
          },
        ],
        durationMs: 0,
      }),
      step("years", "Changes over time", ["population"], {
        panel: "history",
        year: "2024",
        durationMs: 0,
      }),
      step("comparison", "Four maps", ["population", "b", "c", "d"], {
        compare: {
          left: "population",
          right: "population",
          leftYear: "2011",
          rightYear: "",
          layout: "small-maps",
          extra: [
            { layer: "c", year: "" },
            { layer: "d", year: "" },
          ],
        },
        durationMs: 0,
      }),
      step("local", "Local buildings", ["cities"], {
        fit: ["nairobi"],
        scale: "local",
        basemap: "detailed",
        view: "tilted",
        bearing: 25,
        buildings: true,
        durationMs: 0,
      }),
    ],
  },
  hidden: [],
  selection: { source: null, element: null },
  focus: { ids: [], version: 0 },
  mapView: null,
};
const results = [],
  errors = [];
const check = (name) => {
  results.push(name);
  console.log("PASS " + name);
};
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
page.setDefaultTimeout(120000);
await fs.mkdir("test-results", { recursive: true });
let commands = [];
const saved = () =>
  page.evaluate(
    () => JSON.parse(localStorage.getItem("civic-learning-v2")).state.document,
  );
const next = () =>
  page
    .locator(".tour-bar")
    .getByRole("button", { name: "Next", exact: true })
    .click();
const ask = async (text) => {
  if (!(await page.getByLabel("Ask the AI teacher").isVisible()))
    await page.getByRole("button", { name: "Ask AI", exact: true }).click();
  await page.getByLabel("Ask the AI teacher").fill(text);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
};
try {
  page.on("pageerror", (e) => errors.push(e.message));
  await mockStreetTiles(page);
  await mockSatelliteTiles(page);
  await page.route("https://api.maptiler.com/**", (r) => r.abort());
  await page.route("**/api/health", (r) =>
    r.fulfill({ json: { ai: "configured", model: "gpt-6-luna" } }),
  );
  await page.route("**/api/chat", (r) =>
    r.fulfill({
      contentType: "application/x-ndjson",
      body:
        [
          { type: "lesson", commands },
          { type: "delta", text: "Updated the existing map." },
          { type: "done", engine: "Test", actions: [], sourceIds: [] },
        ]
          .map((e) => JSON.stringify(e))
          .join("\n") + "\n",
    }),
  );
  await page.addInitScript(
    (doc) =>
      localStorage.setItem(
        "civic-learning-v2",
        JSON.stringify({
          version: 2,
          state: { document: doc, active: true, collapsed: [], depth: "deep" },
        }),
      ),
    lesson,
  );
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page
    .getByRole("button", { name: "Drag distance end", exact: true })
    .waitFor();
  assert.equal(await page.locator(".map-drag-handle").count(), 3);
  assert.equal(
    await page
      .locator(".learn-map-canvas")
      .getAttribute("data-lesson-style-error"),
    null,
  );
  check(
    "styled layers, new pen marks and draggable measure/size handles load without style errors",
  );
  const handle = page.getByRole("button", {
    name: "Drag distance end",
    exact: true,
  });
  const before = await handle.boundingBox();
  await page.mouse.move(
    before.x + before.width / 2,
    before.y + before.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(before.x + 70, before.y - 30, { steps: 12 });
  await page.mouse.up();
  await page.waitForFunction(
    ([x, y]) => {
      const el = document.querySelector('[aria-label="Drag distance end"]');
      const r = el?.getBoundingClientRect();
      return r && Math.hypot(r.x - x, r.y - y) > 20;
    },
    [before.x, before.y],
  );
  assert.deepEqual(
    (await saved()).layers
      .find((l) => l.id === "cities")
      .places.map((p) => [p.longitude, p.latitude]),
    cities.map((p) => [p.longitude, p.latitude]),
  );
  check(
    "dragging a measurement changes the handle while real locations stay fixed",
  );
  commands = [
    {
      type: "set_category_visibility",
      layer: "cities",
      category: "port",
      visible: false,
    },
  ];
  await ask("Hide ports");
  await page.waitForFunction(() =>
    JSON.parse(
      localStorage.getItem("civic-learning-v2"),
    ).state.document.categoryFilters?.includes("cities:port"),
  );
  await page.getByTitle("Show port", { exact: true }).click();
  assert.deepEqual((await saved()).categoryFilters, []);
  assert.equal((await saved()).tour.steps.length, 4);
  check(
    "AI and learner category switches operate the same state and preserve the tour",
  );
  await page
    .getByRole("button", { name: "Close AI teacher", exact: true })
    .click();
  await page.getByText("View chart values", { exact: true }).click();
  await page
    .getByRole("button", { name: "Show Kenya on map", exact: true })
    .click();
  await page
    .locator(".map-inspector")
    .getByRole("heading", { name: "Kenya", exact: true })
    .waitFor();
  await page
    .getByRole("button", { name: "Close details", exact: true })
    .click();
  check("chart values provide keyboard-accessible links to the map");
  await next();
  const slider = page.getByRole("slider", {
    name: "Period for Test population",
    exact: true,
  });
  await slider.waitFor();
  await page.getByText("Earlier observations", { exact: true }).click();
  await page.waitForFunction(
    () =>
      document
        .querySelector('[aria-label="Period for Test population"]')
        ?.getAttribute("aria-valuetext") === "2011",
  );
  await page
    .getByRole("combobox", { name: "Year playback speed for Test population" })
    .selectOption("800");
  check(
    "timeline selection changes the map year and the learner controls playback speed",
  );
  await next();
  await page.locator(".comparison-grid figure").nth(3).waitFor();
  assert.equal(await page.locator(".comparison-grid figure").count(), 4);
  const transform = await page
    .locator(".comparison-grid svg > g")
    .first()
    .getAttribute("transform");
  await page
    .getByRole("button", { name: "Zoom comparison maps in", exact: true })
    .click();
  assert.notEqual(
    await page
      .locator(".comparison-grid svg > g")
      .first()
      .getAttribute("transform"),
    transform,
  );
  await page
    .locator(".comparison-grid figure")
    .first()
    .getByRole("button", { name: "Kenya: 50 people", exact: true })
    .click();
  await page.locator(".map-inspector").waitFor();
  assert.match(
    await page.locator(".map-inspector-facts").innerText(),
    /50 people.*2011/,
  );
  await page.screenshot({ path: "test-results/map-catalogue-comparison.png" });
  check(
    "four geographic maps share zoom controls, show their scales and support selection",
  );
  await page
    .getByRole("button", { name: "Close details", exact: true })
    .click();
  await next();
  await page.waitForFunction(() => {
    const raw = document.querySelector(".learn-map-canvas")?.dataset.camera;
    return (
      raw &&
      JSON.parse(raw).zoom >= 12 &&
      Math.abs(JSON.parse(raw).bearing - 25) < 1
    );
  });
  await page
    .getByText("3D buildings are unavailable on this background.", {
      exact: true,
    })
    .waitFor();
  check(
    "local camera rotation works and unavailable building data is explained",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "test-results/map-catalogue-mobile.png" });
  assert.deepEqual(errors, []);
  await fs.writeFile(
    "test-results/map-catalogue.json",
    JSON.stringify({ results, errors }, null, 2),
  );
} catch (error) {
  await page
    .screenshot({ path: "test-results/map-catalogue-failure.png" })
    .catch(() => {});
  await fs.writeFile(
    "test-results/map-catalogue-failure.txt",
    await page
      .locator(".learn-view")
      .ariaSnapshot()
      .catch(() => ""),
  );
  throw error;
} finally {
  await browser.close();
}
