// Check a saved lesson document against the browser's own rules.
// usage: npx tsx scripts/validate-lesson.ts LESSON.json
import { readFileSync } from "node:fs";
import { validateTeachingDocument } from "../lib/teaching";
import { validateSceneReferences } from "../lib/tour-runtime";

const doc = JSON.parse(readFileSync(process.argv[2], "utf8"));
const parsed = validateTeachingDocument(doc);
validateSceneReferences(parsed);
const sections = parsed.intelligence?.tour?.sections ?? [];
console.log(
  `valid: ${parsed.layers.length} layers, ${parsed.components.length} panels, ${sections.length} sections, beats ${sections
    .map((s) => s.beats?.length ?? 0)
    .join("/")}`,
);
