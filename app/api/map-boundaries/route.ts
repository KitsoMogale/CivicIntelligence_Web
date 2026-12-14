import { countries } from "@/lib/knowledge";

export const runtime = "nodejs";
export const maxDuration = 90;
export async function GET(req: Request) {
  const code = new URL(req.url).searchParams.get("country") || "";
  if (!/^[A-Z]{2}$/.test(code) || !countries.some((c) => c.code === code))
    return Response.json({ error: "Unknown country" }, { status: 400 });
  try {
    const service = (
      process.env.AI_SERVICE_URL || "http://127.0.0.1:8000"
    ).replace(/\/$/, "");
    const response = await fetch(service + "/map-boundaries/" + code, {
      headers: process.env.AI_SERVICE_TOKEN
        ? { "x-civic-service-token": process.env.AI_SERVICE_TOKEN }
        : {},
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(85000)]),
      cache: "no-store",
    });
    if (!response.ok)
      return Response.json(
        { error: "District boundaries are unavailable for this country." },
        { status: 503 },
      );
    return new Response(response.body, {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return Response.json(
      { error: "The boundary service is unavailable." },
      { status: 503 },
    );
  }
}
