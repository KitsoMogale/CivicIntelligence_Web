// Browser check of live lessons: the AI's steps appear as they happen, each scene it shows goes on the map and plays,
// and the learner can interrupt, stop and answer its questions while the session stays open. The page's fetch is
// replaced for /api/live, so the test feeds the recorded session (scripts/fixtures/live-session.ndjson, made by
// scripts/make-live-fixture.py) one event at a time and sees what the learner would. No AI calls.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright-core";
import { mockStreetTiles, mockSatelliteTiles } from "./browser-map-fixtures.mjs";

const base = process.env.TEST_BASE_URL || process.argv[2] || "http://127.0.0.1:3100";
await fs.mkdir("test-results", { recursive: true });
const events = (await fs.readFile(new URL("./fixtures/live-session.ndjson", import.meta.url), "utf8"))
  .split("\n")
  .filter((line) => line.trim())
  .map((line) => JSON.parse(line));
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
  // A live session the test controls: /api/live answers with a stream the test writes to; messages are recorded.
  await page.addInitScript(() => {
    localStorage.setItem("civic-live-mode", "on");
    const realFetch = window.fetch.bind(window);
    const live = { controller: null, started: null, sent: [] };
    window.__live = live;
    window.__push = (event) => live.controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n"));
    window.__end = () => live.controller.close();
    window.fetch = async (url, init) => {
      const path = String(url);
      if (path === "/api/live") {
        live.started = JSON.parse(init.body);
        const body = new ReadableStream({ start: (c) => void (live.controller = c) });
        return new Response(body, { headers: { "Content-Type": "application/x-ndjson" } });
      }
      if (path.startsWith("/api/live/")) {
        live.sent.push({ id: path.split("/").pop(), ...JSON.parse(init.body) });
        return Response.json({ ok: true });
      }
      return realFetch(url, init);
    };
  });
  const push = async (...items) => {
    for (const event of items) await page.evaluate((e) => window.__push(e), event);
  };
  const sent = () => page.evaluate(() => window.__live.sent);
  const [session, working, remark, step1, scene1, step2, scene2, step3, ask, waiting] = events;
  assert.deepEqual(
    events.map((e) => e.type),
    ["session", "working", "delta", "step", "lesson", "step", "lesson", "step", "ask", "waiting"],
  );

  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.locator(".learn-map").waitFor();
  await page.getByRole("button", { name: "Ask AI", exact: true }).click();
  const panel = page.locator(".assistant-panel");
  assert.equal(await panel.getByRole("checkbox", { name: "Live" }).isChecked(), true);
  await page.getByLabel("Ask the AI teacher").fill("Explain South Africa's GDP");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await page.waitForFunction(() => window.__live.controller);
  assert.equal((await page.evaluate(() => window.__live.started)).message, "Explain South Africa's GDP");

  // The AI speaks and works: its remark and its steps show as they happen; stop is on offer.
  await push(session, working, remark, step1);
  await panel.getByText("I'll start with where South Africa's output is made").waitFor();
  await panel.locator(".live-steps li", { hasText: "Drawing on the map" }).waitFor();
  await panel.getByRole("button", { name: "Stop response" }).waitFor();
  assert.equal(await panel.getByRole("checkbox", { name: "Live" }).isDisabled(), true);
  check("a live lesson starts at once: the AI's words and steps appear as they happen");

  // The first scene goes on the map and plays by itself.
  await push(scene1);
  const tour = page.locator(".tour-bar");
  await tour.getByRole("heading", { name: "Gauteng's outsized share" }).waitFor();
  // One scene so far: the bar names its chapter (with two or more it counts them).
  assert.match(await tour.locator(".tour-count").innerText(), /^Where the money is made/i);
  await tour.getByRole("button", { name: "Pause" }).waitFor();
  await panel.locator(".live-steps li", { hasText: "Scene 1 on the map" }).waitFor();
  await page.screenshot({ path: "test-results/live-scene-1.png" });
  check("a scene the AI shows goes on the map at once and plays (Watch is on)");

  // The learner interrupts while the AI works: the message goes to the running session, not a new lesson.
  const composer = page.getByLabel("Ask the AI teacher");
  assert.match(await composer.getAttribute("placeholder"), /Interrupt, ask or steer/);
  await composer.fill("why is Gauteng so rich if it has no port?");
  await composer.press("Enter");
  await page.waitForFunction(() => window.__live.sent.length === 1);
  assert.deepEqual(await sent(), [{ id: session.id, text: "why is Gauteng so rich if it has no port?" }]);
  await panel.locator(".message.user", { hasText: "why is Gauteng so rich" }).waitFor();
  check("the learner can interrupt mid-lesson; the message reaches the AI's running session");

  // The next scene arrives: a learner following along is taken to it.
  await push(step2, scene2);
  await tour.getByRole("heading", { name: "Coal power on the Highveld" }).waitFor();
  assert.match(await tour.locator(".tour-count").innerText(), /\b2 of 2$/i);
  // The steps after the learner's message start a new reply under it.
  await panel.locator(".message.assistant").last().locator(".live-steps li", { hasText: "Scene 2 on the map" }).waitFor();
  check("each new scene takes a learner who is following along to it");

  // Stop: sent to the session, and shown as a step.
  await panel.getByRole("button", { name: "Stop response" }).click();
  await page.waitForFunction(() => window.__live.sent.length === 2);
  assert.deepEqual((await sent())[1], { id: session.id, stop: true });
  await push({ type: "stopped" });
  await panel.locator(".live-steps li", { hasText: "Stopped" }).waitFor();
  check("stop reaches the AI at once and the panel says it stopped");

  // The AI asks where next: options to click, and the session waits for the answer.
  await push(step3, ask, waiting);
  const options = panel.getByLabel("Where next?");
  await options.getByRole("button", { name: "Load-shedding and growth" }).waitFor();
  await panel.getByRole("button", { name: "Send message" }).waitFor();
  await options.getByRole("button", { name: "Load-shedding and growth" }).click();
  await page.waitForFunction(() => window.__live.sent.length === 3);
  assert.deepEqual((await sent())[2], { id: session.id, text: "Load-shedding and growth" });
  assert.equal(await panel.getByLabel("Where next?").count(), 0);
  check("the AI's question offers options; a click answers it in the same session");

  // The session ends: the lesson stays, and Live can be switched off again.
  await page.evaluate(() => window.__end());
  await page.waitForFunction(() => !document.querySelector(".live-toggle input")?.disabled);
  assert.match(await tour.locator(".tour-count").innerText(), /\b2 of 2$/i);
  // Back steps through the scene's parts, then to the scene before.
  const first = tour.getByRole("heading", { name: "Gauteng's outsized share" });
  for (let i = 0; i < 6 && !(await first.isVisible()); i++) {
    await tour.getByRole("button", { name: "Back" }).click();
    await page.waitForTimeout(400);
  }
  await first.waitFor();
  assert.equal(await panel.locator(".thinking").count(), 0, "no spinner once the AI is waiting");
  check("after the session the scenes stay a lesson: Back replays them without the AI");

  assert.deepEqual(errors, []);
  console.log(`\n${checks.length} checks passed`);
} catch (error) {
  if (page) await page.screenshot({ path: "test-results/live-failure.png" }).catch(() => {});
  console.error(error);
  if (errors.length) console.error("Page errors:", errors);
  process.exitCode = 1;
} finally {
  await browser.close();
}
