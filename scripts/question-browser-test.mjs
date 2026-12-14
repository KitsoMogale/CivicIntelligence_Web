import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright-core";
import {
  mockStreetTiles,
  mockSatelliteTiles,
  mockMapTiler,
} from "./browser-map-fixtures.mjs";

const live = process.argv.includes("--live");
const argument = (name) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? null : process.argv[index + 1];
};
const livePrompt =
  argument("--prompt") ||
  "Explain what GDP means, using Kenya as an example, with useful visual examples and without unsupported numerical claims.";
const liveDepth = argument("--depth");
const base =
  process.argv.find((arg) => /^https?:\/\//.test(arg)) ||
  process.env.TEST_BASE_URL ||
  "http://127.0.0.1:3000";
const source = {
  title: "Synthetic browser observations",
  url: "https://example.org/browser-test",
  date: "2025",
};
const component = {
  id: "question-chart",
  kind: "chart",
  title: "Synthetic observations (2025)",
  text: "Test observations, not real economic data.",
  nodes: [],
  edges: [],
  series: [
    {
      name: "Test units",
      unit: "test units",
      points: [
        { label: "A", value: 10 },
        { label: "B", value: 20 },
      ],
    },
  ],
  chartType: "bar",
  events: [],
  columns: [],
  rows: [],
  questions: [],
  sources: [source],
  asOf: "2025",
  highlighted: [],
  collapsed: [],
};
const section = (id, actions) => ({
  id,
  title: id === "overview" ? "Read the dated chart" : "Compare its values",
  objective: "Understand a dated chart",
  explanation: "These observations are synthetic browser fixtures.",
  detail: "",
  sourceRefs: [source],
  chapter: "",
  points: [],
  recap: false,
  scene: {
    id: id + "-scene",
    camera: {
      targets: ["KE"],
      bounds: null,
      center: null,
      zoom: null,
      scale: "country",
      bearing: 0,
      pitch: 0,
      basemap: "plain",
      durationMs: 0,
    },
    layers: [],
    panelId: component.id,
    primary: "chart",
    selection: { source: null, element: null },
    filters: [],
    hiddenCategories: [],
    highlights: [],
    spotlight: ["KE"],
    annotations: [],
    year: "2025",
    layerStyles: [],
    componentHighlights: null,
    comparison: null,
  },
  teachingActions: actions
    ? [
        {
          id: "open-chart",
          operation: "map.teach.showPanel",
          trigger: "onEnter",
          targetId: null,
          args: { panelId: component.id, primary: "chart" },
        },
      ]
    : [],
  interactions: [],
});
const sections = [section("overview", true), section("comparison", false)];
const intelligence = {
  version: 1,
  registry: { features: [], datasets: [], networks: [] },
  tour: {
    version: 1,
    id: "question-tour",
    title: "Dated chart test",
    sections,
  },
  filters: [],
  isolated: [],
  layerGroups: [],
  bookmarks: [],
  detailLevel: "overview",
  primary: "map",
};
const steps = sections.map((s) => ({
  id: s.id,
  title: s.title,
  text: s.explanation,
  goal: s.objective,
  detail: "",
  sources: [source],
  chapter: "",
  points: [],
  recap: false,
  layers: [],
  focus: [],
  fit: ["KE"],
  panel: component.id,
  callouts: [],
  spotlight: ["KE"],
  marks: [],
  basemap: "plain",
  scale: "country",
  year: "2025",
}));
const commands = [
  { type: "upsert_component", component },
  { type: "set_intelligence", intelligence },
  { type: "set_tour", steps },
];
const done = {
  type: "done",
  commands,
  actions: [],
  sources: [source],
  sourceIds: [],
  citations: [],
  revision: 0,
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
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.setDefaultTimeout(90000);
const checks = [],
  errors = [];
let scenario = "lesson",
  submitted = 0,
  stream;
const check = (name) => {
  checks.push(name);
  console.log("PASS " + name);
};
const panel = page.getByRole("complementary", {
  name: "AI teacher",
  exact: true,
});
async function ask(message) {
  const response = page.waitForResponse((r) => r.url().endsWith("/api/chat"));
  await panel
    .getByRole("textbox", { name: "Ask the AI teacher", exact: true })
    .fill(message);
  await panel
    .getByRole("button", { name: "Send message", exact: true })
    .click();
  await response;
  await panel
    .getByRole("button", { name: "Send message", exact: true })
    .waitFor({ state: "visible", timeout: 270000 });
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
  if (!live) {
    await page.route("**/api/health", (r) =>
      r.fulfill({ json: { ai: "configured", model: "test" } }),
    );
    await page.route("**/api/chat", async (route) => {
      submitted++;
      const answer = {
        type: "delta",
        text: "A short explanation.\n\nNext questions:\n- What can I explore next?",
      };
      const events =
        scenario === "lesson"
          ? [
              { type: "lesson", commands: commands.slice(0, 1) },
              { type: "lesson", commands: commands.slice(1) },
              answer,
              done,
            ]
          : scenario === "network"
            ? [
                answer,
                {
                  type: "error",
                  message:
                    "The teaching service could not reach OpenAI. Check its internet access, proxy or firewall settings, then try again.",
                },
              ]
            : scenario === "visual"
              ? [
                  {
                    type: "lesson",
                    commands: [
                      {
                        type: "set_tour",
                        steps: [{ ...steps[0], layers: ["missing"] }],
                      },
                    ],
                  },
                  answer,
                  done,
                ]
              : [answer];
      await route.fulfill({
        contentType: "application/x-ndjson",
        body: events.map((e) => JSON.stringify(e)).join("\n"),
      });
    });
  } else {
    page.on("response", (r) => {
      if (r.url().endsWith("/api/chat")) {
        submitted++;
        stream = r.text();
      }
    });
  }
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByRole("button", { name: "Ask AI", exact: true }).click();
  if (live && liveDepth) {
    const labels = {
      auto: "Auto",
      quick: "Quick",
      standard: "Standard",
      deep: "In-depth",
    };
    assert.ok(labels[liveDepth], "Unknown test depth");
    await panel
      .getByRole("radio", { name: labels[liveDepth], exact: true })
      .click();
  }
  const started = Date.now();
  await ask(live ? livePrompt : "Show the dated chart in two sections.");
  if (live) {
    console.log(
      `Live lesson completed in ${((Date.now() - started) / 1000).toFixed(1)}s (${liveDepth || "auto"})`,
    );
    const events = (await stream).trim().split("\n").map(JSON.parse);
    await fs.writeFile(
      "test-results/question-live-stream.ndjson",
      events.map((e) => JSON.stringify(e)).join("\n"),
    );
    assert.equal(events.at(-1).type, "done");
    assert.ok(
      events.at(-1).commands?.length,
      "The real question returned no visual lesson",
    );
    assert.ok(!events.some((e) => e.type === "error"));
  }
  const tour = page.getByRole("region", { name: "Lesson tour", exact: true });
  await tour.waitFor({ timeout: 270000 });
  assert.equal(
    await panel.locator(".message-error").count(),
    0,
    await panel.innerText(),
  );
  await page.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem("civic-learning-v2") || "{}").state
        ?.document.tour.steps.length > 0,
  );
  const state = await page.evaluate(
    () => JSON.parse(localStorage.getItem("civic-learning-v2")).state,
  );
  assert.equal(
    await page.locator(".learn-map-empty").count(),
    0,
    "The start prompt must disappear once a lesson is shown",
  );
  assert.ok(state.document.components.length || state.document.layers.length);
  check(
    live
      ? "real browser question reaches GPT and renders its tour and visuals"
      : "streamed dated chart renders its two-section tour without a map time frame",
  );
  if (live) {
    assert.ok(
      state.document.tour.steps.length >= 10,
      "Every new AI tour must have at least ten meaningful sections",
    );
    for (const step of state.document.tour.steps.slice(1)) {
      await tour.getByRole("button", { name: "Next", exact: true }).click();
      await tour
        .getByRole("heading", { name: step.title, exact: true })
        .waitFor();
    }
    check(
      "the complete tour has at least ten sections and every section can be opened",
    );
    console.log(
      `Live tour: ${state.document.tour.steps.length} sections, ${state.document.layers.length} layers, ${state.document.components.length} panels`,
    );
  }
  if (!live) {
    assert.equal(state.document.tour.steps.length, 2);
    assert.equal(state.document.mapView.year, null);
    assert.equal(state.document.intelligence.primary, "chart");
    await tour.getByRole("button", { name: "Next", exact: true }).click();
    await tour
      .getByRole("heading", { name: "Compare its values", exact: true })
      .waitFor();
    check("sections with and without entry actions can be navigated");
    for (const [name, message] of [
      ["network", "could not reach OpenAI"],
      ["visual", "part of its visual lesson could not be displayed"],
      ["truncated", "stopped before it finished"],
    ]) {
      scenario = name;
      await ask("Check the " + name + " response.");
      await panel
        .getByRole("alert")
        .last()
        .filter({ hasText: message })
        .waitFor();
      assert.equal(await panel.locator(".thinking").count(), 0);
      check(
        name +
          " failure stays visible below suggested questions and finishes loading",
      );
    }
    assert.equal(submitted, 4);
  } else {
    const events = (await stream).trim().split("\n").map(JSON.parse);
    assert.equal(events.at(-1).type, "done");
    assert.ok(!events.some((e) => e.type === "error"));
    await fs.writeFile(
      "test-results/question-live-stream.ndjson",
      events.map((e) => JSON.stringify(e)).join("\n"),
    );
  }
  assert.deepEqual(errors, []);
  check("no browser page errors");
  await page.screenshot({
    path: "test-results/questions" + (live ? "-live" : "") + ".png",
  });
} catch (e) {
  console.error(e);
  console.error((await panel.innerText().catch(() => "")).slice(-5000));
  await page
    .screenshot({ path: "test-results/questions-failed.png" })
    .catch(() => {});
  process.exitCode = 1;
} finally {
  await fs.writeFile(
    "test-results/questions" + (live ? "-live" : "") + ".json",
    JSON.stringify({ checks, errors }, null, 2),
  );
  await browser.close();
}
