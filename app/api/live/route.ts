import { isAllowedOrigin } from "@/lib/request-security";
import { chatRequestSchema } from "@/lib/chat-request";
import { emptyTeachingDocument } from "@/lib/teaching";
import { rateLimit } from "@/lib/rate-limit";
import { liveServiceHeaders, liveServiceUrl } from "@/lib/live";
export const runtime = "nodejs";
// A live lesson stays open while the learner works with the AI (the service ends idle sessions after 15 minutes).
export const maxDuration = 7200;
/** Start a live lesson: the response streams the agent's events (NDJSON) for the whole session. */
export async function POST(req: Request) {
  if (!isAllowedOrigin(req))
    return Response.json({ error: "Request origin is not allowed." }, { status: 403 });
  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > 1200000)
    return Response.json({ error: "Message is too large." }, { status: 413 });
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const parsed = chatRequestSchema.safeParse(json);
  if (!parsed.success)
    return Response.json({ error: "Invalid message." }, { status: 400 });
  if (!process.env.OPENAI_API_KEY && !process.env.AI_SERVICE_URL)
    return Response.json(
      { error: "Live lessons need the AI teaching service." },
      { status: 503 },
    );
  const ip = req.headers.get("x-nf-client-connection-ip") || "local";
  if (!(await rateLimit(ip, true)))
    return Response.json(
      { error: "Too many requests. Please try again in a minute." },
      { status: 429, headers: { "Retry-After": "60" } },
    );
  let upstream: Response;
  try {
    upstream = await fetch(liveServiceUrl("/live"), {
      method: "POST",
      headers: liveServiceHeaders(),
      body: JSON.stringify({
        message: parsed.data.message,
        context: parsed.data.context,
        history: parsed.data.history ?? [],
        canvas: parsed.data.canvas ?? emptyTeachingDocument,
      }),
      signal: req.signal,
      cache: "no-store",
    });
  } catch {
    return Response.json(
      {
        error:
          "The teaching service is unavailable. Start it with npm run dev:api, then try again.",
      },
      { status: 502 },
    );
  }
  if (!upstream.ok || !upstream.body) {
    const detail = await upstream.json().catch(() => ({}));
    return Response.json(
      { error: detail.detail || "The live lesson could not start." },
      { status: upstream.status === 429 ? 429 : 502 },
    );
  }
  return new Response(upstream.body, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
