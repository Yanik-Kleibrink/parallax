/**
 * This file provides MapController, the class that controls how the map is drawn and which part of it is visible. It connects three parts:
 *
 * - Sigma draws the icons and the lines on a canvas. MapController determines their sizes, colors, and positions.
 * - React renders the preview of each node once, as a div above the canvas (see MapPreviews). MapController measures these divs and then moves, scales, shows, and hides them.
 * - A web worker computes at which zoom each preview opens, and how the nodes move to make room (see preview-plan.ts). MapController applies the result.
 *
 * Two other classes do parts of this: PreviewPlanner decides when the web worker has to compute a new plan, and MapCamera moves the map, e.g. to the results of a search. What is searched and focused is decided in Navigation.
 */

import type { NodeAttributes } from "@/providers";
import {
  adjustStateColor,
  FULL_MAP_SCALE,
  iconSize,
  PREVIEW_ICON,
  previewScale,
  type Point,
  type PreviewKind,
  type PreviewPlan,
  type Rect,
} from "@/utils";
import { MapCamera, prefersReducedMotion, type MapSigma } from "./MapCamera";
import { getKind, sameKeys } from "./MapData";
import { PreviewPlanner } from "./PreviewPlanner";

import type {
  EdgeDisplayData,
  NodeDisplayData,
  TouchCoords,
} from "sigma/types";

/**
 * The node that the user points at, that is selected in a list, or whose page is open.
 */
export type Focus = {
  key: string;
  // The node with its parents and children. All other nodes are dimmed.
  related: ReadonlySet<string>;
  // What marks the node itself: its preview, which opens even if there is no room for it, a highlighted icon, or nothing, as its page is open anyway.
  shownAs: "preview" | "highlight" | "none";
};

/**
 * What distinguishes nodes on the map at the moment. Both can be set at the same time, as the user can point at a node during a search. The focus then determines which nodes are dimmed.
 */
export type Emphasis = {
  focus: Focus | null;
  // The search results. All other nodes are dimmed, unless a node is focused.
  matches: ReadonlySet<string> | null;
};

/**
 * The preview of a node with its element in the page. The data identifies its content: it is measured again once that changes.
 */
export type PreviewElement = {
  key: string;
  kind: PreviewKind;
  weight: number;
  data: object;
  element: HTMLElement;
};

type PlacedPreview = PreviewElement & {
  width: number;
  height: number;
  open: boolean;
  // Where the preview is in the window of the map (px), or null while it is not visible.
  rect: Rect | null;
};

/**
 * How long (ms) the nodes take to the places that make room for the previews.
 */
const MOVE_DURATION = 400;

/**
 * The relative change of the scale from which on the sizes of the icons are computed again: while the user zooms, and while the layout changes the size of the graph.
 */
const ZOOM_TOLERANCE = 0.001;
const LAYOUT_TOLERANCE = 0.01;

const EDGE_COLOR = "black";
const DIMMED_EDGE_COLOR = "gray";

/**
 * The distance (px) to the edge of the map that is kept from a preview without enough room.
 */
const EDGE_DISTANCE = 4;

/**
 * Draws the previews of the nodes on the map.
 *
 * The previews are ordinary elements above the map. While the map moves, they are placed directly, without React, as this happens in every frame.
 */
export class MapController {
  // --- What is drawn: Sigma with the icons and lines, the previews, and what is emphasized.
  sigma: MapSigma;
  previews: Map<string, PlacedPreview> = new Map();
  emphasis: Emphasis = { focus: null, matches: null };

  // --- The current plan, which determines when each preview opens. The offsets are how far the nodes are moved to make room. They approach those of the plan step by step, with one step per frame.
  plan: PreviewPlan | null = null;
  offsets: Record<string, Point> = {};
  frame: number | null = null;

  // --- The parts of the work that other classes do.
  planner: PreviewPlanner;
  camera: MapCamera;

  // --- Values that are kept because they are needed for each node in each frame: the scale for which the sizes of the icons were last computed, and the muted colors.
  appliedScale: number = 0;
  mutedColors: Map<string, string> = new Map();

  constructor(sigma: MapSigma) {
    this.sigma = sigma;
    this.camera = new MapCamera(sigma);
    this.planner = new PreviewPlanner(
      sigma,
      () => ({
        previews: [...this.previews.values()],
        matches: this.emphasis.matches,
      }),
      (plan) => this.applyPlan(plan)
    );
  }

  /**
   * Take over the drawing of the nodes.
   * @returns A function that gives it back.
   */
  attach(): () => void {
    const { sigma } = this;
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
      this.findPreview(position) ?? findIcon.call(sigma, position);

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
    const place = () => this.placePreviews();
    sigma.getCamera().on("updated", resize);
    sigma.on("afterProcess", shift);
    sigma.on("afterRender", place);
    sigma.getTouchCaptor().on("touchmove", keepUpright);
    this.planner.start();

    return () => {
      sigma.getCamera().removeListener("updated", resize);
      sigma.removeListener("afterProcess", shift);
      sigma.removeListener("afterRender", place);
      sigma.getTouchCaptor().removeListener("touchmove", keepUpright);
      picker.getNodeAtPosition = findIcon;
      if (this.frame !== null) cancelAnimationFrame(this.frame);
      this.frame = null;
      this.planner.stop();
    };
  }

  /**
   * Set which nodes are emphasized. As search results are allowed to cover other nodes, new ones need another plan.
   */
  setEmphasis(emphasis: Emphasis) {
    if (!sameKeys(emphasis.matches, this.emphasis.matches)) {
      this.planner.outdated = true;
    }
    this.emphasis = emphasis;
    this.sigma.scheduleRefresh();
    if (this.planner.outdated) this.planner.request();
  }

  /**
   * Set the previews. Those that are new or whose content changed are measured.
   */
  setPreviews(previews: PreviewElement[]) {
    const placed = new Map<string, PlacedPreview>();
    const changed: PlacedPreview[] = [];
    for (const preview of previews) {
      const old = this.previews.get(preview.key);
      if (old && old.data === preview.data && old.element === preview.element) {
        placed.set(preview.key, old);
        continue;
      }
      const entry = {
        ...preview,
        width: 0,
        height: 0,
        open: old?.open ?? false,
        rect: null,
      };
      placed.set(preview.key, entry);
      changed.push(entry);
    }
    if (changed.length > 0 || placed.size !== this.previews.size) {
      this.planner.outdated = true;
    }
    this.previews = placed;
    this.measure(changed);
    this.placePreviews();
  }

  /**
   * Measure all previews again, e.g. once a font is loaded.
   */
  measureAll() {
    this.measure([...this.previews.values()]);
    this.planner.outdated = true;
    this.placePreviews();
  }

  /**
   * Measure the natural size of previews. All reading and writing is batched, so that the page is only laid out a few times.
   */
  measure(previews: PlacedPreview[]) {
    const texts = previews.map(({ element }) =>
      element.querySelector<HTMLElement>("[data-shrink]")
    );
    previews.forEach(({ element }, i) => {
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

    previews.forEach((preview) => {
      preview.width = preview.element.offsetWidth;
      preview.height = preview.element.offsetHeight;
    });
    previews.forEach((preview) => {
      preview.element.style.display = "none";
      preview.element.style.visibility = "";
      preview.rect = null;
    });
  }

  /**
   * Take over a plan from the worker.
   *
   * This changes no div directly. All of them are updated in placePreviews, which Sigma calls after each frame that it draws. It reads from the plan whether a preview is open, and from the offsets where its node is.
   */
  applyPlan(plan: PreviewPlan) {
    this.plan = plan;
    this.camera.maxScale = plan.maxScale;
    this.camera.limitZoom();
    this.moveNodes(plan.offsets);
  }

  /**
   * Move the nodes smoothly to the places that make room for the previews.
   *
   * Each step changes the offsets and lets Sigma draw a frame. Sigma then asks reduceNode for the positions of the icons and calls placePreviews, which moves the divs of the previews by the same offsets. Icons, lines, and previews hence always move together.
   * @param target The offsets at the end.
   */
  moveNodes(target: Record<string, Point>) {
    const from = this.offsets;
    const start = performance.now();
    const step = () => {
      const progress = prefersReducedMotion()
        ? 1
        : Math.min(1, (performance.now() - start) / MOVE_DURATION);
      const share = 1 - Math.pow(1 - progress, 3);
      const offsets: Record<string, Point> = {};
      for (const [key, { x, y }] of Object.entries(target)) {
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
   * Get the position of a node on the map, including its shift that makes room for the previews.
   */
  getPosition(key: string): Point | null {
    const graph = this.sigma.getGraph();
    if (!graph.hasNode(key)) return null;
    const { x, y } = graph.getNodeAttributes(key);
    const offset = this.offsets[key];
    return offset ? { x: x + offset.x, y: y + offset.y } : { x, y };
  }

  /**
   * Whether a node is dimmed, as others are emphasized.
   */
  isDimmed(key: string): boolean {
    const { focus, matches } = this.emphasis;
    if (focus) return !focus.related.has(key);
    return matches ? !matches.has(key) : false;
  }

  /**
   * Determine how Sigma draws the icon of a node. Sigma calls this for each node whenever it updates its data ("node reducer").
   * @param key The node.
   * @param data The attributes of the node in the graph, which stay unchanged.
   */
  reduceNode(key: string, data: NodeAttributes): Partial<NodeDisplayData> {
    const { focus, matches } = this.emphasis;
    const match = matches?.has(key) ?? false;
    const dimmed = this.isDimmed(key);
    const { x, y } = this.getPosition(key) ?? data;
    // Sigma takes half of the width.
    const size =
      iconSize(getKind(data), this.appliedScale || FULL_MAP_SCALE, match) / 2;

    return {
      x,
      y,
      size,
      type: data.type,
      // The image is not a display attribute of Sigma itself but of the program that draws the icons.
      ...({ image: data.image } as object),
      color: dimmed ? this.muteColor(data.color) : data.color,
      zIndex: dimmed ? 0 : data.zIndex + 1,
      highlighted: focus
        ? focus.shownAs === "highlight" && focus.key === key
        : match,
    };
  }

  /**
   * Determine how Sigma draws a line: it is dimmed if one of its ends is.
   */
  reduceEdge(key: string): Partial<EdgeDisplayData> {
    const graph = this.sigma.getGraph();
    if (!graph.hasEdge(key)) return {};
    const [source, target] = graph.extremities(key);
    const dimmed = this.isDimmed(source) || this.isDimmed(target);
    return { color: dimmed ? DIMMED_EDGE_COLOR : EDGE_COLOR };
  }

  /**
   * Get the color of a dimmed icon.
   */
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
  resizeIcons(tolerance: number = ZOOM_TOLERANCE) {
    const scale = this.camera.getScale();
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
   * Update the divs of all previews: show those that are open, put them at their nodes, and hide the others.
   *
   * This is the only place where they are shown and moved. Sigma calls it after each frame, i.e., whenever the map moves or zooms and in each step of moveNodes. The left edge and the middle of a preview are placed such that its icon covers the one that Sigma drew. A CSS transform moves and scales the preview as a whole, so that the browser does not have to lay out its text again.
   */
  placePreviews() {
    const scale = this.camera.getScale();
    if (!scale) return;
    // The size of the graph can change as well, e.g. while the layout runs.
    this.resizeIcons(LAYOUT_TOLERANCE);
    this.camera.limitZoom();

    const { focus, matches } = this.emphasis;
    this.previews.forEach((preview) => {
      const { key, element } = preview;
      const open = scale >= (this.plan?.opensAt[key] ?? Infinity);
      const focused = focus?.shownAs === "preview" && focus.key === key;
      const placement =
        open || focused ? this.getPlacement(preview, scale, open) : null;
      if (!placement) {
        this.hide(preview, open);
        return;
      }

      const { rect, size } = placement;
      const [left, top] = rect;
      if (!preview.rect) element.style.display = "block";
      preview.rect = rect;
      element.style.transform = `translate(${left}px, ${top}px) scale(${size})`;
      element.toggleAttribute("data-focused", focused);
      element.toggleAttribute("data-dimmed", this.isDimmed(key));
      element.toggleAttribute("data-match", matches?.has(key) ?? false);
      // Only a preview that just opened is animated, not one that moves into the window.
      if (open !== preview.open || (focused && !open)) {
        element.toggleAttribute("data-opening", true);
      }
      preview.open = open;
    });
  }

  /**
   * Compute where a preview is in the window of the map, and its size relative to its natural one.
   * @param preview The preview.
   * @param scale The scale of the map.
   * @param open Whether there is room for it. Otherwise, it is enlarged until it is readable, and kept within the map.
   * @returns The placement, or null if it is outside of the visible part of the map.
   */
  getPlacement(
    { key, kind, width, height }: PlacedPreview,
    scale: number,
    open: boolean
  ): { rect: Rect; size: number } | null {
    const position = this.getPosition(key);
    if (!position) return null;
    const map = this.sigma.getDimensions();
    const icon = this.sigma.graphToViewport(position);

    let size = previewScale(
      kind,
      scale,
      this.emphasis.matches?.has(key) ?? false
    );
    if (!open) {
      // Never wider than the map, which can be a small sidebar.
      const widest = (map.width - 2 * EDGE_DISTANCE) / width;
      size = Math.min(Math.max(size, 1), widest);
    }
    let left = icon.x - PREVIEW_ICON[kind].anchor * size;
    let top = icon.y - (height / 2) * size;
    if (!open) {
      const right = map.width - width * size - EDGE_DISTANCE;
      const bottom = map.height - height * size - EDGE_DISTANCE;
      left = Math.max(EDGE_DISTANCE, Math.min(left, right));
      top = Math.max(EDGE_DISTANCE, Math.min(top, bottom));
    }

    const rect: Rect = [left, top, left + width * size, top + height * size];
    const outside =
      rect[2] < 0 || left > map.width || rect[3] < 0 || top > map.height;
    return outside ? null : { rect, size };
  }

  /**
   * Hide a preview.
   * @param preview The preview.
   * @param open Whether it is open and only outside of the visible part of the map.
   */
  hide(preview: PlacedPreview, open: boolean) {
    preview.open = open;
    if (!preview.rect) return;
    preview.rect = null;
    preview.element.style.display = "none";
    preview.element.toggleAttribute("data-opening", false);
  }

  /**
   * Find the open preview at a point of the window of the map.
   */
  findPreview({ x, y }: Point): string | null {
    let found: string | null = null;
    this.previews.forEach(({ key, open, rect }) => {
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
    const positions = [...keys].flatMap((key) => this.getPosition(key) ?? []);
    this.camera.flyTo(positions, covered);
  }
}
