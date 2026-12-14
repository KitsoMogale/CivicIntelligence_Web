"use client";
import { chartGroups } from "@/lib/chart-groups";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  ReactFlow,
  ReactFlowProvider,
  MarkerType,
  type Node,
} from "@xyflow/react";
import type { Core } from "cytoscape";
import * as echarts from "echarts/core";
import {
  BarChart,
  LineChart,
  PieChart,
  SankeyChart,
  ScatterChart,
  TreemapChart,
} from "echarts/charts";
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { MapPin } from "lucide-react";
import { useTeaching } from "@/lib/teaching-store";
import { formatMapNumber } from "@/lib/map-tool-options";
import { chartMapReference } from "@/lib/chart-map-links";
import type { TeachingComponent } from "@/lib/teaching";
import {
  isChain,
  layoutChain,
  layoutLayers,
  layoutTree,
} from "@/lib/diagram-layout";
echarts.use([
  BarChart,
  LineChart,
  PieChart,
  ScatterChart,
  TreemapChart,
  SankeyChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  CanvasRenderer,
]);
/** Select an item in a panel; items linked to the map also fly the map to them. */
export function selectInPanel(c: TeachingComponent, elementId: string) {
  const item = [...c.nodes, ...c.events, ...c.rows, ...c.questions].find(
    (e) => e.id === elementId,
  );
  useTeaching
    .getState()
    .apply([
      { type: "select", source: c.id, element: elementId },
      ...(item?.mapRef ? [{ type: "focus_map", ids: [item.mapRef] }] : []),
    ]);
}
/** Pointing at a panel item lights up its place on the map. */
export function hoverProps(mapRef: string) {
  if (!mapRef) return {};
  const set = useTeaching.getState().setHover;
  return {
    onMouseEnter: () => set(mapRef),
    onMouseLeave: () => set(null),
    onFocus: () => set(mapRef),
    onBlur: () => set(null),
  };
}
function useSelected(c: TeachingComponent) {
  return useTeaching((s) =>
    s.document.selection.source === c.id ? s.document.selection.element : null,
  );
}
export function visibleTeachingNodes(c: TeachingComponent) {
  const hidden = new Set<string>(),
    pending = [...c.collapsed],
    visited = new Set<string>();
  while (pending.length) {
    const parent = pending.shift()!;
    if (visited.has(parent)) continue;
    visited.add(parent);
    for (const e of c.edges.filter((e) => e.source === parent)) {
      if (!c.collapsed.includes(e.target)) hidden.add(e.target);
      pending.push(e.target);
    }
  }
  return c.nodes.filter((n) => !hidden.has(n.id));
}
/** A step in a process shows its short role under its name; longer notes open on click. */
function stepNote(c: TeachingComponent, n: { detail: string }) {
  return c.kind === "flow" && n.detail && n.detail.length <= 160
    ? n.detail
    : "";
}
function Diagram({ c, aspect }: { c: TeachingComponent; aspect: number }) {
  const visible = useMemo(() => visibleTeachingNodes(c), [c]);
  const ids = new Set(visible.map((n) => n.id));
  const placed = useMemo(
    () => {
      // A step's note makes its box taller.
      const items = visible.map((n) => ({
        id: n.id,
        label: stepNote(c, n) ? n.label + " " + n.detail : n.label,
      }));
      const links = c.edges.filter(
        (e) => ids.has(e.source) && ids.has(e.target),
      );
      // In a narrow panel, a chain of steps reads as one column of wide boxes
      // and a structure as an outline.
      if (c.kind === "flow" && aspect >= 0.65 && isChain(items, links))
        return layoutChain(items, links);
      return (
        c.kind === "hierarchy" && aspect >= 0.65 ? layoutTree : layoutLayers
      )(items, links, aspect);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visible, c.edges, aspect],
  );
  const selected = useSelected(c);
  const hasChildren = new Set(c.edges.map((e) => e.source));
  const nodes: Node[] = placed.map((p) => {
    const n = visible.find((v) => v.id === p.id)!;
    const lit = c.highlighted.includes(n.id),
      chosen = selected === n.id;
    return {
      id: n.id,
      position: { x: p.x, y: p.y },
      data: {
        label: stepNote(c, n) ? (
          <>
            {(n.mapRef ? "◉ " : "") + n.label}
            <span className="diagram-note">{stepNote(c, n)}</span>
          </>
        ) : (
          (n.mapRef ? "◉ " : "") +
          n.label +
          (c.collapsed.includes(n.id) && hasChildren.has(n.id) ? "  ＋" : "")
        ),
      },
      style: {
        width: p.width,
        minHeight: p.height,
        background: lit ? "#3d6a4b" : "#1d3236",
        border:
          "1px solid " + (chosen ? "#f0d08a" : lit ? "#b8e3a0" : "#5f8a7c"),
        boxShadow: chosen ? "0 0 0 2px #f0d08a66" : "none",
        borderRadius: 8,
        color: "#eef3ee",
        fontSize: 12.5,
        lineHeight: 1.35,
        padding: "9px 12px",
        cursor: "pointer",
      },
    };
  });
  const process = c.kind === "flow";
  return (
    <div className={"teaching-visual" + (process ? " flow-visual" : "")}>
      <ReactFlowProvider>
        <ReactFlow
          id={"diagram-" + c.id}
          nodes={nodes}
          edges={c.edges
            .filter((e) => ids.has(e.source) && ids.has(e.target))
            .map((e) => {
              const lit = c.highlighted.includes(e.id) || selected === e.id;
              const color = lit ? "#eac277" : "#7ba493";
              return {
                id: e.id,
                source: e.source,
                target: e.target,
                label: e.label || undefined,
                type: "smoothstep",
                animated: lit,
                markerEnd: process
                  ? {
                      type: MarkerType.ArrowClosed,
                      color,
                      width: 16,
                      height: 16,
                    }
                  : undefined,
                labelStyle: { fill: "#c3d4cb", fontSize: 10.5 },
                labelBgStyle: { fill: "#10201f", fillOpacity: 0.92 },
                labelBgPadding: [5, 3] as [number, number],
                labelBgBorderRadius: 4,
                style: { stroke: color, strokeWidth: lit ? 2.2 : 1.4 },
              };
            })}
          fitView
          fitViewOptions={{ padding: 0.12, maxZoom: 1.1 }}
          nodesDraggable={false}
          nodesConnectable={false}
          deleteKeyCode={null}
          onNodeClick={(event, n) => {
            event.stopPropagation();
            selectInPanel(c, n.id);
          }}
          onNodeMouseEnter={(_, n) => {
            const ref = c.nodes.find((x) => x.id === n.id)?.mapRef;
            if (ref) useTeaching.getState().setHover(ref);
          }}
          onNodeMouseLeave={() => useTeaching.getState().setHover(null)}
          onEdgeClick={(event, e) => {
            event.stopPropagation();
            selectInPanel(c, e.id);
          }}
          minZoom={0.15}
          maxZoom={2}
          colorMode="dark"
        >
          <Background gap={24} color="#24383a" />
        </ReactFlow>
      </ReactFlowProvider>
    </div>
  );
}
function Relationship({ c }: { c: TeachingComponent }) {
  const ref = useRef<HTMLDivElement>(null);
  const graphRef = useRef<Core | null>(null);
  const current = useRef(c);
  current.current = c;
  // A section often changes only the highlighted ideas. Keep the learner's
  // graph layout and camera instead of rebuilding it for each teaching cue.
  const visible = visibleTeachingNodes(c),
    ids = new Set(visible.map((node) => node.id));
  const graphData = JSON.stringify({
    id: c.id,
    elements: [
      ...visible.map((node) => ({ data: { id: node.id, label: node.label } })),
      ...c.edges
        .filter((edge) => ids.has(edge.source) && ids.has(edge.target))
        .map((edge) => ({ data: { ...edge } })),
    ],
  });
  useEffect(() => {
    let cancelled = false,
      graph: Core | undefined,
      observer: ResizeObserver | undefined;
    import("cytoscape").then(({ default: cytoscape }) => {
      if (cancelled || !ref.current) return;
      graph = cytoscape({
        container: ref.current,
        elements: JSON.parse(graphData).elements,
        layout:
          JSON.parse(graphData).elements.filter(
            (element: { data: { source?: string } }) => !element.data.source,
          ).length <= 12
            ? {
                name: "grid",
                cols: 3,
                condense: true,
                avoidOverlap: true,
                avoidOverlapPadding: 30,
                nodeDimensionsIncludeLabels: true,
                spacingFactor: 1.1,
                padding: 24,
                animate: false,
              }
            : {
                name: "cose",
                animate: false,
                padding: 35,
                nodeDimensionsIncludeLabels: true,
                nodeRepulsion: 800000,
                nodeOverlap: 20,
                idealEdgeLength: 110,
                componentSpacing: 140,
                gravity: 0.3,
              },
        style: [
          {
            selector: "node",
            style: {
              label: "data(label)",
              shape: "round-rectangle",
              width: 160,
              height: "label",
              padding: "14px",
              "background-color": "#284638",
              "border-color": "#76a38d",
              "border-width": 1.5,
              color: "#e3ebe3",
              "font-size": 13,
              "line-height": 1.3,
              "text-wrap": "wrap",
              "text-max-width": "148px",
              "text-valign": "center",
              "text-halign": "center",
            },
          },
          {
            selector: "edge",
            style: {
              label: "data(label)",
              width: 2,
              "line-color": "#678d87",
              "target-arrow-color": "#678d87",
              "target-arrow-shape": "triangle",
              "curve-style": "bezier",
              "font-size": 11,
              "text-wrap": "wrap",
              "text-max-width": "120px",
              "text-background-color": "#102220",
              "text-background-opacity": 0.95,
              "text-background-padding": "3px",
              "text-background-shape": "roundrectangle",
              color: "#d8e5df",
            },
          },
          {
            selector: "edge.muted-edge",
            style: { label: "" },
          },
          {
            selector: "node.highlight, node:selected",
            style: {
              "background-color": "#624e2d",
              "border-color": "#e9c17b",
              "border-width": 3,
              color: "#fff3d9",
            },
          },
          {
            selector: "edge.highlight, edge:selected",
            style: {
              label: "data(label)",
              "line-color": "#e9c17b",
              "target-arrow-color": "#e9c17b",
              color: "#fff3d9",
              width: 4,
            },
          },
        ],
      });
      graphRef.current = graph;
      graph.batch(() =>
        graph!.elements().forEach((element) => {
          element.toggleClass(
            "highlight",
            current.current.highlighted.includes(element.id()),
          );
          element.toggleClass(
            "muted-edge",
            element.isEdge() &&
              current.current.highlighted.length > 0 &&
              !current.current.highlighted.includes(element.id()),
          );
        }),
      );
      graph.on("tap", "node,edge", (event) =>
        selectInPanel(current.current, event.target.id()),
      );
      observer = new ResizeObserver(() => graph?.resize());
      observer.observe(ref.current);
    });
    return () => {
      cancelled = true;
      observer?.disconnect();
      if (graphRef.current === graph) graphRef.current = null;
      graph?.destroy();
    };
  }, [graphData]);
  useEffect(() => {
    const graph = graphRef.current;
    if (!graph) return;
    graph.batch(() =>
      graph.elements().forEach((element) => {
        element.toggleClass("highlight", c.highlighted.includes(element.id()));
        element.toggleClass(
          "muted-edge",
          element.isEdge() &&
            c.highlighted.length > 0 &&
            !c.highlighted.includes(element.id()),
        );
      }),
    );
  }, [c.highlighted]);
  return (
    <div
      ref={ref}
      className="teaching-visual"
      aria-label={c.title + " connections graph"}
    />
  );
}
function Chart({ c }: { c: TeachingComponent }) {
  const groups = useMemo(
    () => chartGroups(c.series, c.chartType),
    [c.series, c.chartType],
  );
  const charts = useMemo(
    () => groups.map((series) => ({ ...c, series })),
    [groups, c],
  );
  if (groups.length === 1) return <SingleChart c={c} />;
  return (
    <div className="teaching-chart-groups">
      {groups.map((series, i) => (
        <section
          key={i}
          className="teaching-chart-group"
          aria-label={series.map((s) => s.name).join(", ")}
        >
          <h4 style={{ fontSize: 13, padding: "14px 12px 0", margin: 0 }}>
            {series.map((s) => s.name).join(" · ")}
          </h4>
          <SingleChart c={charts[i]} />
        </section>
      ))}
    </div>
  );
}
function SingleChart({ c }: { c: TeachingComponent }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current);
    chart.setOption(chartOption(c));
    chart.on("mouseover", (params) =>
      useTeaching.getState().setHover(chartMapReference(c, params)),
    );
    chart.on("globalout", () => useTeaching.getState().setHover(null));
    chart.on("click", (params) => {
      const mapRef = chartMapReference(c, params);
      if (mapRef)
        useTeaching.getState().apply([
          { type: "select", source: null, element: mapRef },
          { type: "focus_map", ids: [mapRef] },
        ]);
    });
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      useTeaching.getState().setHover(null);
      chart.dispose();
    };
  }, [c]);
  return (
    <>
      <div
        ref={ref}
        className="teaching-visual"
        role="img"
        aria-label={c.title + " chart"}
      />
      <details className="teaching-data-table">
        <summary>View chart values</summary>
        <table>
          <thead>
            <tr>
              <th>Series</th>
              <th>Label</th>
              <th>Value</th>
            </tr>
          </thead>
          <tbody>
            {c.series.flatMap((s) =>
              s.points.map((p) => (
                <tr key={s.name + p.label}>
                  <td>{s.name}</td>
                  <td>
                    {p.mapRef ? (
                      <button
                        type="button"
                        aria-label={"Show " + p.label + " on map"}
                        {...hoverProps(p.mapRef)}
                        onClick={() =>
                          useTeaching.getState().apply([
                            { type: "select", source: null, element: p.mapRef },
                            { type: "focus_map", ids: [p.mapRef] },
                          ])
                        }
                      >
                        {p.label} <MapPin size={11} />
                      </button>
                    ) : (
                      p.label
                    )}
                  </td>
                  <td>
                    {p.value === null
                      ? "Unavailable"
                      : p.value.toLocaleString()}{" "}
                    {s.unit}
                  </td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      </details>
    </>
  );
}
const AXIS = {
  axisLabel: { color: "#b8ccc1" },
  nameTextStyle: { color: "#b8ccc1" },
};
const short = (n: number) =>
  Math.abs(n) >= 1e9
    ? (n / 1e9).toFixed(1) + " bn"
    : Math.abs(n) >= 1e6
      ? (n / 1e6).toFixed(1) + " m"
      : Math.abs(n) >= 1e4
        ? Math.round(n / 1e3) + "k"
        : String(Math.round(n * 100) / 100);
type Series = TeachingComponent["series"][number];
/** ECharts options for each chart type the AI can choose. */
export function chartOption(c: TeachingComponent): echarts.EChartsCoreOption {
  const series = c.series;
  const labels = [
    ...new Set(series.flatMap((s) => s.points.map((p) => p.label))),
  ];
  const valueOf = (s: Series, label: string) =>
    s.points.find((p) => p.label === label)?.value ?? null;
  const name = (s: Series) => s.name + (s.unit ? " (" + s.unit + ")" : "");
  const base = {
    backgroundColor: "transparent",
    textStyle: { color: "#b8ccc1" },
    legend: { type: "scroll", textStyle: { color: "#b8ccc1" } },
    grid: { left: 64, right: 24, top: 44, bottom: 60, containLabel: false },
  };
  const categoryX = {
    type: "category",
    data: labels,
    axisLabel: { rotate: labels.length > 6 ? 30 : 0, color: "#b8ccc1" },
  };
  switch (c.chartType) {
    case "pie":
      return {
        ...base,
        tooltip: { trigger: "item", renderMode: "richText" },
        series: series.slice(0, 1).map((s) => ({
          name: name(s),
          type: "pie",
          radius: ["20%", "65%"],
          data: s.points
            .filter((p) => p.value !== null)
            .map((p) => ({ name: p.label, value: p.value })),
        })),
      };
    case "treemap":
      return {
        ...base,
        legend: undefined,
        tooltip: { trigger: "item", renderMode: "richText" },
        series: series.slice(0, 1).map((s) => ({
          name: name(s),
          type: "treemap",
          roam: false,
          nodeClick: false,
          breadcrumb: { show: false },
          label: { show: true, formatter: "{b}\n{c}" },
          data: s.points
            .filter((p) => p.value !== null && p.value > 0)
            .map((p) => ({ name: p.label, value: p.value })),
        })),
      };
    case "sankey": {
      const label = new Map(c.nodes.map((n) => [n.id, n.label]));
      return {
        ...base,
        legend: undefined,
        tooltip: { trigger: "item", renderMode: "richText" },
        series: [
          {
            type: "sankey",
            emphasis: { focus: "adjacency" },
            lineStyle: { color: "gradient", opacity: 0.45 },
            label: { color: "#e3ebe3" },
            data: c.nodes.map((n) => ({ name: n.label })),
            links: c.edges
              .filter((e) => e.value !== null && e.value > 0)
              .map((e) => ({
                source: label.get(e.source),
                target: label.get(e.target),
                value: e.value,
              })),
          },
        ],
      };
    }
    case "scatter": {
      // Two series: each label is a point placed by the first (x) and second (y) value.
      if (series.length < 2) break;
      const [x, y] = series;
      type Point = { data: [number, number, string] };
      return {
        ...base,
        legend: undefined,
        tooltip: {
          trigger: "item",
          renderMode: "richText",
          formatter: (p: Point) =>
            p.data[2] + ": " + short(p.data[0]) + ", " + short(p.data[1]),
        },
        xAxis: {
          type: "value",
          name: name(x),
          nameLocation: "middle",
          nameGap: 28,
          scale: true,
          ...AXIS,
        },
        yAxis: { type: "value", name: name(y), scale: true, ...AXIS },
        series: [
          {
            type: "scatter",
            symbolSize: 11,
            label: {
              show: labels.length <= 15,
              formatter: (p: Point) => p.data[2],
              position: "right",
              color: "#c3d4cb",
              fontSize: 10,
            },
            data: labels
              .map((l) => [valueOf(x, l), valueOf(y, l), l])
              .filter((d) => d[0] !== null && d[1] !== null),
          },
        ],
      };
    }
    case "pyramid": {
      // Two series by age group: the first to the left, the second to the right.
      type Item = { seriesName: string; name: string; value: number };
      return {
        ...base,
        tooltip: {
          trigger: "axis",
          renderMode: "richText",
          formatter: (items: Item[]) =>
            items[0]?.name +
            "\n" +
            items
              .map((i) => i.seriesName + ": " + short(Math.abs(i.value)))
              .join("\n"),
        },
        grid: { ...base.grid, left: 76 },
        yAxis: {
          type: "category",
          data: labels,
          axisTick: { show: false },
          ...AXIS,
        },
        xAxis: {
          type: "value",
          axisLabel: {
            color: "#b8ccc1",
            formatter: (v: number) => short(Math.abs(v)),
          },
        },
        series: series.slice(0, 2).map((s, i) => ({
          name: name(s),
          type: "bar",
          stack: "pyramid",
          barCategoryGap: "8%",
          itemStyle: { color: i ? "#e48fb4" : "#6cb4ee" },
          data: labels.map((l) => {
            const v = valueOf(s, l);
            return v === null ? null : i ? Math.abs(v) : -Math.abs(v);
          }),
        })),
      };
    }
    case "waterfall": {
      // The first value is the start; the rest are changes; a last "total" label is a total.
      const s = series[0];
      const values = labels.map((l) => (s ? valueOf(s, l) : null) ?? 0);
      const isTotal = (i: number) =>
        i === 0 ||
        (i === labels.length - 1 && /total|net|end|final/i.test(labels[i]));
      let running = 0;
      const bases: number[] = [],
        bars: { value: number; itemStyle: { color: string } }[] = [];
      values.forEach((v, i) => {
        if (isTotal(i)) {
          running = i === 0 ? v : running;
          bases.push(0);
          bars.push({ value: running, itemStyle: { color: "#7ba7c9" } });
        } else {
          bases.push(Math.min(running, running + v));
          bars.push({
            value: Math.abs(v),
            itemStyle: { color: v >= 0 ? "#6fbf73" : "#e5604d" },
          });
          running += v;
        }
      });
      const text = (i: number) =>
        isTotal(i)
          ? short(bars[i].value)
          : (values[i] >= 0 ? "+" : "") + short(values[i]);
      return {
        ...base,
        legend: undefined,
        tooltip: {
          trigger: "axis",
          renderMode: "richText",
          formatter: (items: { dataIndex: number }[]) => {
            const i = items[0]?.dataIndex ?? 0;
            return labels[i] + ": " + text(i);
          },
        },
        xAxis: categoryX,
        yAxis: { type: "value", name: s?.unit || "", ...AXIS },
        series: [
          {
            type: "bar",
            stack: "w",
            itemStyle: { color: "transparent" },
            emphasis: { disabled: true },
            data: bases,
          },
          {
            type: "bar",
            stack: "w",
            name: s ? name(s) : "",
            data: bars,
            label: {
              show: labels.length <= 10,
              position: "top",
              color: "#c3d4cb",
              formatter: (p: { dataIndex: number }) => text(p.dataIndex),
            },
          },
        ],
      };
    }
  }
  // bar, line, area, stacked (and a one-series scatter).
  const type =
    c.chartType === "line" || c.chartType === "area"
      ? "line"
      : c.chartType === "scatter"
        ? "scatter"
        : "bar";
  return {
    ...base,
    tooltip: { trigger: "axis", renderMode: "richText" },
    xAxis: categoryX,
    yAxis: { type: "value", name: series[0]?.unit || "", ...AXIS },
    series: series.map((s) => ({
      name: name(s),
      type,
      connectNulls: false,
      ...(c.chartType === "area"
        ? {
            areaStyle: { opacity: 0.35 },
            stack: series.length > 1 ? "area" : undefined,
          }
        : {}),
      ...(c.chartType === "stacked" ? { stack: "total" } : {}),
      data: labels.map((label) => valueOf(s, label)),
    })),
  };
}
/** Big numbers: label, figure and a note (year, trend). */
function Stats({ c }: { c: TeachingComponent }) {
  const selected = useSelected(c);
  return (
    <div className="teaching-stats">
      {c.rows.map((r) => (
        <button
          key={r.id}
          className={
            selected === r.id || c.highlighted.includes(r.id) ? "selected" : ""
          }
          onClick={() => selectInPanel(c, r.id)}
          {...hoverProps(r.mapRef)}
        >
          <small>
            {r.cells[0]}
            {r.mapRef && <MapPin size={10} aria-label="On the map" />}
          </small>
          <strong>
            {r.value != null
              ? (r.approximate ? "≈ " : "") +
                formatMapNumber(r.value, r.unit || "")
              : r.cells[1]}{" "}
            {r.trend && r.trend !== "none" && (
              <span
                aria-label={
                  r.trend === "up"
                    ? "Increasing"
                    : r.trend === "down"
                      ? "Decreasing"
                      : "Unchanged"
                }
              >
                {r.trend === "up" ? "▲" : r.trend === "down" ? "▼" : "→"}
              </span>
            )}
          </strong>
          {(r.year || r.cells[2]) && (
            <span>{[r.year, r.cells[2]].filter(Boolean).join(" · ")}</span>
          )}
        </button>
      ))}
    </div>
  );
}
const numberIn = (cell: string | undefined) => {
  const n = parseFloat((cell ?? "").replace(/[^0-9.-]/g, ""));
  const suffix = cell
    ?.match(/[\d.]\s*(trillion|billion|million|thousand|[kmbt])\b/i)?.[1]
    ?.toLowerCase();
  const multiplier = suffix
    ? ({
        k: 1e3,
        m: 1e6,
        b: 1e9,
        t: 1e12,
        thousand: 1e3,
        million: 1e6,
        billion: 1e9,
        trillion: 1e12,
      }[suffix] ?? 1)
    : 1;
  return Number.isFinite(n) ? n * multiplier : null;
};
/** A ranked list with bars; each item can show its place on the map. */
function Ranking({ c }: { c: TeachingComponent }) {
  const selected = useSelected(c);
  const rows = [...c.rows].sort(
    (a, b) =>
      (b.value ?? numberIn(b.cells[1]) ?? -Infinity) -
      (a.value ?? numberIn(a.cells[1]) ?? -Infinity),
  );
  const max = Math.max(
    0,
    ...rows.map((r) => Math.abs(r.value ?? numberIn(r.cells[1]) ?? 0)),
  );
  return (
    <ol className="teaching-ranking" aria-label={c.title}>
      {rows.map((r, i) => {
        const v = r.value ?? numberIn(r.cells[1]);
        return (
          <li key={r.id}>
            <button
              className={
                selected === r.id || c.highlighted.includes(r.id)
                  ? "selected"
                  : ""
              }
              onClick={() => selectInPanel(c, r.id)}
              {...hoverProps(r.mapRef)}
            >
              <b>{i + 1}</b>
              <span className="ranking-name">
                {r.cells[0]}
                {r.mapRef && <MapPin size={10} aria-label="On the map" />}
              </span>
              <span className="ranking-bar" aria-hidden>
                <i
                  style={{
                    width:
                      max && v !== null ? (Math.abs(v) / max) * 100 + "%" : 0,
                  }}
                />
              </span>
              <span className="ranking-value">
                {r.value != null
                  ? formatMapNumber(r.value, r.unit || c.columns[1] || "")
                  : r.cells[1] + (c.columns[1] ? " " + c.columns[1] : "")}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
/** Terms or key facts as a definition list (glossary, profile). */
function Definitions({ c }: { c: TeachingComponent }) {
  const selected = useSelected(c);
  return (
    <dl className="teaching-definitions">
      {c.rows.map((r) => (
        <div key={r.id} className={selected === r.id ? "selected" : ""}>
          <dt>
            <button className="link" onClick={() => selectInPanel(c, r.id)}>
              {r.cells[0]}
              {r.mapRef && <MapPin size={10} aria-label="On the map" />}
            </button>
          </dt>
          <dd>{r.cells.slice(1).join(" · ")}</dd>
        </div>
      ))}
    </dl>
  );
}
/** A short quiz; some answers are places on the map. */
function Quiz({ c }: { c: TeachingComponent }) {
  const [picked, setPicked] = useState<Record<string, number>>({});
  const done = Object.keys(picked).length;
  const score = c.questions.filter((q) => picked[q.id] === q.answer).length;
  return (
    <div className="teaching-quiz">
      {c.questions.map((q, n) => {
        const choice = picked[q.id];
        const answered = choice !== undefined;
        return (
          <fieldset key={q.id}>
            <legend>
              {n + 1}. {q.question}
            </legend>
            {q.options.map((o, i) => (
              <button
                key={i}
                disabled={answered}
                className={
                  answered
                    ? i === q.answer
                      ? "right"
                      : i === choice
                        ? "wrong"
                        : ""
                    : ""
                }
                onClick={() => setPicked({ ...picked, [q.id]: i })}
              >
                {o}
              </button>
            ))}
            {answered && (
              <p role="status">
                {choice === q.answer ? "Right. " : "Not quite. "}
                {q.explain}{" "}
                {q.mapRef && (
                  <button
                    className="link"
                    onClick={() => selectInPanel(c, q.id)}
                  >
                    <MapPin size={11} /> Show on the map
                  </button>
                )}
              </p>
            )}
          </fieldset>
        );
      })}
      {done > 0 && (
        <p className="quiz-score">
          {score} of {done} right{done < c.questions.length ? " so far" : ""}.
        </p>
      )}
    </div>
  );
}
function FactsTable({ c }: { c: TeachingComponent }) {
  const selected = useSelected(c);
  return (
    <div className="teaching-table-wrap">
      <table className="teaching-table">
        {!!c.columns.length && (
          <thead>
            <tr>
              {c.columns.map((h, i) => (
                <th key={i}>{h}</th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {c.rows.map((r) => (
            <tr
              key={r.id}
              className={
                (selected === r.id ? "selected " : "") +
                (c.highlighted.includes(r.id) ? "highlight" : "")
              }
              onClick={() => selectInPanel(c, r.id)}
              {...hoverProps(r.mapRef)}
            >
              {r.cells.map((cell, i) => (
                <td key={i}>
                  {i === 0 && r.mapRef && (
                    <MapPin size={11} aria-label="On the map" />
                  )}{" "}
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function Timeline({ c }: { c: TeachingComponent }) {
  const selected = useSelected(c);
  const period = useTeaching(
    (s) =>
      s.frame ??
      s.document.mapView?.year ??
      s.document.tour.steps[s.document.tour.current]?.year ??
      null,
  );
  return (
    <ol className="teaching-timeline">
      {c.events.map((e) => (
        <li key={e.id}>
          <button
            className={
              (c.highlighted.includes(e.id) ? "highlight " : "") +
              ((
                period !== null
                  ? e.date.match(/\b\d{4}\b/)?.[0] === period
                  : selected === e.id
              )
                ? "selected"
                : "")
            }
            onClick={() => {
              selectInPanel(c, e.id);
              const year = e.date.match(/\b\d{4}\b/)?.[0];
              if (
                year &&
                useTeaching
                  .getState()
                  .document.layers.some(
                    (l) =>
                      l.kind === "areas" &&
                      (l.frames.some((f) => f.label === year) ||
                        l.asOf === year),
                  )
              )
                useTeaching.getState().setFrame(year);
            }}
            {...hoverProps(e.mapRef)}
          >
            <time>
              {e.date}
              {e.mapRef && <MapPin size={11} aria-label="On the map" />}
            </time>
            <strong>{e.label}</strong>
            <span>{e.detail}</span>
          </button>
        </li>
      ))}
      {!c.events.length && <li>Ask AI to build a timeline.</li>}
    </ol>
  );
}
export default function TeachingVisual({
  component: c,
  aspect = 0.75,
}: {
  component: TeachingComponent;
  /** Height / width of the space available, for diagram layout. */
  aspect?: number;
}) {
  switch (c.kind) {
    case "hierarchy":
    case "flow":
      return c.nodes.length ? (
        <Diagram c={c} aspect={aspect} />
      ) : (
        <p className="teaching-placeholder">Ask AI to build this diagram.</p>
      );
    case "relationships":
      return c.nodes.length ? (
        <Relationship c={c} />
      ) : (
        <p className="teaching-placeholder">Ask AI to show connections.</p>
      );
    case "chart":
      return c.series.length || (c.chartType === "sankey" && c.edges.length) ? (
        <Chart c={c} />
      ) : (
        <p className="teaching-placeholder">Ask AI for sourced figures.</p>
      );
    case "stats":
      return <Stats c={c} />;
    case "ranking":
      return <Ranking c={c} />;
    case "profile":
    case "glossary":
      return <Definitions c={c} />;
    case "quiz":
      return <Quiz c={c} />;
    case "quote":
      return (
        <blockquote className="teaching-quote">
          <p>{c.text}</p>
          {c.sources[0] && (
            <cite>
              <a href={c.sources[0].url} target="_blank" rel="noreferrer">
                {c.sources[0].title}
              </a>
            </cite>
          )}
        </blockquote>
      );
    case "comparison":
    case "table":
      return <FactsTable c={c} />;
    case "timeline":
      return <Timeline c={c} />;
    case "panel":
      return null;
  }
}
