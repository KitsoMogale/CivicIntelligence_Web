import { z } from "zod";

export const WORLDPOP_SOURCE = {
  title: "WorldPop Global2 R2025A · modelled population · CC BY 4.0",
  url: "https://hub.worldpop.org/doi/10.5258/SOTON/WP00839",
  date: "2025 release",
};
export const NAIROBI_GRID = {
  provider: "worldpop" as const,
  year: 2025,
  resolution: "100m" as const,
  bounds: [36.72, -1.37, 36.94, -1.17] as [number, number, number, number],
};
export const gridRequestSchema = z
  .object({
    provider: z.literal("worldpop"),
    year: z.number().int().min(2015).max(2030),
    resolution: z.enum(["100m", "1km"]),
    bounds: z.tuple([
      z.number().min(-180).max(180),
      z.number().min(-80).max(80),
      z.number().min(-180).max(180),
      z.number().min(-80).max(80),
    ]),
  })
  .strict();
export type GridRequest = z.infer<typeof gridRequestSchema>;
export const gridDataSchema = gridRequestSchema
  .extend({
    width: z.number().int().min(1).max(512),
    height: z.number().int().min(1).max(512),
    values: z.array(z.number().finite().nonnegative().nullable()).max(262144),
    nativeResolution: z.string().max(100),
    retrievedAt: z.string().max(40),
    dataset: z.literal("WorldPop Global2 R2025A"),
    licence: z.literal("CC BY 4.0"),
  })
  .strict();
export type PopulationGrid = z.infer<typeof gridDataSchema>;
export function validateGridRequest(input: unknown): GridRequest {
  const request = gridRequestSchema.parse(input);
  const [w, s, e, n] = request.bounds;
  const maxSpan = request.resolution === "100m" ? 0.3 : 3;
  if (e <= w || n <= s || e - w > maxSpan + 1e-8 || n - s > maxSpan + 1e-8)
    throw new Error(
      `Choose a smaller area: maximum ${maxSpan} degrees per side at ${request.resolution}.`,
    );
  return request;
}
export function validatePopulationGrid(input: unknown): PopulationGrid {
  const grid = gridDataSchema.parse(input);
  if (
    grid.values.length !== grid.width * grid.height ||
    grid.bounds[0] >= grid.bounds[2] ||
    grid.bounds[1] >= grid.bounds[3]
  )
    throw new Error("Invalid population grid dimensions");
  return grid;
}
export const gridKey = (request: GridRequest) =>
  `${request.provider}:${request.year}:${request.resolution}:${request.bounds.join(",")}`;
export function gridCell(
  grid: PopulationGrid,
  longitude: number,
  latitude: number,
) {
  const [w, s, e, n] = grid.bounds;
  if (longitude < w || longitude >= e || latitude <= s || latitude > n)
    return null;
  const column = Math.floor(((longitude - w) / (e - w)) * grid.width);
  const row = Math.floor(((n - latitude) / (n - s)) * grid.height);
  return {
    id: `cell-${row}-${column}`,
    row,
    column,
    value: grid.values[row * grid.width + column],
    longitude: w + ((column + 0.5) * (e - w)) / grid.width,
    latitude: n - ((row + 0.5) * (n - s)) / grid.height,
  };
}
export const isGridCellId = (id: string) => {
  const match = /^cell-(\d{1,3})-(\d{1,3})$/.exec(id);
  return !!match && Number(match[1]) < 512 && Number(match[2]) < 512;
};
export const gridPalettes = {
  heat: [
    [26, 37, 63],
    [46, 88, 154],
    [44, 178, 173],
    [246, 213, 100],
    [248, 122, 61],
    [237, 57, 75],
  ],
  purples: [
    [32, 20, 54],
    [86, 52, 125],
    [144, 97, 190],
    [202, 162, 223],
    [250, 230, 250],
  ],
  greens: [
    [12, 38, 39],
    [27, 102, 92],
    [68, 165, 117],
    [171, 218, 134],
    [241, 251, 176],
  ],
} as const;
export type GridPalette = keyof typeof gridPalettes;
export function gridColor(
  value: number | null,
  palette: GridPalette,
  maximum: number,
): [number, number, number, number] {
  if (value === null || value === 0) return [0, 0, 0, 0];
  const colors = gridPalettes[palette];
  const at =
    Math.min(1, Math.log1p(value) / Math.log1p(maximum)) * (colors.length - 1);
  const a = colors[Math.floor(at)],
    b = colors[Math.min(colors.length - 1, Math.floor(at) + 1)],
    t = at - Math.floor(at);
  return [0, 1, 2]
    .map((i) => Math.round(a[i] + (b[i] - a[i]) * t))
    .concat(255) as [number, number, number, number];
}
