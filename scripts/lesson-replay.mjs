// Replay recorded lessons in the real app and photograph every scene: a contact
// sheet for judging what the learner actually sees (no AI calls; the recorded
// answer is served to the browser).
//
// usage: node scripts/lesson-replay.mjs BASE_URL OUT_DIR LESSON.ndjson [MORE.ndjson ...] [--offline]
//   --offline   use synthetic map tiles instead of the real base map
// Writes OUT_DIR/<lesson>/scene-NN-a.png (scene start) and -b.png (last part),
// and OUT_DIR/index.html with the narration and quality measures beside them.
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";
import { mockStreetTiles, mockSatelliteTiles } from "./browser-map-fixtures.mjs";

const args = process.argv.slice(2);
const offline = args.includes("--offline");
const [base, out, ...files] = args.filter((a) => a !== "--offline");
if (!base || !out || !files.length) {
  console.error("usage: node scripts/lesson-replay.mjs BASE_URL OUT_DIR LESSON.ndjson [...]");
  process.exit(2);
}
await fs.mkdir(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_EXECUTABLE || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: true,
  timeout: 120000,
  args: ["--enable-webgl", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--renderer-process-limit=2"],
});
const escape = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const lessons = [];
try {
  for (const file of files) {
    const name = path.basename(file).replace(/\.ndjson$/, "");
    const dir = path.join(out, name);
    await fs.mkdir(dir, { recursive: true });
    const lines = (await fs.readFile(file, "utf8")).split("\n").filter((l) => l.trim());
    const events = lines.map((l) => JSON.parse(l));
    const done = events.at(-1);
    const intel = (done.commands ?? []).filter((c) => c.type === "set_intelligence").at(-1)?.intelligence;
    const sections = intel?.tour?.sections ?? [];
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(60000);
    if (offline) {
      await mockStreetTiles(page);
      await mockSatelliteTiles(page);
      await page.route("https://api.maptiler.com/**", (r) => r.abort());
    }
    await page.route("**/api/health", (r) => r.fulfill({ json: { ai: "configured", model: "recorded" } }));
    await page.route("**/api/chat", (r) =>
      r.fulfill({
        contentType: "application/x-ndjson",
        // The recording's own timing marks are not part of the protocol.
        body: events.map(({ _t, ...e }) => JSON.stringify(e)).join("\n") + "\n",
      }),
    );
    await page.goto(base, { waitUntil: "domcontentloaded", timeout: 120000 });
    await page.locator(".learn-map").waitFor();
    await page.getByRole("button", { name: "Ask AI", exact: true }).click();
    await page.getByLabel("Ask the AI teacher").fill("Replay of a recorded lesson");
    await page.getByRole("button", { name: "Send message", exact: true }).click();
    await page.locator(".tour-bar h3").waitFor({ timeout: 120000 });
    await page.getByRole("button", { name: "Close AI teacher" }).click().catch(() => {});
    const shots = [];
    for (let i = 0; i < sections.length; i++) {
      await page.waitForTimeout(3600); // camera flight and the first part's effects
      const a = `scene-${String(i + 1).padStart(2, "0")}-a.png`;
      await page.screenshot({ path: path.join(dir, a) });
      const parts = sections[i].beats?.length ?? 0;
      for (let b = 1; b < parts; b++) {
        await page.getByRole("button", { name: "Next part" }).click();
        await page.waitForTimeout(b === parts - 1 ? 3600 : 900);
      }
      let last = null;
      if (parts > 1) {
        last = `scene-${String(i + 1).padStart(2, "0")}-b.png`;
        await page.screenshot({ path: path.join(dir, last) });
      }
      shots.push({ section: sections[i], first: a, last });
      if (i < sections.length - 1) {
        const next = page.locator(".tour-actions .tour-primary");
        await next.click();
      }
    }
    lessons.push({ name, done, shots });
    await page.close();
    console.log(`${name}: ${shots.length} scenes photographed`);
  }
} finally {
  await browser.close();
}
const html = `<!doctype html><html><head><meta charset="utf-8"><title>Lesson contact sheet</title>
<style>body{font:14px/1.4 system-ui,sans-serif;background:#0d1417;color:#e4ece6;margin:24px}h1{font-size:20px}
h2{margin-top:32px}.metrics{color:#9fb4a8}.scene{display:grid;grid-template-columns:1fr 1fr 320px;gap:12px;margin:14px 0;
padding-bottom:14px;border-bottom:1px solid #253036}img{width:100%;border-radius:6px;border:1px solid #253036}
ol{margin:4px 0;padding-left:18px}.issues{color:#f0b13c}</style></head><body><h1>Lesson contact sheet</h1>
${lessons
  .map(
    (l) => `<h2>${escape(l.name)}</h2><p class="metrics">${escape(JSON.stringify(l.done.quality?.metrics ?? {}))}<br>
${escape(JSON.stringify(l.done.stats ?? {}))}</p>${
      l.done.quality?.issues?.length ? `<p class="issues">${l.done.quality.issues.map(escape).join("<br>")}</p>` : ""
    }${l.shots
      .map(
        (s, i) => `<div class="scene"><img src="${escape(l.name)}/${s.first}" alt="Scene ${i + 1} start">
${s.last ? `<img src="${escape(l.name)}/${s.last}" alt="Scene ${i + 1} end">` : "<div></div>"}
<div><strong>${i + 1}. ${escape(s.section.title)}</strong><ol>${(s.section.beats ?? [])
          .map((b) => `<li>${escape(b.text)}</li>`)
          .join("")}</ol></div></div>`,
      )
      .join("")}`,
  )
  .join("")}</body></html>`;
await fs.writeFile(path.join(out, "index.html"), html);
console.log("contact sheet:", path.join(out, "index.html"));
