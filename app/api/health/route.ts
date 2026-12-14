export const dynamic = "force-dynamic";
import release from "@/data/release.json";
import { knowledgeReadiness } from "@/lib/health";
/** "ready" when the AI teaching service answers, "offline" when it is configured but not running. */
async function aiStatus() {
  if (!process.env.OPENAI_API_KEY && !process.env.AI_SERVICE_URL)
    return "local-guide";
  const base = (process.env.AI_SERVICE_URL || "http://127.0.0.1:8000").replace(
    /\/$/,
    "",
  );
  try {
    const r = await fetch(base + "/health", {
      cache: "no-store",
      signal: AbortSignal.timeout(1500),
    });
    return r.ok ? "configured" : "offline";
  } catch {
    return "offline";
  }
}
export async function GET(req: Request) {
  const deep = new URL(req.url).searchParams.get("deep") === "1";
  const [readiness, ai] = await Promise.all([
    deep ? knowledgeReadiness() : null,
    aiStatus(),
  ]);
  return Response.json(
    {
      status: readiness && !readiness.ready ? "degraded" : "ok",
      ai,
      model: process.env.OPENAI_MODEL || "gpt-6-luna",
      knowledge: process.env.KNOWLEDGE_API_URL ? "external" : "curated-seed",
      version: release.version,
      revision: release.revision,
      counts: release.counts,
      ...(readiness ? { readiness } : {}),
    },
    {
      status: readiness && !readiness.ready ? 503 : 200,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
