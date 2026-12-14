import type { TeachingComponent } from "./teaching";
type Series = TeachingComponent["series"][number];

/** Values sharing an axis must share a unit and a meaningful label domain. */
export function chartGroups(
  series: Series[],
  type: TeachingComponent["chartType"],
): Series[][] {
  // Scatter deliberately pairs different quantities; pyramid pairs population groups.
  if (["scatter", "pyramid", "sankey"].includes(type)) return [series];
  if (["pie", "treemap", "waterfall"].includes(type))
    return series.length ? series.map((s) => [s]) : [[]];
  const groups: Series[][] = [];
  for (const s of series) {
    const group = groups.find(
      (g) =>
        g[0].unit.trim().toLowerCase() === s.unit.trim().toLowerCase() &&
        (!s.points.length ||
          !g[0].points.length ||
          g.some((other) =>
            other.points.some((p) => s.points.some((q) => p.label === q.label)),
          )),
    );
    if (group) group.push(s);
    else groups.push([s]);
  }
  return groups.length ? groups : [[]];
}
