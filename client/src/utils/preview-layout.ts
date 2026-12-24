/**
 * This file contains the geometry of the previews on the map: how large the icon of a node is at some zoom, and from which zoom on there is room for its preview.
 *
 * It neither knows the graph nor the DOM, so that it can run in a web worker (see preview-layout.worker.ts).
 *
 * The zoom is always given as the scale of the map, i.e., the number of pixels per unit of the graph. It hence means the same in a small sidebar and on a large screen.
 */

/**
 * The kinds of nodes that differ in the design of their previews: large items (views, projects, ...), references, and tags.
 */
export type PreviewKind = "large" | "reference" | "tag";

export type Point = { x: number; y: number };

/**
 * A node with the size (px) of its preview at its natural size.
 */
export type PreviewNode = Point & {
  key: string;
  kind: PreviewKind;
  width: number;
  height: number;
  // The number of its descendants. Among nodes of the same kind, the preview of the node with more of them opens first.
  weight: number;
};

export type PreviewPlan = {
  // How far each node is moved (in units of the graph) to make room for the previews.
  offsets: Record<string, Point>;
  // The scale from which on the preview of a node is open.
  opensAt: Record<string, number>;
  // The scale from which on zooming in further opens (nearly) no more previews. On very large maps, some previews never fit.
  maxScale: number;
};

/**
 * The natural size (px) of the icon in a preview, and the distance of its center to the left edge of the preview.
 *
 * They have to agree with the constants in styles/abstracts/_map.scss.
 */
export const CARD_ICON: Record<PreviewKind, { size: number; anchor: number }> =
  {
    large: { size: 40, anchor: 31 },
    reference: { size: 40, anchor: 31 },
    tag: { size: 20, anchor: 22 },
  };

/**
 * Below this scale, the icons shrink with the map, so that a small map (e.g. in the sidebar) is a smaller copy of a large one instead of a crowded one.
 */
const FULL_MAP_SCALE = 0.45;

/**
 * The largest scale to which the search zooms in, where a single result is still shown with its surroundings.
 */
export const SEARCH_SCALE = 8;

/**
 * The size of an icon grows as a power of the scale: up to the size (px) at the given scale, where its preview is easy to read, and more slowly from there on.
 *
 * All exponents are below one, i.e., the icons grow more slowly than the map. This is what makes room for the previews while zooming in.
 */
const GROWTH: Record<
  PreviewKind,
  { scale: number; size: number; exponent: number; max: number }
> = {
  large: { scale: 5.5, size: 44, exponent: 0.22, max: 60 },
  reference: { scale: 5.5, size: 40, exponent: 0.44, max: 60 },
  tag: { scale: 3, size: 12, exponent: 0.445, max: 24 },
};

// The icons of search results grow faster, so that their previews are open where the search stops, also if the results are spread over the map.
const MATCH_GROWTH = { scale: 3, size: 40, exponent: 0.58, max: 60 };

const SLOW_EXPONENT = 0.4;

/**
 * The size of a preview, relative to its natural size, from which on it is readable.
 */
const READABLE: Record<PreviewKind, number> = {
  large: 0.75,
  reference: 0.68,
  tag: 0.48,
};

const MATCH_READABLE = 0.6;

/**
 * The scale at which all previews fit next to each other once the nodes are spread, and the one at which the previews of large items do.
 */
const SPREAD_SCALE = 6;
const LARGE_SPREAD_SCALE = 2.5;

/**
 * The bounds for the largest scale.
 */
export const MIN_MAX_SCALE = 7;
const MAX_MAX_SCALE = 20;

/**
 * The room (px) between two previews.
 */
const GAP = 3;

/**
 * How far (px) a preview that is already open may cover others while the nodes still move. Otherwise it would open and close all the time.
 */
const TOLERANCE = 6;

// The scales at which it is checked whether further previews fit.
const SCALES: number[] = [];
for (let scale = 0.8; scale <= MAX_MAX_SCALE; scale *= 1.05) {
  SCALES.push(scale);
}

/**
 * Get the width and height (px) of the icon of a node.
 * @param kind The kind of the node.
 * @param scale The scale of the map.
 * @param match Whether the node is a search result.
 */
export function iconSize(
  kind: PreviewKind,
  scale: number,
  match: boolean = false
): number {
  const growth = match && kind !== "tag" ? MATCH_GROWTH : GROWTH[kind];
  if (scale < FULL_MAP_SCALE) {
    return (iconSize(kind, FULL_MAP_SCALE, match) * scale) / FULL_MAP_SCALE;
  }
  const exponent = scale < growth.scale ? growth.exponent : SLOW_EXPONENT;
  return Math.min(
    growth.max,
    growth.size * Math.pow(scale / growth.scale, exponent)
  );
}

/**
 * Get the size of the preview of a node relative to its natural size.
 *
 * The icon in the preview is then exactly as large as the icon on the map.
 */
export function cardScale(
  kind: PreviewKind,
  scale: number,
  match: boolean = false
): number {
  return iconSize(kind, scale, match) / CARD_ICON[kind].size;
}

type Rect = [left: number, top: number, right: number, bottom: number];

function overlap(a: Rect, b: Rect, gap: number): boolean {
  return (
    a[0] - gap < b[2] &&
    a[2] + gap > b[0] &&
    a[1] - gap < b[3] &&
    a[3] + gap > b[1]
  );
}

/**
 * Get the area of the preview of a node, in pixels from the origin of the graph.
 */
function cardRect(
  node: PreviewNode,
  position: Point,
  scale: number,
  match: boolean
): Rect {
  const size = cardScale(node.kind, scale, match);
  const x = position.x * scale;
  const y = position.y * scale;
  const { anchor } = CARD_ICON[node.kind];
  return [
    x - anchor * size,
    y - (node.height / 2) * size,
    x + (node.width - anchor) * size,
    y + (node.height / 2) * size,
  ];
}

function iconRect(
  node: PreviewNode,
  position: Point,
  scale: number,
  match: boolean
): Rect {
  const half = iconSize(node.kind, scale, match) / 2;
  const x = position.x * scale;
  const y = position.y * scale;
  return [x - half, y - half, x + half, y + half];
}

/**
 * Move nodes that are too close to each other apart, so that their previews fit next to each other before the map is zoomed in very far.
 *
 * The algorithm looks at the map as it is at two fixed scales and works on the rectangles that the previews cover there:
 *
 * 1. At LARGE_SPREAD_SCALE, only the previews of large items are open. An icon of another node below such a preview moves up or down to its nearer edge.
 * 2. At SPREAD_SCALE, all previews should be open. In each round, every pair of overlapping previews is pushed apart, each of the two by 30% of the overlap, and along the axis in which they overlap less, as this is the shortest way. A push can cause new overlaps with other previews, so the rounds are repeated until nothing overlaps, at most 600 times.
 *
 * To find the overlapping pairs quickly, the nodes are sorted by x in each round. A preview is then only compared with the next ones, up to the width of the widest preview.
 *
 * Nodes only move because of an overlap and only until it is gone, so the map keeps its shape. As there is no randomness, the same nodes always get the same positions.
 * @param nodes The nodes, sorted by their keys.
 * @returns The new positions.
 */
function spread(nodes: PreviewNode[]): Point[] {
  const positions = nodes.map(({ x, y }) => ({ x, y }));

  // Keep the place of the previews of large items free, as they are the first to be read.
  nodes.forEach((large, i) => {
    if (large.kind !== "large") return;
    const area = cardRect(large, positions[i], LARGE_SPREAD_SCALE, false);
    nodes.forEach((node, j) => {
      if (node.kind === "large") return;
      const icon = iconRect(node, positions[j], LARGE_SPREAD_SCALE, false);
      if (!overlap(area, icon, GAP)) return;
      const up = positions[j].y < positions[i].y;
      const half = (icon[3] - icon[1]) / 2 + GAP + 1;
      positions[j].y =
        (up ? area[1] - half : area[3] + half) / LARGE_SPREAD_SCALE;
    });
  });

  // Now push overlapping previews apart, along the direction in which they overlap less.
  const sizes = nodes.map((node) => {
    const size = cardScale(node.kind, SPREAD_SCALE);
    const { anchor } = CARD_ICON[node.kind];
    return {
      left: anchor * size + GAP,
      right: (node.width - anchor) * size + GAP,
      half: (node.height / 2) * size + GAP,
    };
  });
  const xs = positions.map(({ x }) => x * SPREAD_SCALE);
  const ys = positions.map(({ y }) => y * SPREAD_SCALE);
  const order = nodes.map((_, i) => i);
  const reach = Math.max(0, ...sizes.map(({ left, right }) => left + right));

  for (let round = 0; round < 600; round++) {
    let overlaps = false;
    order.sort((a, b) => xs[a] - xs[b] || a - b);
    for (let p = 0; p < order.length; p++) {
      const i = order[p];
      for (let q = p + 1; q < order.length; q++) {
        const j = order[q];
        if (xs[j] - xs[i] > reach) break;
        const dy = sizes[i].half + sizes[j].half - Math.abs(ys[i] - ys[j]);
        if (dy <= 0) continue;
        const dx = sizes[i].right + sizes[j].left - (xs[j] - xs[i]);
        if (dx <= 0) continue;
        overlaps = true;
        if (dy <= dx) {
          const step = (ys[j] >= ys[i] ? 1 : -1) * dy * 0.3;
          ys[i] -= step;
          ys[j] += step;
        } else {
          xs[i] -= dx * 0.3;
          xs[j] += dx * 0.3;
        }
      }
    }
    if (!overlaps) break;
  }

  return nodes.map((_, i) => ({
    x: xs[i] / SPREAD_SCALE,
    y: ys[i] / SPREAD_SCALE,
  }));
}

/**
 * For each node, find the nodes that its preview could ever overlap, so that not all pairs have to be checked at each scale.
 */
function findNeighbors(
  nodes: PreviewNode[],
  positions: Point[],
  isMatch: boolean[]
): number[][] {
  // In units of the graph, a preview is largest at the scale at which it opens, as it grows more slowly than the map.
  const extents = nodes.map((node, i) => {
    const readable = isMatch[i] ? MATCH_READABLE : READABLE[node.kind];
    const scale =
      SCALES.find((s) => cardScale(node.kind, s, isMatch[i]) >= readable) ??
      MAX_MAX_SCALE;
    const [left, top, right] = cardRect(
      node,
      { x: 0, y: 0 },
      scale,
      isMatch[i]
    );
    return {
      left: (GAP - left) / scale,
      right: (GAP + right) / scale,
      half: (GAP - top) / scale,
    };
  });
  // Icons that are not open yet are obstacles as well, also at the smallest scale.
  const icon = Math.max(
    0,
    ...nodes.map(
      (node, i) => iconSize(node.kind, SCALES[0], isMatch[i]) / 2 / SCALES[0]
    )
  );
  const maxLeft = Math.max(icon, ...extents.map(({ left }) => left));
  const maxRight = Math.max(icon, ...extents.map(({ right }) => right));
  const maxHalf = Math.max(icon, ...extents.map(({ half }) => half));

  const order = nodes.map((_, i) => i);
  order.sort((a, b) => positions[a].x - positions[b].x);
  const neighbors: number[][] = nodes.map(() => []);
  order.forEach((i, p) => {
    const reach = Math.max(
      extents[i].right + maxLeft,
      maxRight + extents[i].left
    );
    const height = extents[i].half + maxHalf;
    for (const direction of [-1, 1]) {
      for (let q = p + direction; q >= 0 && q < order.length; q += direction) {
        const j = order[q];
        if (Math.abs(positions[j].x - positions[i].x) > reach) break;
        if (Math.abs(positions[j].y - positions[i].y) <= height) {
          neighbors[i].push(j);
        }
      }
    }
  });
  return neighbors;
}

/**
 * Determine from which scale on each preview is open.
 *
 * A preview opens at the first scale at which it is readable and covers neither an icon nor another open preview. It then stays open while zooming in further. As this does not depend on the part of the map that is visible, moving the map never opens or closes a preview.
 */
function findOpenings(
  nodes: PreviewNode[],
  positions: Point[],
  isMatch: boolean[],
  isOpen: boolean[]
): Map<number, number> {
  const openings = new Map<number, number>();
  const neighbors = findNeighbors(nodes, positions, isMatch);

  const rank: Record<PreviewKind, number> = { large: 0, tag: 1, reference: 2 };
  const order = nodes.map((_, i) => i);
  order.sort(
    (a, b) =>
      Number(isMatch[b]) - Number(isMatch[a]) ||
      Number(isOpen[b]) - Number(isOpen[a]) ||
      rank[nodes[a].kind] - rank[nodes[b].kind] ||
      nodes[b].weight - nodes[a].weight ||
      a - b
  );

  for (const scale of SCALES) {
    const icons = nodes.map((node, i) =>
      iconRect(node, positions[i], scale, isMatch[i])
    );
    const cards = nodes.map((node, i) =>
      cardRect(node, positions[i], scale, isMatch[i])
    );
    for (const i of order) {
      if (openings.has(i)) continue;
      const { kind } = nodes[i];
      const match = isMatch[i];
      if (
        cardScale(kind, scale, match) <
        (match ? MATCH_READABLE : READABLE[kind])
      ) {
        continue;
      }
      const gap = isOpen[i] ? -TOLERANCE : GAP;
      const blocked = neighbors[i].some((j) => {
        // Search results may cover all other nodes, which are dimmed.
        if (match && !isMatch[j]) return false;
        if (overlap(cards[i], icons[j], gap)) return true;
        // The place of a large item stays free, even if its preview does not fit yet.
        const reserved =
          openings.has(j) ||
          (!match && kind !== "large" && nodes[j].kind === "large");
        return reserved && overlap(cards[i], cards[j], gap);
      });
      if (!blocked) openings.set(i, scale);
    }
    if (openings.size === nodes.length) break;
  }
  return openings;
}

/**
 * Plan the previews of all nodes.
 * @param unsorted The nodes with their positions in the graph.
 * @param matches The search results, whose previews open first.
 * @param open The previews that are open and should stay so if possible, as the nodes still move.
 */
export function planPreviews(
  unsorted: PreviewNode[],
  matches: ReadonlySet<string> | null,
  open: ReadonlySet<string> | null
): PreviewPlan {
  const nodes = [...unsorted].sort((a, b) =>
    a.key < b.key ? -1 : a.key > b.key ? 1 : 0
  );
  const positions = spread(nodes);
  const isMatch = nodes.map(({ key }) => matches?.has(key) ?? false);
  const isOpen = nodes.map(({ key }) => open?.has(key) ?? false);
  const openings = findOpenings(nodes, positions, isMatch, isOpen);

  const scales = [...openings.values()].sort((a, b) => a - b);
  const last = scales[Math.floor(scales.length * 0.99)] ?? MIN_MAX_SCALE;

  return {
    offsets: Object.fromEntries(
      nodes.map(({ key, x, y }, i) => [
        key,
        { x: positions[i].x - x, y: positions[i].y - y },
      ])
    ),
    opensAt: Object.fromEntries(
      [...openings].map(([i, scale]) => [nodes[i].key, scale])
    ),
    maxScale: Math.min(MAX_MAX_SCALE, Math.max(MIN_MAX_SCALE, last * 1.15)),
  };
}
