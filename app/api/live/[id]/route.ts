import { z } from "zod";
import { isAllowedOrigin } from "@/lib/request-security";
import { liveServiceHeaders, liveServiceUrl } from "@/lib/live";
export const runtime = "nodejs";
const messageSchema = z.union([
  z.object({ stop: z.literal(true) }).strict(),
  z.object({ text: z.string().trim().min(1).max(2000) }).strict(),
  z.object({ click: z.string().min(1).max(200) }).strict(),
]);
/** A message, a click on the map or a stop, for a running live lesson. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!isAllowedOrigin(req))
    return Response.json({ error: "Request origin is not allowed." }, { status: 403 });
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(id))
    return Response.json({ error: "Unknown live lesson." }, { status: 404 });
  const parsed = messageSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return Response.json({ error: "Invalid message." }, { status: 400 });
  try {
    const upstream = await fetch(liveServiceUrl(`/live/${id}/message`), {
      method: "POST",
      headers: liveServiceHeaders(),
      body: JSON.stringify(parsed.data),
      cache: "no-store",
    });
    if (upstream.status === 404)
      return Response.json({ error: "This live lesson has ended." }, { status: 404 });
    if (!upstream.ok)
      return Response.json({ error: "The message could not be sent." }, { status: 502 });
    return Response.json({ ok: true });
  } catch {
    return Response.json({ error: "The teaching service is unavailable." }, { status: 502 });
  }
}
