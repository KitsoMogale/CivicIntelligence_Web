/**
 * Layered layout for teaching diagrams. Steps and levels follow the edges:
 * each node sits one layer below the deepest node that points to it, so a
 * process reads top to bottom and a hierarchy shows each level on its own row.
 * Cycles (for example "returned to Parliament") are kept as edges but do not
 * affect the layering.
 */
export type LayoutNode = { id: string; label: string };
export type LayoutEdge = { source: string; target: string };
export type Placed = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

export const NODE_WIDTH = 200;
const GAP_X = 50,
  GAP_Y = 70,
  WIDE_ROW = 5,
  NARROW_ROW = 3;

export function nodeHeight(label: string) {
  const lines = Math.max(1, Math.ceil(label.length / 24));
  return 26 + lines * 16;
}

export function layoutLayers(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  /** Height / width of the space the diagram is shown in. */
  aspect = 0.75,
): Placed[] {
  const ids = new Set(nodes.map((n) => n.id));
  const outgoing = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  for (const e of edges)
    if (ids.has(e.source) && ids.has(e.target) && e.source !== e.target)
      outgoing.get(e.source)!.push(e.target);

  // Remove back edges with a depth-first search, starting from nodes in list order.
  const state = new Map<string, 0 | 1 | 2>();
  const forward: [string, string][] = [];
  const visit = (start: string) => {
    const stack: [string, number][] = [[start, 0]];
    state.set(start, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const children = outgoing.get(top[0])!;
      if (top[1] >= children.length) {
        state.set(top[0], 2);
        stack.pop();
        continue;
      }
      const child = children[top[1]++];
      const seen = state.get(child) ?? 0;
      if (seen === 1) continue; // back edge
      forward.push([top[0], child]);
      if (seen === 0) {
        state.set(child, 1);
        stack.push([child, 0]);
      }
    }
  };
  const incoming = new Set(
    edges.filter((e) => ids.has(e.source)).map((e) => e.target),
  );
  for (const n of nodes)
    if (!incoming.has(n.id) && !state.has(n.id)) visit(n.id);
  for (const n of nodes) if (!state.has(n.id)) visit(n.id);

  // Longest-path layering over the acyclic edges.
  const parents = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  for (const [a, b] of forward) parents.get(b)!.push(a);
  const rank = new Map<string, number>();
  const rankOf = (id: string, guard = 0): number => {
    if (rank.has(id)) return rank.get(id)!;
    if (guard > nodes.length) return 0;
    const r =
      Math.max(-1, ...parents.get(id)!.map((p) => rankOf(p, guard + 1))) + 1;
    rank.set(id, r);
    return r;
  };
  nodes.forEach((n) => rankOf(n.id));

  // Group into layers, then wrap very wide layers into extra rows.
  const layers: string[][] = [];
  for (const n of nodes) (layers[rank.get(n.id)!] ??= []).push(n.id);
  // Narrow, tall spaces (a docked panel) read better with fewer boxes side by side.
  const perRow = aspect >= 0.65 ? NARROW_ROW : WIDE_ROW;
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  const rows: string[][] = [];
  for (const layer of layers.filter(Boolean)) {
    // Barycentre ordering against the row above reduces crossings.
    const above = rows.at(-1);
    if (above) {
      const pos = new Map(above.map((id, i) => [id, i]));
      const score = (id: string) => {
        const ps = parents.get(id)!.filter((p) => pos.has(p));
        return ps.length
          ? ps.reduce((sum, p) => sum + pos.get(p)!, 0) / ps.length
          : Number.MAX_SAFE_INTEGER;
      };
      layer.sort(
        (a, b) => score(a) - score(b) || order.get(a)! - order.get(b)!,
      );
    }
    for (let i = 0; i < layer.length; i += perRow)
      rows.push(layer.slice(i, i + perRow));
  }

  const labels = new Map(nodes.map((n) => [n.id, n.label]));
  const measured = rows.map((row) => ({
    row,
    heights: row.map((id) => nodeHeight(labels.get(id)!)),
    width: row.length * NODE_WIDTH + (row.length - 1) * GAP_X,
  }));
  const rowHeight = (r: (typeof measured)[number]) =>
    Math.max(...r.heights) + GAP_Y;
  // A long, narrow diagram (a typical step-by-step process) would shrink to an
  // unreadable strip, so continue it in further columns, like newspaper text,
  // but only when that clearly makes the boxes larger in the space available:
  // a short chain reads best as one column.
  const total = measured.reduce((sum, r) => sum + rowHeight(r), 0);
  const widest = Math.max(...measured.map((r) => r.width), NODE_WIDTH);
  const scale = (k: number) =>
    Math.min(aspect / (total / k), 1 / (k * widest + (k - 1) * GAP_X * 2));
  let columns = 1;
  for (let k = 2; k <= 4; k++) if (scale(k) > scale(columns) * 1.1) columns = k;
  const perColumn = total / columns;
  const placed: Placed[] = [];
  let column = 0,
    y = 0;
  for (const r of measured) {
    if (y > 0 && y + rowHeight(r) / 2 > perColumn && column < columns - 1) {
      column++;
      y = 0;
    }
    const left = column * (widest + GAP_X * 2) - r.width / 2;
    r.row.forEach((id, i) =>
      placed.push({
        id,
        x: left + i * (NODE_WIDTH + GAP_X),
        y,
        width: NODE_WIDTH,
        height: r.heights[i],
      }),
    );
    y += rowHeight(r);
  }
  return placed;
}

/** Whether the steps form one simple chain (each step leads to the next). */
export function isChain(nodes: LayoutNode[], edges: LayoutEdge[]) {
  if (nodes.length < 2 || nodes.length > 10) return false;
  const ids = new Set(nodes.map((n) => n.id));
  const inside = edges.filter(
    (e) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target,
  );
  if (inside.length !== nodes.length - 1) return false;
  const next = new Map(inside.map((e) => [e.source, e.target]));
  const pointed = new Set(inside.map((e) => e.target));
  if (next.size !== inside.length || pointed.size !== inside.length)
    return false; // a step with two ways out or in is not a chain
  const starts = nodes.filter((n) => !pointed.has(n.id));
  if (starts.length !== 1) return false;
  let at = starts[0].id,
    visited = 1;
  while (next.has(at) && visited <= nodes.length) {
    at = next.get(at)!;
    visited++;
  }
  return visited === nodes.length;
}

export const CHAIN_WIDTH = 300;
/**
 * A chain of steps in a narrow, tall space (a docked panel): one wide box per
 * step, top to bottom, close together, so the text stays large.
 */
export function layoutChain(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
): Placed[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const next = new Map(edges.map((e) => [e.source, e.target]));
  const pointed = new Set(edges.map((e) => e.target));
  const placed: Placed[] = [];
  let at = nodes.find((n) => !pointed.has(n.id))?.id,
    y = 0;
  while (at && byId.has(at) && placed.length < nodes.length) {
    const height = 26 + Math.ceil(byId.get(at)!.label.length / 36) * 16;
    placed.push({ id: at, x: 0, y, width: CHAIN_WIDTH, height });
    y += height + 34;
    at = next.get(at);
  }
  return placed;
}

/**
 * Indented tree for narrow spaces: one item per line, each child indented under
 * its parent, like an outline. Any number of items stays readable.
 */
export function layoutTree(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  // Same call shape as layoutLayers; an outline fits any space.
  _aspect?: number,
): Placed[] {
  const ids = new Set(nodes.map((n) => n.id));
  const children = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  const hasParent = new Set<string>();
  for (const e of edges)
    if (ids.has(e.source) && ids.has(e.target) && e.source !== e.target) {
      children.get(e.source)!.push(e.target);
      hasParent.add(e.target);
    }
  const labels = new Map(nodes.map((n) => [n.id, n.label]));
  const placed: Placed[] = [];
  const seen = new Set<string>();
  let y = 0;
  const visit = (id: string, depth: number) => {
    if (seen.has(id)) return;
    seen.add(id);
    // One line per item; long labels wrap onto a second line.
    const height = labels.get(id)!.length > 30 ? 52 : 36;
    placed.push({ id, x: depth * 40, y, width: NODE_WIDTH + 40, height });
    y += height + 8;
    for (const child of children.get(id)!) visit(child, depth + 1);
  };
  for (const n of nodes) if (!hasParent.has(n.id)) visit(n.id, 0);
  for (const n of nodes) visit(n.id, 0);
  return placed;
}
