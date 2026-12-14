import { getPopulationGrid } from "@/lib/population-grid-server";
import { validateGridRequest } from "@/lib/population-grid";
export const runtime = "nodejs";
export const maxDuration = 90;
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  let query;
  try {
    query = validateGridRequest({
      provider: "worldpop",
      year: Number(params.get("year")),
      resolution: params.get("resolution"),
      bounds: params.get("bounds")?.split(",").map(Number),
    });
  } catch {
    return Response.json(
      { error: "Choose a valid year and a smaller population-grid area." },
      { status: 400 },
    );
  }
  try {
    return Response.json(await getPopulationGrid(query), {
      headers: {
        "Cache-Control": "public, max-age=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return Response.json(
      {
        error: "Population grid unavailable. Try again or choose another area.",
      },
      { status: 503 },
    );
  }
}
