// Browser check of the map-first Learn view with a simulated AI teacher (no paid AI calls).
// The main lesson is shaped like the storyboard lessons the AI sends: chapters of
// parts, each narrated paragraph by paragraph in the reading panel, with the map
// actions each paragraph runs. A second lesson uses the older step tour and the
// map style kit (palettes, years, marks, a map task, a compare swipe).
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright-core";
import {
  mockStreetTiles,
  mockSatelliteTiles,
} from "./browser-map-fixtures.mjs";
const base =
  process.env.TEST_BASE_URL || process.argv[2] || "http://127.0.0.1:3100";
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
const census = {
  title: "Test census",
  url: "https://example.org/census",
  date: "2022",
};
const osm = {
  title: "Test OSM place",
  url: "https://www.openstreetmap.org/node/1",
  date: null,
};
const text = "Illustrative browser test, not real country data.";
const people = {
  id: "people",
  kind: "areas",
  title: "People per province",
  style: "heat",
  unit: "people",
  areas: [
    {
      id: "za-gauteng",
      label: "Gauteng",
      detail: "Most people.",
      value: 15,
      category: "",
    },
    {
      id: "za-western-cape",
      label: "Western Cape",
      detail: "",
      value: 7,
      category: "",
    },
    {
      id: "za-northern-cape",
      label: "Northern Cape",
      detail: "",
      value: 1,
      category: "",
    },
  ],
  sources: [census],
  asOf: "Test fixture",
};
const cities = {
  id: "cities",
  kind: "places",
  title: "Big cities",
  unit: "",
  places: [
    {
      id: "joburg",
      label: "Johannesburg",
      detail: text,
      longitude: 28.04,
      latitude: -26.2,
      precision: "approximate",
      category: "city",
      value: null,
      sourceUrl: osm.url,
    },
    {
      id: "cpt",
      label: "Cape Town",
      detail: text,
      longitude: 18.42,
      latitude: -33.92,
      precision: "approximate",
      category: "port",
      value: null,
      sourceUrl: osm.url,
    },
  ],
  sources: [osm],
  asOf: null,
};
const links = {
  id: "trade",
  kind: "links",
  title: "Goods move",
  unit: "",
  links: [
    {
      id: "road",
      from: "joburg",
      to: "cpt",
      label: "Freight",
      detail: text,
      value: null,
      physical: false,
      via: [],
      directed: false,
    },
  ],
  sources: [census],
  asOf: null,
};
const notes = {
  id: "ideas",
  kind: "notes",
  title: "Key ideas",
  notes: [
    {
      id: "hub",
      anchor: "za-gauteng",
      title: "Economic hub",
      text: "Most jobs are here in this test.",
    },
  ],
  sources: [],
  asOf: null,
};
const panel = {
  id: "levels",
  kind: "hierarchy",
  title: "Levels of government",
  text,
  nodes: [
    {
      id: "national",
      label: "National government",
      detail: "Makes national laws.",
      mapRef: "joburg",
    },
    {
      id: "province",
      label: "Provinces",
      detail: "Run provincial services.",
      mapRef: "za-gauteng",
    },
  ],
  edges: [{ id: "e1", source: "national", target: "province", label: "" }],
  series: [],
  chartType: "bar",
  events: [],
  columns: [],
  rows: [],
  sources: [census],
  asOf: "Test fixture",
  highlighted: [],
  collapsed: [],
};
const facts = {
  ...panel,
  id: "facts",
  kind: "table",
  title: "Key facts",
  nodes: [],
  edges: [],
  columns: ["Fact", "Value"],
  rows: [{ id: "capital", cells: ["Capital", "Pretoria"], mapRef: "" }],
};

// ------------------------------------------- A storyboard lesson, built by hand
// The same shape as the scene compiler's output (backend/patterns.py): each part
// is a tour step plus a section whose paragraphs (beats) run map actions.
const camera = (targets, scale) => ({
  targets,
  bounds: null,
  center: null,
  zoom: null,
  scale,
  bearing: 0,
  pitch: 0,
  basemap: "keep",
  durationMs: 0,
});
const navigate = (targets, scale = "region") => ({
  operation: "map.navigate",
  args: { camera: camera(targets, scale) },
});
const clear = () => ({ operation: "map.teach.clearTemporary", args: {} });
const highlight = (targets) => ({
  operation: "map.teach.highlight",
  args: { targets, componentId: null },
});
const card = (target, title, body) => ({
  operation: "map.teach.annotate",
  args: {
    annotations: [
      {
        kind: "note",
        target,
        to: "",
        text: body,
        color: "auto",
        title,
        figure: "",
        category: "fact",
      },
    ],
  },
});
/** One part: its paragraphs are [text, ...map actions]. */
function part({
  id,
  chapter,
  title,
  layers,
  panelId = null,
  fit,
  scale = "country",
  points = [],
  recap = false,
  detail = "",
  callouts = [],
  rings = [],
  paragraphs,
}) {
  const teachingActions = [];
  const beats = paragraphs.map(([body, ...actions], i) => ({
    text: body,
    actions: actions.map((a) => {
      const action = {
        id: `${id}-a${teachingActions.length + 1}`,
        trigger: i ? "onNext" : "onEnter",
        targetId: null,
        ...a,
      };
      teachingActions.push(action);
      return action.id;
    }),
    // Short, so Watch moves on quickly in this test.
    durationMs: 1200,
  }));
  const narration = paragraphs.map(([body]) => body).join(" ");
  return {
    step: {
      id,
      chapter,
      title,
      text: narration,
      goal: title,
      detail,
      sources: [census],
      points,
      recap,
      layers,
      focus: [],
      fit,
      panel: panelId,
      callouts,
      spotlight: [],
      marks: [],
      basemap: "keep",
      scale,
    },
    section: {
      id,
      title,
      objective: title,
      explanation: narration,
      detail,
      sourceRefs: [census],
      chapter,
      points,
      recap,
      scene: {
        id: "scene-" + id,
        camera: camera(fit, scale),
        layers,
        panelId,
        primary: "map",
        selection: { source: null, element: null },
        filters: [],
        hiddenCategories: [],
        highlights: [],
        spotlight: [],
        annotations: rings,
        year: "",
        layerStyles: [],
        componentHighlights: null,
        comparison: null,
      },
      teachingActions,
      interactions: [],
      beats,
    },
  };
}
const lesson = (title, parts) => [
  {
    type: "set_intelligence",
    intelligence: {
      version: 1,
      registry: { features: [], datasets: [], networks: [] },
      tour: {
        version: 1,
        id: title.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        title,
        sections: parts.map((p) => p.section),
      },
      filters: [],
      isolated: [],
      layerGroups: [],
      bookmarks: [],
      detailLevel: "overview",
      primary: "map",
    },
  },
  { type: "set_tour", steps: parts.map((p) => p.step) },
];
const draw = (layers, components) => [
  ...layers.map((layer) => ({ type: "set_layer", layer })),
  ...components.map((component) => ({ type: "upsert_component", component })),
];
// Two chapters of two parts each.
const peopleLesson = [
  ...draw([people, cities, links, notes], [panel, facts]),
  ...lesson("Where people live", [
    part({
      id: "s1",
      chapter: "Where people live",
      title: "People by province",
      layers: ["people"],
      fit: ["ZA"],
      points: ["Gauteng: 15 people", "Western Cape: 7", "Northern Cape: 1"],
      paragraphs: [
        [
          "Shading shows how many people live in each province.",
          navigate(["ZA"], "country"),
        ],
        [
          "Gauteng, the smallest province, has the most people.",
          clear(),
          highlight(["za-gauteng"]),
          card("za-gauteng", "Crowded Gauteng", "15 people in this test."),
        ],
        [
          "The Northern Cape is the largest province and has the fewest.",
          clear(),
          highlight(["za-northern-cape"]),
        ],
      ],
    }),
    part({
      id: "s2",
      chapter: "Where people live",
      title: "Two big cities",
      layers: ["people", "cities", "trade"],
      panelId: "levels",
      fit: ["joburg", "cpt"],
      callouts: [
        {
          anchor: "joburg",
          title: "Johannesburg",
          text: "Inland hub in this test.",
        },
        {
          anchor: "za-western-cape",
          title: "Western Cape",
          text: "Coastal province.",
        },
      ],
      rings: [
        {
          kind: "circle",
          target: "za-gauteng",
          to: "",
          text: "Economic hub",
          color: "auto",
        },
      ],
      paragraphs: [
        ["Johannesburg is the inland economic hub.", navigate(["joburg"])],
        [
          "Cape Town is the main port, far to the south-west.",
          navigate(["joburg", "cpt"], "country"),
        ],
      ],
    }),
    part({
      id: "s3",
      chapter: "Why it matters",
      title: "Why it matters",
      layers: ["people", "cities", "trade", "ideas"],
      panelId: "facts",
      fit: ["za-gauteng"],
      scale: "auto",
      detail: "A longer explanation for this test.",
      paragraphs: [
        [
          "Most jobs are in Gauteng, so people move there.",
          navigate(["za-gauteng"]),
        ],
        ["That keeps the hub growing.", highlight(["za-gauteng"])],
      ],
    }),
    part({
      id: "s4",
      chapter: "Why it matters",
      title: "In short",
      layers: ["people", "cities"],
      fit: ["ZA"],
      recap: true,
      points: ["People cluster where the jobs are", "Cape Town is the port"],
      paragraphs: [
        ["People cluster where the jobs are.", navigate(["ZA"], "country")],
      ],
    }),
  ]),
];
// "Go deeper" makes a new, focused lesson, which replaces the one on the map.
const deeperLesson = [
  { type: "clear_board" },
  ...draw([people, cities, links], [panel]),
  ...lesson("Inside Johannesburg", [
    part({
      id: "d1",
      chapter: "Inside Johannesburg",
      title: "Where the jobs are",
      layers: ["people", "cities"],
      panelId: "levels",
      fit: ["joburg"],
      scale: "region",
      paragraphs: [
        ["Johannesburg grew on gold mining.", navigate(["joburg"])],
        [
          "Today finance and services employ the most people.",
          card("joburg", "Jobs", "Services lead in this test."),
        ],
      ],
    }),
    part({
      id: "d2",
      chapter: "Inside Johannesburg",
      title: "Goods to the coast",
      layers: ["people", "cities", "trade"],
      fit: ["joburg", "cpt"],
      paragraphs: [
        [
          "Freight runs from Johannesburg to Cape Town.",
          navigate(["joburg", "cpt"], "country"),
        ],
      ],
    }),
  ]),
];

// ------------------------------- An older step tour that uses the style kit
// Palettes, years, outlines, icons, rings, animated arcs, stat and photo cards,
// measure/cross/pulse marks, a map task and new panels.
const steps = [
  {
    id: "t0",
    title: "Where people live",
    text: "Shading shows people.",
    layers: ["people"],
    focus: [],
    fit: ["ZA"],
    panel: null,
    points: [],
    callouts: [],
    spotlight: [],
    basemap: "keep",
    scale: "auto",
  },
];
const gauteng = people.areas[0],
  westernCape = people.areas[1],
  northernCape = people.areas[2];
const toolsLesson = [
  { type: "clear_board" },
  {
    type: "set_layer",
    layer: {
      ...people,
      id: "growth",
      title: "People by province",
      palette: "greens",
      asOf: "2022",
      frames: [
        {
          label: "2011",
          values: [
            { id: gauteng.id, value: 12 },
            { id: westernCape.id, value: 6 },
            { id: northernCape.id, value: 1 },
          ],
        },
      ],
    },
  },
  {
    type: "set_layer",
    layer: {
      id: "border",
      kind: "areas",
      title: "Disputed line",
      style: "outline",
      unit: "",
      dash: "dashed",
      hatched: [northernCape.id],
      areas: [{ ...northernCape, value: null }],
      sources: [census],
      asOf: null,
    },
  },
  {
    type: "set_layer",
    layer: {
      ...cities,
      id: "assets",
      title: "Ports and power",
      display: "icons",
      places: [
        { ...cities.places[0], category: "power" },
        { ...cities.places[1], category: "port" },
      ],
    },
  },
  {
    type: "set_layer",
    layer: {
      id: "bands",
      kind: "zones",
      title: "Distance bands",
      unit: "",
      style: "rings",
      zones: [100, 300].map((km) => ({
        id: "r" + km,
        anchor: "joburg",
        radiusKm: km,
        label: km === 100 ? "Commuter belt" : "Day trip",
        detail: "",
        value: null,
      })),
      sources: [],
      asOf: null,
    },
  },
  {
    type: "set_layer",
    layer: {
      ...links,
      id: "flows",
      title: "Flows",
      curved: true,
      animated: true,
      links: [{ ...links.links[0], id: "flow", directed: true }],
    },
  },
  {
    type: "set_layer",
    layer: {
      id: "railway",
      kind: "shapes",
      title: "Railway line",
      unit: "",
      shapes: [
        {
          id: "line",
          label: "Test railway",
          detail: text,
          value: null,
          ref: "shape-1",
          geometry: {
            type: "LineString",
            coordinates: [
              [28.04, -26.2],
              [26.2, -29.1],
              [22.5, -32.3],
              [18.42, -33.92],
            ],
          },
        },
      ],
      sources: [osm],
      asOf: null,
    },
  },
  {
    type: "set_layer",
    layer: {
      id: "cards",
      kind: "notes",
      title: "Figures",
      notes: [
        {
          id: "stat",
          anchor: gauteng.id,
          title: "Gauteng",
          text: "Most people in this test.",
          kind: "stat",
          figure: "15 M people",
          trend: "up",
        },
        {
          id: "view",
          anchor: "cpt",
          title: "The harbour",
          text: "A test photo card.",
          kind: "photo",
          image:
            "https://upload.wikimedia.org/wikipedia/commons/thumb/test/480px-Test.png",
          credit: "Test author · CC BY 4.0 · Wikimedia Commons",
        },
      ],
      sources: [],
      asOf: null,
    },
  },
  {
    type: "upsert_component",
    component: {
      ...facts,
      id: "figures",
      kind: "stats",
      title: "Key figures",
      rows: [{ id: "pop", cells: ["People", "62 M", "2022"], mapRef: "" }],
    },
  },
  {
    type: "upsert_component",
    component: {
      ...facts,
      id: "check",
      kind: "quiz",
      title: "Check yourself",
      columns: [],
      rows: [],
      questions: [
        {
          id: "q1",
          question: "Which province has the most people?",
          options: ["Gauteng", "Northern Cape"],
          answer: 0,
          explain: "Gauteng is the economic hub in this test.",
          mapRef: gauteng.id,
        },
      ],
    },
  },
  {
    type: "set_tour",
    steps: [
      {
        ...steps[0],
        id: "t1",
        title: "Growth since 2011",
        layers: [
          "growth",
          "border",
          "assets",
          "bands",
          "flows",
          "cards",
          "railway",
        ],
        panel: "figures",
        year: "2011",
        basemap: "plain",
        view: "tilted",
        reveal: true,
        marks: [
          {
            kind: "measure",
            target: "joburg",
            to: "cpt",
            text: "Road",
            color: "blue",
          },
          {
            kind: "cross",
            target: "cpt",
            to: "",
            text: "Old port",
            color: "bad",
          },
          {
            kind: "pulse",
            target: "joburg",
            to: "",
            text: "Hub",
            color: "auto",
          },
        ],
        task: {
          prompt: "Click the province with the most people",
          answers: [gauteng.id],
          explain: "Gauteng has the most people.",
        },
      },
      {
        ...steps[0],
        id: "t2",
        title: "Then and now",
        layers: ["growth"],
        compare: {
          left: "growth",
          right: "growth",
          leftYear: "2011",
          rightYear: "",
        },
        baseLabels: "few",
        marks: [
          { kind: "size", target: "ZA", to: "cpt", text: "South Africa" },
        ],
      },
    ],
  },
];

const checks = [],
  errors = [];
const check = (label) => {
  checks.push(label);
  console.log("PASS " + label);
};
let mode = "initial",
  pending;
const asked = [];
const depths = [];
let activePage;
try {
  const page = await browser.newPage({
    viewport: { width: 1500, height: 1000 },
    reducedMotion: "reduce",
  });
  activePage = page;
  page.setDefaultTimeout(90000);
  page.on("pageerror", (error) => errors.push(error.message.split("?")[0]));
  await mockStreetTiles(page);
  await mockSatelliteTiles(page);
  // Keep tests offline and off the MapTiler quota: the map falls back to OpenStreetMap.
  await page.route("https://api.maptiler.com/**", (route) => route.abort());
  await page.route("https://demotiles.maplibre.org/**", (route) =>
    route.abort(),
  );
  // A tiny image stands in for the Wikimedia Commons photo.
  await page.route("https://upload.wikimedia.org/**", (route) =>
    route.fulfill({
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      ),
    }),
  );
  await page.route("**/api/health", (route) =>
    route.fulfill({ json: { ai: "configured", model: "gpt-6-luna" } }),
  );
  await page.route("**/api/chat", async (route) => {
    const request = route.request().postDataJSON();
    asked.push(request.message);
    depths.push(request.context.depth);
    if (mode === "slow")
      await new Promise((resolve) => {
        pending = resolve;
      });
    const commands =
      {
        initial: peopleLesson,
        slow: [
          {
            type: "highlight_elements",
            componentId: "levels",
            ids: ["province"],
          },
        ],
        tools: toolsLesson,
        deeper: deeperLesson,
      }[mode] ?? [];
    const reply =
      "People cluster in Gauteng [1].\n\nNext questions:\n- Why is Gauteng so busy?\n- How do provinces work?";
    const events = [
      { type: "delta", text: reply },
      // Like the real service: the map draws each part first, then the answer ends.
      ...(commands.length ? [{ type: "lesson", commands }] : []),
      {
        type: "done",
        actions: [],
        sourceIds: [],
        commands,
        revision: request.revision,
        sources: [census],
        citations: [{ ...census, start: 26, end: 29 }],
        engine: "gpt-6-luna",
      },
    ];
    await route.fulfill({
      contentType: "application/x-ndjson",
      body: events.map((e) => JSON.stringify(e)).join("\n") + "\n",
    });
  });
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.locator(".learn-map").waitFor();
  assert.equal(await page.locator(".assistant-panel:not([hidden])").count(), 0);
  await page.getByRole("button", { name: "Ask AI", exact: true }).click();
  await page.getByRole("button", { name: "Map tour", exact: true }).waitFor();
  check(
    "Learn opens on the map; the AI icon opens the teacher with starter lessons",
  );

  const tour = page.locator(".tour-bar");
  const button = (name) => tour.getByRole("button", { name, exact: true });
  const next = () => tour.locator(".tour-actions .tour-primary").click();
  /** Where the reading panel is: "Chapter 1 of 2: Where people live · 1 of 4". */
  const at = (position) =>
    tour.locator(".tour-count", { hasText: position }).waitFor();
  const heading = (title) => tour.getByRole("heading", { name: title });
  const paragraphs = tour.locator(".tour-beats li");
  const legend = page.locator(".layer-legend");
  // A storyboard part starts with the legend folded, so the map shows.
  const openLegend = async () => {
    await legend.waitFor();
    if (await legend.evaluate((el) => el.classList.contains("closed")))
      await legend.getByRole("button", { name: /On this map/ }).click();
  };

  await page.getByLabel("Ask the AI teacher").fill("Where do people live?");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await heading("People by province").waitFor();
  await at("Chapter 1 of 2: Where people live · 1 of 4");
  // Like subtitles: only the paragraphs reached so far are shown.
  await tour.getByText("Part 1 of 3").waitFor();
  assert.equal(await paragraphs.count(), 1);
  assert.equal(
    await tour.locator(".tour-beats li.current").innerText(),
    "Shading shows how many people live in each province.",
  );
  // The progress bar marks where the second chapter starts.
  assert.equal(
    await tour.locator(".tour-progress button.chapter-start").count(),
    1,
  );
  await openLegend();
  await legend.getByText("People per province").waitFor();
  // Panels follow the reading: a part docks its own panel, and the others
  // wait behind More visuals. This part has none of its own.
  assert.equal(await page.locator(".dock-panel").count(), 0);
  await page.getByRole("button", { name: "More visuals (2)" }).click();
  await page.locator(".dock-panel", { hasText: "Key facts" }).waitFor();
  assert.equal(await page.locator(".dock-panel").count(), 2);
  await page.getByRole("button", { name: "Hide other visuals" }).click();
  await page.locator(".dock-panel").first().waitFor({ state: "detached" });
  await page
    .locator('.inline-citation[href="https://example.org/census"]')
    .waitFor();
  await page
    .getByRole("button", { name: "Why is Gauteng so busy?", exact: true })
    .waitFor();
  check(
    "an AI lesson draws map layers, keeps its panels behind More visuals, opens on chapter 1 of 2 and offers next questions",
  );

  await button("Next part").click();
  await tour.getByText("Part 2 of 3").waitFor();
  assert.equal(await paragraphs.count(), 2);
  assert.equal(await tour.locator(".tour-beats li.done").count(), 1);
  const crowded = page.locator(".map-note.paragraph-note", {
    hasText: "Crowded Gauteng",
  });
  await crowded.waitFor();
  await next();
  await tour.getByText("Part 3 of 3").waitFor();
  assert.equal(await paragraphs.count(), 3);
  // Each paragraph clears the last one's card.
  await crowded.waitFor({ state: "detached" });
  await paragraphs.first().getByRole("button").click();
  await tour.getByText("Part 1 of 3").waitFor();
  assert.equal(await paragraphs.count(), 1);
  assert.ok(await button("Previous part").isDisabled());
  check(
    "the reading panel shows a part's paragraphs one at a time, each with its own map card, and returns to an earlier one",
  );

  assert.equal(await tour.locator(".tour-points").count(), 0);
  await button("Extra facts").click();
  await tour
    .locator(".tour-points li", { hasText: "Gauteng: 15 people" })
    .waitFor();
  await button("Hide extra facts").click();
  assert.equal(await tour.locator(".tour-points").count(), 0);
  await tour.getByText("Sources for this section (1)").click();
  await tour.getByRole("link", { name: /Test census/ }).waitFor();
  check("a part's extra facts and sources are one click away");

  // Next goes through the rest of the paragraphs, then on to the next part.
  await next();
  await next();
  await tour.getByText("Part 3 of 3").waitFor();
  await next();
  await heading("Two big cities").waitFor();
  await at("Chapter 1 of 2: Where people live · 2 of 4");
  await tour.getByText("Part 1 of 2").waitFor();
  await page
    .locator(".dock-panel.active", { hasText: "Levels of government" })
    .waitFor();
  assert.equal(await page.locator(".dock-panel").count(), 1);
  await page.getByRole("button", { name: "More visuals (1)" }).waitFor();
  await page.locator(".map-callout", { hasText: "Western Cape" }).waitFor();
  assert.equal(await page.locator(".map-callout").count(), 2);
  await page.locator(".map-ring", { hasText: "Economic hub" }).waitFor();
  await tour
    .locator(".tour-callouts button", { hasText: "Johannesburg" })
    .click();
  // Back from a part's first paragraph returns to the part before.
  await button("Back").click();
  await heading("People by province").waitFor();
  // Arrow keys move between parts.
  await page.keyboard.press("ArrowRight");
  await heading("Two big cities").waitFor();
  check(
    "Next and Back step through the paragraphs and on to other parts, with their callouts, rings and panels",
  );

  await button("Lesson contents").click();
  const contents = tour.locator(".tour-contents");
  await contents.getByText("1. Where people live").waitFor();
  await contents.getByText("2. Why it matters").waitFor();
  assert.equal(await contents.locator("li").count(), 4);
  assert.match(
    await contents.locator('[aria-current="step"]').innerText(),
    /Two big cities/,
  );
  await contents.getByRole("button", { name: "3 Why it matters" }).click();
  await heading("Why it matters").waitFor();
  await at("Chapter 2 of 2: Why it matters · 3 of 4");
  assert.equal(await contents.count(), 0);
  await button("Read more").click();
  await tour.getByText("A longer explanation for this test.").waitFor();
  await button("Show less").click();
  check(
    "the contents list groups parts by chapter and jumps to any part; Read more opens the longer explanation",
  );

  await page.locator(".map-note", { hasText: "Economic hub" }).click();
  const inspector = page.locator(".map-inspector");
  await inspector.getByRole("heading", { name: "Economic hub" }).waitFor();
  check("explanation cards pinned to the map open their details");

  await next();
  await tour.getByText("Part 2 of 2").waitFor();
  await next();
  await heading("In short").waitFor();
  // A recap shows its points without asking.
  await tour
    .locator(".tour-points li", {
      hasText: "People cluster where the jobs are",
    })
    .waitFor();
  assert.equal(
    await tour.locator(".tour-actions .tour-primary").innerText(),
    "Finish",
  );
  await next();
  await tour.getByText("Showing everything").waitFor();
  await tour.getByRole("button", { name: "Start tour (4 steps)" }).click();
  await heading("People by province").waitFor();
  await at("Chapter 1 of 2: Where people live · 1 of 4");
  await button("Show everything").click();
  await tour.getByText("Showing everything").waitFor();
  await tour.getByRole("button", { name: /Start tour/ }).click();
  check(
    "the last part recaps its points; Finish and Show everything show the whole lesson, and Start tour begins again",
  );

  await tour.getByText("Part 1 of 3").waitFor();
  await button("Watch").click();
  // Watch reads on by itself, through this part's paragraphs and into the next
  // part. Each paragraph shows for a moment only, so wait for the outcome.
  await page.waitForFunction(
    () =>
      !/ 1 of 4$/.test(
        document.querySelector(".tour-bar .tour-count")?.textContent ?? "",
      ),
    null,
    { timeout: 30000, polling: 100 },
  );
  await button("Pause").click();
  await button("Watch").waitFor();
  const position = async () => [
    await tour.locator(".tour-count").textContent(),
    await tour.locator(".beat-controls span").textContent(),
  ];
  const paused = await position();
  await page.waitForTimeout(4000);
  assert.deepEqual(await position(), paused);
  assert.ok(
    await tour.getByRole("checkbox", { name: "Read aloud" }).isVisible(),
  );
  check(
    "Watch reads the paragraphs and moves on to the next part by itself; Read aloud is offered",
  );

  await button("Make the tour bar smaller").click();
  assert.ok(await tour.locator(".tour-body").isHidden());
  assert.ok(await tour.locator("h3").isVisible());
  await button("Show the step text").click();
  await tour.locator(".tour-body").waitFor();
  check("the reading panel shrinks to its title, so more of the map shows");

  await button("Show everything").click();
  await openLegend();
  await legend.getByRole("checkbox", { name: "Big cities" }).uncheck();
  assert.equal(
    await legend.getByRole("checkbox", { name: "Big cities" }).isChecked(),
    false,
  );
  await legend.getByRole("checkbox", { name: "Big cities" }).check();
  check("the learner can switch layers off and on");

  const levels = page.locator(".dock-panel", {
    hasText: "Levels of government",
  });
  await levels.locator('.react-flow__node[data-id="province"]').click();
  await levels
    .locator(".panel-item")
    .getByText("Run provincial services.")
    .waitFor();
  await levels.getByRole("button", { name: /Show Gauteng on map/ }).click();
  check("a panel item linked to the map shows its place on the map");

  await page.getByRole("button", { name: "Full view of Key facts" }).click();
  await page
    .getByRole("dialog", { name: "Key facts" })
    .getByText("Pretoria")
    .waitFor();
  await page.keyboard.press("Escape");
  assert.equal(
    await page.getByRole("dialog", { name: "Key facts" }).count(),
    0,
  );
  check("a docked panel opens in full view and closes with Escape");

  mode = "followup";
  await page.locator(".map-note", { hasText: "Economic hub" }).click();
  await inspector.getByRole("button", { name: "Ask AI about this" }).click();
  await page.waitForFunction(
    () => document.querySelectorAll(".message.user").length === 2,
  );
  assert.match(asked.at(-1), /Economic hub/);
  check("Ask AI about this sends the selected map item to the teacher");

  mode = "slow";
  await page.getByLabel("Ask the AI teacher").fill("Highlight provinces");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await tour.getByRole("button", { name: /Start tour/ }).click();
  await tour.getByText("Part 1 of 3").waitFor();
  await next();
  assert.ok(pending);
  pending();
  await page.locator(".message.assistant .action-receipt").nth(1).waitFor();
  await tour.getByText("Part 2 of 3").waitFor();
  await heading("People by province").waitFor();
  check("reading on while the AI answers keeps both the place and the answer");
  assert.ok(depths.length >= 3);
  assert.ok(depths.every((depth) => depth === "deep"));
  check("every question asks for an in-depth lesson");

  mode = "deeper";
  await next();
  await next();
  await heading("Two big cities").waitFor();
  await button("Go deeper").click();
  await heading("Where the jobs are").waitFor();
  assert.match(asked.at(-1), /^Go deeper on step 2, "Two big cities"/);
  // One chapter: the position needs no chapter count.
  await at("Inside Johannesburg · 1 of 2");
  await tour.getByText("Part 1 of 2").waitFor();
  assert.equal(await button("Lesson contents").count(), 0);
  await next();
  await page.locator(".map-note.paragraph-note", { hasText: "Jobs" }).waitFor();
  check("Go deeper asks about the current part and opens the focused lesson");

  await page.getByRole("button", { name: "Clear lesson" }).click();
  await page.locator(".learn-map-empty").waitFor();
  await page.getByRole("button", { name: "Undo lesson change" }).click();
  await heading("Where the jobs are").waitFor();
  check("clearing the lesson can be undone");
  // A streamed lesson is still a single undo step.
  assert.ok(
    !(await page
      .getByRole("button", { name: "Undo lesson change" })
      .isDisabled()),
  );

  await page.screenshot({ path: "test-results/teaching-desktop.png" });
  await page.reload();
  await heading("Where the jobs are").waitFor();
  await openLegend();
  await legend.getByText("People per province").waitFor();
  assert.equal(await page.locator(".dock-panel").count(), 1);
  check("the lesson persists after reload");

  mode = "tools";
  if (!(await page.getByLabel("Ask the AI teacher").isVisible()))
    await page.getByRole("button", { name: "Ask AI", exact: true }).click();
  await page.getByLabel("Ask the AI teacher").fill("Show me the new tools");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await heading("Growth since 2011").waitFor();
  await openLegend();
  // The step shows 2011; the slider moves to the latest figures.
  await legend.locator(".legend-frames strong", { hasText: "2011" }).waitFor();
  await legend
    .getByRole("slider", { name: /Period for People by province/ })
    .press("End");
  await legend.locator(".legend-frames strong", { hasText: "2022" }).waitFor();
  assert.ok((await legend.locator(".legend-row .icon").count()) >= 2);
  await legend.locator(".swatch.hatch").first().waitFor();
  const port = legend.getByRole("button", { name: "port", exact: true });
  await port.click();
  assert.equal(await port.getAttribute("aria-pressed"), "false");
  await port.click();
  check(
    "palettes, years, outlines, hatching and category icons have a matching legend the learner can use",
  );
  await page.locator(".map-cross", { hasText: "Old port" }).waitFor();
  await page.locator(".map-pulse", { hasText: "Hub" }).waitFor();
  await page.locator(".map-note .figure", { hasText: "15 M people" }).waitFor();
  assert.equal(
    await page.locator(".learn-map").getAttribute("data-base"),
    "plain",
  );
  check(
    "stat cards, cross and pulse marks and the plain base map appear on the map",
  );
  const task = page.locator(".tour-task");
  await task.getByText("Click the province with the most people").waitFor();
  await task.getByRole("button", { name: "Show me" }).click();
  await task.getByText("Gauteng has the most people.").waitFor();
  check("a tour step can ask the learner to find the answer on the map");
  // Zoomed in, a small overview map shows where the view sits in the country.
  await page
    .locator(".locator-inset figcaption", { hasText: "South Africa" })
    .waitFor();
  await legend.getByText("Source-mapped route").waitFor();
  await page.locator(".map-note img").first().waitFor();
  await page.locator(".map-note em", { hasText: "Test author" }).waitFor();
  // Cards keep out from under the overview map.
  const covered = await page.evaluate(() => {
    const box = document
      .querySelector(".locator-inset")
      .getBoundingClientRect();
    return [...document.querySelectorAll(".map-note")]
      .filter((note) => {
        const r = note.getBoundingClientRect();
        return (
          r.width > 0 &&
          r.left < box.right &&
          box.left < r.right &&
          r.top < box.bottom &&
          box.top < r.bottom
        );
      })
      .map((note) => note.textContent);
  });
  assert.deepEqual(covered, []);
  check(
    "real routes, photo cards and the overview map show on the map, and no card sits under the overview map",
  );
  await page
    .locator(".dock-panel", { hasText: "Key figures" })
    .getByText("62 M")
    .waitFor();
  // The quiz is not this step's panel, so it waits behind More visuals.
  await page.getByRole("button", { name: "More visuals (1)" }).click();
  const quiz = page.locator(".dock-panel", { hasText: "Check yourself" });
  await quiz.getByRole("button", { name: "Gauteng", exact: true }).click();
  await quiz.getByText(/Right\. Gauteng is the economic hub/).waitFor();
  await quiz.getByText("1 of 1 right.").waitFor();
  check(
    "the step's key figures dock beside the map; the quiz opens from More visuals",
  );
  await next();
  const swipe = page.getByRole("slider", { name: /Compare 2011 and 2022/ });
  await swipe.waitFor();
  assert.equal(await swipe.getAttribute("aria-valuenow"), "50");
  await swipe.press("ArrowRight");
  assert.equal(await swipe.getAttribute("aria-valuenow"), "55");
  await page.locator(".compare-labels span", { hasText: "2011" }).waitFor();
  check("a compare swipe shows two years side by side");
  await page.screenshot({ path: "test-results/teaching-tools.png" });

  await page.setViewportSize({ width: 390, height: 844 });
  await tour.waitFor();
  assert.ok(await page.locator(".learn-toolbar").isVisible());
  await page.screenshot({ path: "test-results/teaching-mobile.png" });
  check("the map, the reading panel and the tools remain usable on a phone");
  assert.deepEqual(errors, []);
  await fs.writeFile(
    "test-results/teaching-results.json",
    JSON.stringify({ checks, errors }, null, 2),
  );
} catch (error) {
  if (activePage)
    await activePage
      .screenshot({ path: "test-results/teaching-failure.png" })
      .catch(() => {});
  await fs.writeFile(
    "test-results/teaching-failure.json",
    JSON.stringify(
      { checks, error: String(error).split("?")[0], errors },
      null,
      2,
    ),
  );
  throw error;
} finally {
  await browser.close();
}
