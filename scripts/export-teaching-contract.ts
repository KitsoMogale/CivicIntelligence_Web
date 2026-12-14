import { writeFileSync } from "node:fs";
import { teachingContract } from "../lib/teaching-contract";
import { intelligenceContract } from "../lib/intelligence-tools";
const schema = teachingContract();
writeFileSync(
  "backend/canvas-contract.json",
  JSON.stringify(schema, null, 2) + "\n",
);
writeFileSync(
  "backend/intelligence-contract.json",
  JSON.stringify(intelligenceContract(), null, 2) + "\n",
);
