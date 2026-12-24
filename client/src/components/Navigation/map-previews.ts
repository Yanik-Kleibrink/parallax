import {
  isLargeItem,
  type EdgeAttributes,
  type GraphAttributes,
  type NodeAttributes,
} from "@/providers";
import {
  adjustStateColor,
  CARD_ICON,
  cardScale,
  iconSize,
  MIN_MAX_SCALE,
  SEARCH_SCALE,
  type Point,
  type PreviewKind,
  type PreviewNode,
  type PreviewPlan,
} from "@/utils";

import type Sigma from "sigma";
import type {
  EdgeDisplayData,
  NodeDisplayData,
  TouchCoords,
} from "sigma/types";

type MapSigma = Sigma<NodeAttributes, EdgeAttributes, GraphAttributes>;

/**
 * What distinguishes the nodes on the map at the moment.
 */
export type Emphasis = {
  // The focused node with its parents and children. All other nodes are dimmed.
  related: ReadonlySet<string> | null;
  // The search results. All other nodes are dimmed, unless a node is focused.
  matches: ReadonlySet<string> | null;
  // The node whose preview is open even if there is no room for it.
  preview: string | null;
  // The node that is marked on the map.
  highlight: string | null;
};

/**
 * The preview of a node with its element in the page. The data identifies its content: it is measured again once that changes.
 */
export type Card = {
  key: string;
  kind: PreviewKind;
  weight: number;
  data: object;
  element: HTMLElement;
};

type PlacedCard = Card & {
  width: number;
  height: number;
  open: boolean;
  // Where the preview is in the window of the map (px), or null while it is not visible.
  rect: [number, number, number, number] | null;
};

/**
 * How often (ms) it is checked whether the previews have to be planned again, and how often at most this happens while the layout moves the nodes.
 */
const CHECK_INTERVAL = 700;
const MOVING_INTERVAL = 3000;

/**
 * How long (ms) the nodes take to the places that make room for the previews.
 */
const MOVE_DURATION = 400;

/**
 * How far most nodes move (in units of the graph) between two checks: below the first one, the layout is at rest, and above the second one, it is still forming, so that planning would be in vain.
 */
const REST_DISTANCE = 0.3;
const UNSETTLED_DISTANCE = 15;

const FLIGHT_DURATION = 600;

/**
 * Draws the previews of the nodes on the map.
 *
 * The previews are ordinary elements above the map. While the map moves, they are placed directly, without React, as this happens in every frame.
 */
export class MapPreviews {
  sigma: MapSigma;
  cards: Map<string, PlacedCard> = new Map();
  emphasis: Emphasis = {
    related: null,
    matches: null,
    preview: null,
    highlight: null,
  };

  plan: PreviewPlan | null = null;
  offsets: Record<string, Point> = {};
  worker: Worker | null = null;
  planning: boolean = false;
  // Set if the cards or the search results changed since the last plan.
  outdated: boolean = false;
  plannedPositions: Map<string, Point> = new Map();
  plannedAt: number = 0;
  planDuration: number = 0;
  // Such a plan depends on the previews that were open before.
  plannedWhileMoving: boolean = false;
  checkedPositions: Map<string, Point> = new Map();
  // How far most nodes moved between the last two checks.
  moved: number = Infinity;

  // The scale for which the sizes of the icons were last computed.
  appliedScale: number = 0;
  mutedColors: Map<string, string> = new Map();
  frame: number | null = null;
  timer: ReturnType<typeof setInterval> | null = null;

  constructor(sigma: MapSigma) {
    this.sigma = sigma;
  }

  /**
   * Take over the drawing of the nodes.
   * @returns A function that gives it back.
   */
  attach(): () => void {
    const { sigma } = this;
    this.worker = new Worker(
      new URL("../../utils/preview-layout.worker.ts", import.meta.url),
      { type: "module" }
    );
    this.worker.onmessage = ({ data }: MessageEvent<PreviewPlan>) =>
      this.applyPlan(data);
    this.worker.onerror = (event) => {
      console.error("Planning the previews of the map failed:", event.message);
      this.planning = false;
    };

    sigma.setSettings({
      nodeReducer: (key, data) => this.reduceNode(key, data),
      edgeReducer: (key) => this.reduceEdge(key),
    });

    // Sigma only finds nodes at their icons. An open preview belongs to its node as well.
    const picker = sigma as unknown as {
      getNodeAtPosition: (position: Point) => string | null;
    };
    const findIcon = picker.getNodeAtPosition;
    picker.getNodeAtPosition = (position) =>
      this.findCard(position) ?? findIcon.call(sigma, position);

    const resize = () => this.resizeIcons();
    const shift = () => this.shiftNodes();
    const keepUpright = ({ touches }: TouchCoords) => {
      // Sigma would turn the map with the fingers and move it wrongly if turning is off.
      if (touches.length !== 2) return;
      const [a, b] = touches;
      sigma.getTouchCaptor().startTouchesAngle = Math.atan2(
        b.y - a.y,
        b.x - a.x
      );
    };
    const place = () => this.placeCards();
    sigma.getCamera().on("updated", resize);
    sigma.on("afterProcess", shift);
    sigma.on("afterRender", place);
    sigma.getTouchCaptor().on("touchmove", keepUpright);
    this.timer = setInterval(() => this.checkPlan(), CHECK_INTERVAL);

    return () => {
      sigma.getCamera().removeListener("updated", resize);
      sigma.removeListener("afterProcess", shift);
      sigma.removeListener("afterRender", place);
      sigma.getTouchCaptor().removeListener("touchmove", keepUpright);
      picker.getNodeAtPosition = findIcon;
      if (this.timer !== null) clearInterval(this.timer);
      if (this.frame !== null) cancelAnimationFrame(this.frame);
      this.frame = null;
      this.worker?.terminate();
      this.worker = null;
      this.planning = false;
      this.outdated = true;
    };
  }

  /**
   * Get the scale of the map: the number of pixels per unit of the graph.
   *
   * @returns The scale, or 0 while the map is not visible.
   */
  getScale(): number {
    const { width, height } = this.sigma.getDimensions();
    if (width < 10 || height < 10) return 0;
    const scale = this.sigma.getGraphToViewportRatio();
    return Number.isFinite(scale) ? scale : 0;
  }

  setEmphasis(emphasis: Emphasis) {
    if (!sameKeys(emphasis.matches, this.emphasis.matches)) {
      this.outdated = true;
    }
    this.emphasis = emphasis;
    this.sigma.scheduleRefresh();
    if (this.outdated) this.updatePlan();
  }

  /**
   * Set the previews. Those that are new or whose content changed are measured.
   */
  setCards(cards: Card[]) {
    const placed = new Map<string, PlacedCard>();
    const changed: PlacedCard[] = [];
    for (const card of cards) {
      const old = this.cards.get(card.key);
      if (old && old.data === card.data && old.element === card.element) {
        placed.set(card.key, old);
        continue;
      }
      const entry = {
        ...card,
        width: 0,
        height: 0,
        open: old?.open ?? false,
        rect: null,
      };
      placed.set(card.key, entry);
      changed.push(entry);
    }
    if (changed.length > 0 || placed.size !== this.cards.size) {
      this.outdated = true;
    }
    this.cards = placed;
    this.measure(changed);
    this.placeCards();
  }

  /**
   * Measure all previews again, e.g. once a font is loaded.
   */
  measureAll() {
    this.measure([...this.cards.values()]);
    this.outdated = true;
    this.placeCards();
  }

  /**
   * Measure the natural size of previews. All reading and writing is batched, so that the page is only laid out a few times.
   */
  measure(cards: PlacedCard[]) {
    const texts = cards.map(({ element }) =>
      element.querySelector<HTMLElement>("[data-shrink]")
    );
    cards.forEach(({ element }, i) => {
      element.style.transform = "none";
      element.style.visibility = "hidden";
      element.style.display = "block";
      if (texts[i]) texts[i].style.width = "";
    });

    // A text that wraps takes all the width it may take. The preview should only be as wide as the longest line.
    const widths = texts.map((text) => {
      if (!text) return 0;
      let width = 0;
      for (const line of text.children) {
        const range = document.createRange();
        range.selectNodeContents(line);
        width = Math.max(width, range.getBoundingClientRect().width);
      }
      return width;
    });
    texts.forEach((text, i) => {
      if (text) text.style.width = `${Math.ceil(widths[i]) + 1}px`;
    });

    cards.forEach((card) => {
      card.width = card.element.offsetWidth;
      card.height = card.element.offsetHeight;
    });
    cards.forEach((card) => {
      card.element.style.display = "none";
      card.element.style.visibility = "";
      card.rect = null;
    });
  }

  /**
   * Check how far the nodes moved since the last check.
   */
  checkPlan() {
    const positions = this.getGraphPositions();
    this.moved = movedDistance(this.checkedPositions, positions);
    this.checkedPositions = positions;
    this.updatePlan();
  }

  getGraphPositions(): Map<string, Point> {
    const positions = new Map<string, Point>();
    this.sigma.getGraph().forEachNode((key, { x, y }) => {
      positions.set(key, { x, y });
    });
    return positions;
  }

  /**
   * Plan the previews again if the nodes, the previews, or the search results changed, but not while the layout is still forming.
   */
  updatePlan() {
    const { moved } = this;
    const moving = moved > REST_DISTANCE;
    const positions = this.getGraphPositions();

    if (this.planning || !this.worker || this.cards.size === 0) return;
    if (!this.outdated) {
      if (moved > UNSETTLED_DISTANCE) return;
      if (
        moving &&
        performance.now() - this.plannedAt <
          Math.max(MOVING_INTERVAL, 4 * this.planDuration)
      ) {
        return;
      }
      // Once the layout is at rest, the last plan is made for the final positions.
      if (
        !moving &&
        !this.plannedWhileMoving &&
        movedDistance(this.plannedPositions, positions) < REST_DISTANCE
      ) {
        return;
      }
    } else if (!this.plan && moved > UNSETTLED_DISTANCE) {
      return;
    }

    const nodes: PreviewNode[] = [];
    this.cards.forEach(({ key, kind, width, height, weight }) => {
      const position = positions.get(key);
      if (position) {
        nodes.push({ key, kind, width, height, weight, ...position });
      }
    });
    this.planning = true;
    this.outdated = false;
    this.plannedPositions = positions;
    this.plannedAt = performance.now();
    this.plannedWhileMoving = moving;
    this.worker.postMessage({
      nodes,
      matches: this.emphasis.matches,
      open: moving ? this.getOpenCards() : null,
    });
  }

  getOpenCards(): Set<string> {
    return new Set(
      [...this.cards.values()].filter(({ open }) => open).map(({ key }) => key)
    );
  }

  applyPlan(plan: PreviewPlan) {
    this.planning = false;
    this.planDuration = performance.now() - this.plannedAt;
    this.plan = plan;
    this.limitZoom();

    // Move the nodes smoothly to their new places.
    const from = this.offsets;
    const start = performance.now();
    const step = () => {
      const progress = prefersReducedMotion()
        ? 1
        : Math.min(1, (performance.now() - start) / MOVE_DURATION);
      const share = 1 - Math.pow(1 - progress, 3);
      const offsets: Record<string, Point> = {};
      for (const [key, { x, y }] of Object.entries(plan.offsets)) {
        const old = from[key] ?? { x: 0, y: 0 };
        offsets[key] = {
          x: old.x + (x - old.x) * share,
          y: old.y + (y - old.y) * share,
        };
      }
      this.offsets = offsets;
      this.sigma.scheduleRefresh();
      this.frame = progress < 1 ? requestAnimationFrame(step) : null;
    };
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    step();
  }

  /**
   * Stop zooming in once all previews are open.
   */
  limitZoom() {
    const scale = this.getScale();
    if (!scale) return;
    const wholeMap = scale * this.sigma.getCamera().getState().ratio;
    const limit = Math.min(
      1,
      wholeMap / (this.plan?.maxScale ?? MIN_MAX_SCALE)
    );
    const current = this.sigma.getSetting("minCameraRatio") ?? 0;
    // While the layout runs, the size of the graph changes a little all the time.
    if (Math.abs(limit - current) > 0.03 * limit) {
      this.sigma.setSetting("minCameraRatio", limit);
    }
  }

  /**
   * Get the position of a node on the map, including its shift that makes room for the previews.
   */
  getPosition(key: string): Point | null {
    const graph = this.sigma.getGraph();
    if (!graph.hasNode(key)) return null;
    const { x, y } = graph.getNodeAttributes(key);
    const offset = this.offsets[key];
    return offset ? { x: x + offset.x, y: y + offset.y } : { x, y };
  }

  isDimmed(key: string): boolean {
    const { related, matches } = this.emphasis;
    if (related) return !related.has(key);
    return matches ? !matches.has(key) : false;
  }

  reduceNode(key: string, data: NodeAttributes): Partial<NodeDisplayData> {
    const { related, matches, highlight } = this.emphasis;
    const match = matches?.has(key) ?? false;
    const dimmed = this.isDimmed(key);
    const offset = this.offsets[key];
    // Sigma takes half of the width.
    const size = iconSize(kindOf(data), this.appliedScale || 0.45, match) / 2;

    return {
      x: data.x + (offset?.x ?? 0),
      y: data.y + (offset?.y ?? 0),
      size,
      type: data.type,
      // The image is not a display attribute of Sigma itself but of the program that draws the icons.
      ...({ image: data.image } as object),
      color: dimmed ? this.muteColor(data.color) : data.color,
      zIndex: dimmed ? 0 : data.zIndex + 1,
      highlighted: key === highlight || (match && !related),
    };
  }

  reduceEdge(key: string): Partial<EdgeDisplayData> {
    const graph = this.sigma.getGraph();
    if (!graph.hasEdge(key)) return {};
    const [source, target] = graph.extremities(key);
    const dimmed = this.isDimmed(source) || this.isDimmed(target);
    return { color: dimmed ? "gray" : "black" };
  }

  muteColor(color: string): string {
    let muted = this.mutedColors.get(color);
    if (muted === undefined) {
      muted = adjustStateColor(color, true);
      this.mutedColors.set(color, muted);
    }
    return muted;
  }

  /**
   * Move the nodes and their edges to the places that make room for the previews.
   *
   * Sigma ignores the positions of the node reducer whenever it processes the whole graph, but not when it only updates parts of it.
   */
  shiftNodes() {
    if (!this.plan) return;
    const graph = this.sigma.getGraph();
    this.sigma.refresh({
      partialGraph: { nodes: graph.nodes(), edges: graph.edges() },
      skipIndexation: true,
      schedule: true,
    });
  }

  /**
   * Adapt the size of the icons to the zoom.
   * @param tolerance The relative change of the scale that is ignored.
   */
  resizeIcons(tolerance: number = 0.001) {
    const scale = this.getScale();
    if (!scale || Math.abs(scale / this.appliedScale - 1) < tolerance) return;
    this.appliedScale = scale;
    try {
      this.sigma.refresh({
        partialGraph: { nodes: this.sigma.getGraph().nodes() },
        skipIndexation: true,
        schedule: true,
      });
    } catch {
      // Sigma has not drawn a new node yet.
      this.sigma.scheduleRefresh();
    }
  }

  /**
   * Put every preview at its node.
   */
  placeCards() {
    const scale = this.getScale();
    if (!scale) return;
    // The size of the graph can change as well, e.g. while the layout runs.
    this.resizeIcons(0.01);
    this.limitZoom();

    const { width, height } = this.sigma.getDimensions();
    const origin = this.sigma.graphToViewport({ x: 0, y: 0 });
    const { matches, preview } = this.emphasis;

    this.cards.forEach((card) => {
      const { key, kind, element } = card;
      const position = this.getPosition(key);
      const open = scale >= (this.plan?.opensAt[key] ?? Infinity) * 0.999;
      const focused = key === preview;

      if (!position || !(open || focused)) {
        this.hide(card, open);
        return;
      }

      const match = matches?.has(key) ?? false;
      let size = cardScale(kind, scale, match);
      if (focused && !open) {
        // Never wider than the map, which can be a small sidebar.
        size = Math.min(Math.max(size, 1), (width - 8) / card.width);
      }
      let left = origin.x + position.x * scale - CARD_ICON[kind].anchor * size;
      let top = origin.y - position.y * scale - (card.height / 2) * size;
      if (focused && !open) {
        // Keep it within the map.
        left = Math.max(4, Math.min(left, width - card.width * size - 4));
        top = Math.max(4, Math.min(top, height - card.height * size - 4));
      }
      const right = left + card.width * size;
      const bottom = top + card.height * size;
      if (right < 0 || left > width || bottom < 0 || top > height) {
        this.hide(card, open);
        return;
      }

      if (!card.rect) element.style.display = "block";
      card.rect = [left, top, right, bottom];
      element.style.transform = `translate(${left}px, ${top}px) scale(${size})`;
      element.toggleAttribute("data-focused", focused);
      element.toggleAttribute("data-dimmed", this.isDimmed(key));
      element.toggleAttribute("data-match", match);
      // Only a preview that just opened is animated, not one that moves into the window.
      if (open !== card.open || (focused && !open)) {
        element.toggleAttribute("data-opening", true);
      }
      card.open = open;
    });
  }

  hide(card: PlacedCard, open: boolean) {
    card.open = open;
    if (!card.rect) return;
    card.rect = null;
    card.element.style.display = "none";
    card.element.toggleAttribute("data-opening", false);
  }

  /**
   * Find the open preview at a point of the window of the map.
   */
  findCard({ x, y }: Point): string | null {
    let found: string | null = null;
    this.cards.forEach(({ key, open, rect }) => {
      if (!open || !rect) return;
      const [left, top, right, bottom] = rect;
      if (x < left || x > right || y < top || y > bottom) return;
      // Search results are above all others.
      if (found === null || this.emphasis.matches?.has(key)) found = key;
    });
    return found;
  }

  /**
   * Move the map such that it shows the given nodes.
   * @param keys The nodes.
   * @param covered The height (px) at the bottom of the map that other elements cover.
   */
  flyTo(keys: Iterable<string>, covered: number) {
    const scale = this.getScale();
    if (!scale) return;
    let left = Infinity;
    let right = -Infinity;
    let bottom = Infinity;
    let top = -Infinity;
    for (const key of keys) {
      const position = this.getPosition(key);
      if (!position) continue;
      left = Math.min(left, position.x);
      right = Math.max(right, position.x);
      bottom = Math.min(bottom, position.y);
      top = Math.max(top, position.y);
    }
    if (left === Infinity) return;

    const margin = 45;
    const { width, height } = this.sigma.getDimensions();
    const free = Math.max(height - covered, height / 3);
    const camera = this.sigma.getCamera().getState();
    const wholeMap = scale * camera.ratio;
    const target = Math.min(
      Math.max(SEARCH_SCALE, wholeMap),
      Math.max(this.plan?.maxScale ?? MIN_MAX_SCALE, wholeMap),
      width / (right - left + 2 * margin),
      free / (top - bottom + 2 * margin)
    );
    if (target <= wholeMap) {
      this.flyHome();
      return;
    }
    const center = {
      x: (left + right) / 2,
      y: (bottom + top) / 2 - (height - free) / 2 / target,
    };
    this.fly({
      ...this.sigma.viewportToFramedGraph(this.sigma.graphToViewport(center)),
      ratio: wholeMap / target,
    });
  }

  /**
   * Show the whole map.
   */
  flyHome() {
    this.fly({ x: 0.5, y: 0.5, ratio: 1 });
  }

  fly(state: Point & { ratio: number }) {
    const camera = this.sigma.getCamera();
    if (prefersReducedMotion()) {
      camera.setState(state);
    } else {
      camera.animate(state, {
        duration: FLIGHT_DURATION,
        easing: "cubicInOut",
      });
    }
  }
}

/**
 * Whether two sets have the same elements.
 */
export function sameKeys(
  a: ReadonlySet<string> | null,
  b: ReadonlySet<string> | null
): boolean {
  if (a === null || b === null) return a === b;
  return a.size === b.size && [...a].every((key) => b.has(key));
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Get the 90th percentile of the distances that the nodes moved, or infinity if there were none before.
 */
function movedDistance(
  before: Map<string, Point>,
  after: Map<string, Point>
): number {
  const distances: number[] = [];
  after.forEach(({ x, y }, key) => {
    const old = before.get(key);
    if (old) distances.push(Math.hypot(x - old.x, y - old.y));
  });
  if (distances.length === 0) return Infinity;
  distances.sort((a, b) => a - b);
  return distances[Math.floor(distances.length * 0.9)];
}

export function kindOf({
  flavor,
}: Pick<NodeAttributes, "flavor">): PreviewKind {
  if (flavor === "Tag" || flavor === "Unknown") return "tag";
  return isLargeItem(flavor) ? "large" : "reference";
}
