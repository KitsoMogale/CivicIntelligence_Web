import type { TeachingComponent } from "./teaching";
/** Resolve ECharts' event labels after charts have split/grouped their series. */
export function chartMapReference(
  c: TeachingComponent,
  event: {
    name?: string;
    seriesName?: string;
    seriesIndex?: number;
    dataIndex?: number;
  },
) {
  if (c.chartType === "sankey")
    return (
      c.nodes.find((n) => n.label === event.name || n.id === event.name)
        ?.mapRef || null
    );
  const series =
    c.series.find((s) => s.name === event.seriesName) ??
    c.series[event.seriesIndex ?? 0] ??
    c.series[0];
  return (
    (
      series?.points.find((p) => p.label === event.name) ??
      series?.points[event.dataIndex ?? -1]
    )?.mapRef || null
  );
}
