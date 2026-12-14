import { fromArrayBuffer } from "geotiff";
import fs from "node:fs/promises";
import {
  gridKey,
  NAIROBI_GRID,
  validateGridRequest,
  validatePopulationGrid,
  type GridRequest,
  type PopulationGrid,
} from "./population-grid";

const cache = new Map<string, Promise<PopulationGrid>>();
let active = 0;
const MAX_BYTES = 16 * 1024 * 1024;
async function readBounded(response: Response) {
  if (!response.ok || !response.body)
    throw new Error("Population data provider unavailable");
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES)
        throw new Error("Population raster exceeds the download limit");
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  const data = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.length;
  }
  return data.buffer;
}
export async function decodePopulationRaster(
  bytes: ArrayBuffer,
  request: GridRequest,
): Promise<PopulationGrid> {
  const tiff = await fromArrayBuffer(bytes);
  const image = await tiff.getImage();
  const width = image.getWidth(),
    height = image.getHeight();
  if (
    width > 512 ||
    height > 512 ||
    width * height > 262144 ||
    image.getSamplesPerPixel() !== 1 ||
    image.getGeoKeys()?.GeographicTypeGeoKey !== 4326
  )
    throw new Error("Unexpected population raster geometry");
  const bounds = image.getBoundingBox() as GridRequest["bounds"];
  const res = image.getResolution();
  if (!(res[0] > 0 && res[1] < 0))
    throw new Error("Population grid must be north-up");
  const expected = request.resolution === "100m" ? 1 / 1200 : 1 / 120;
  if (
    Math.abs(res[0] - expected) > expected * 0.05 ||
    Math.abs(res[1] + expected) > expected * 0.05
  )
    throw new Error("Unexpected population grid resolution");
  if (bounds.some((n, i) => Math.abs(n - request.bounds[i]) > expected * 2))
    throw new Error("Population raster does not match the requested area");
  const noData = image.getGDALNoData();
  const values = await image.readRasters({ interleave: true });
  return validatePopulationGrid({
    ...request,
    bounds,
    width,
    height,
    values: Array.from(values, (value) =>
      !Number.isFinite(value) || value < 0 || value === noData
        ? null
        : Math.round(value * 1e6) / 1e6,
    ),
    dataset: "WorldPop Global2 R2025A",
    nativeResolution:
      request.resolution === "100m"
        ? "3 arc-seconds · approximately 100 m at the equator"
        : "30 arc-seconds · approximately 1 km at the equator",
    licence: "CC BY 4.0",
    retrievedAt: new Date().toISOString().slice(0, 10),
  });
}
export async function fetchPopulationGrid(
  request: GridRequest,
  fetcher: typeof fetch = fetch,
) {
  const catalog = await fetcher("https://api.worldpop.org/v3/catalog", {
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!catalog.ok) throw new Error("Population catalogue unavailable");
  const metadata = JSON.parse(
    new TextDecoder().decode(await readBounded(catalog)),
  );
  if (metadata.release !== "R2025A" || metadata.dataset !== "WorldPop Global2")
    throw new Error(
      "Population provider release changed; review its metadata before use",
    );
  const [w, s, e, n] = request.bounds;
  const response = await fetcher("https://api.worldpop.org/v3/raster", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "image/tiff" },
    body: JSON.stringify({
      geojson: {
        type: "Polygon",
        coordinates: [
          [
            [w, s],
            [e, s],
            [e, n],
            [w, n],
            [w, s],
          ],
        ],
      },
      year: request.year,
      resolution: request.resolution,
      layer: "population",
    }),
    redirect: "error",
    signal: AbortSignal.timeout(80000),
  });
  const type = response.headers.get("content-type") || "";
  if (!/tiff|octet-stream/i.test(type))
    throw new Error("Population provider did not return a raster");
  return decodePopulationRaster(await readBounded(response), request);
}
export async function getPopulationGrid(input: unknown) {
  const request = validateGridRequest(input),
    key = gridKey(request);
  if (!cache.has(key)) {
    // The example is a pinned real-data snapshot, so it works when the provider is offline.
    const task = (async () => {
      if (key === gridKey(NAIROBI_GRID)) {
        try {
          return validatePopulationGrid(
            JSON.parse(
              await fs.readFile(
                "public/data/population/nairobi-2025-100m.json",
                "utf8",
              ),
            ),
          );
        } catch {}
      }
      if (active >= 2)
        throw new Error("Population grid service busy; retry shortly");
      active++;
      try {
        return await fetchPopulationGrid(request);
      } finally {
        active--;
      }
    })();
    cache.set(key, task);
    if (cache.size > 12) cache.delete(cache.keys().next().value!);
    task.catch(() => cache.delete(key));
  }
  return cache.get(key)!;
}
