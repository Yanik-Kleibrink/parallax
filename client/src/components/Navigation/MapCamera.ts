import type {
  EdgeAttributes,
  GraphAttributes,
  NodeAttributes,
} from "@/providers";
import { SEARCH_SCALE, SMALLEST_ZOOM_LIMIT, type Point } from "@/utils";

import type Sigma from "sigma";

export type MapSigma = Sigma<NodeAttributes, EdgeAttributes, GraphAttributes>;

/**
 * How long (ms) the map takes to move to other nodes.
 */
const FLIGHT_DURATION = 600;

/**
 * The room (in units of the graph) around the nodes to which the map moves.
 */
const FLIGHT_MARGIN = 45;

/**
 * The share of the height of the map that is used for these nodes at least, even if a list covers more of it.
 */
const MIN_FREE_HEIGHT = 1 / 3;

/**
 * Below this width or height (px), the map counts as not visible, e.g. while the sidebar is minimized.
 */
const MIN_VISIBLE_SIZE = 10;

/**
 * The relative change of the zoom limit that is ignored, as the size of the graph changes a little all the time while the layout runs.
 */
const LIMIT_TOLERANCE = 0.03;

/**
 * Whether the user asked the system for less motion.
 */
export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Controls which part of the map is visible.
 *
 * It wraps the camera of Sigma, whose zoom is relative to the size of the whole map, and works with the scale instead (see preview-plan.ts).
 */
export class MapCamera {
  sigma: MapSigma;

  /**
   * The scale at which zooming in ends, as (nearly) all previews are open.
   */
  maxScale: number = SMALLEST_ZOOM_LIMIT;

  constructor(sigma: MapSigma) {
    this.sigma = sigma;
  }

  /**
   * Get the scale of the map: the number of pixels per unit of the graph.
   *
   * @returns The scale, or 0 while the map is not visible.
   */
  getScale(): number {
    const { width, height } = this.sigma.getDimensions();
    if (width < MIN_VISIBLE_SIZE || height < MIN_VISIBLE_SIZE) return 0;
    const scale = this.sigma.getGraphToViewportRatio();
    return Number.isFinite(scale) ? scale : 0;
  }

  /**
   * Get the scale at which the whole map is visible.
   */
  getWholeMapScale(): number {
    return this.getScale() * this.sigma.getCamera().getState().ratio;
  }

  /**
   * Make Sigma stop zooming in at the largest scale. This has to be repeated when the size of the map or of the graph changes.
   */
  limitZoom() {
    const wholeMap = this.getWholeMapScale();
    if (!wholeMap) return;
    const limit = Math.min(1, wholeMap / this.maxScale);
    const current = this.sigma.getSetting("minCameraRatio") ?? 0;
    if (Math.abs(limit - current) > LIMIT_TOLERANCE * limit) {
      this.sigma.setSetting("minCameraRatio", limit);
    }
  }

  /**
   * Move the map such that it shows the given positions.
   * @param positions The positions in the graph.
   * @param covered The height (px) at the bottom of the map that other elements cover.
   */
  flyTo(positions: Point[], covered: number) {
    const wholeMap = this.getWholeMapScale();
    if (!wholeMap || positions.length === 0) return;
    const xs = positions.map(({ x }) => x);
    const ys = positions.map(({ y }) => y);
    const [left, right] = [Math.min(...xs), Math.max(...xs)];
    const [bottom, top] = [Math.min(...ys), Math.max(...ys)];

    const { width, height } = this.sigma.getDimensions();
    const free = Math.max(height - covered, height * MIN_FREE_HEIGHT);
    const target = Math.min(
      SEARCH_SCALE,
      this.maxScale,
      width / (right - left + 2 * FLIGHT_MARGIN),
      free / (top - bottom + 2 * FLIGHT_MARGIN)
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

  /**
   * Move the map smoothly, or at once if the user prefers reduced motion.
   * @param state The part of the map to show, as the state of Sigma's camera: x and y are its center, where 0.5 is the center of the whole map, and the ratio is its size relative to the whole map.
   */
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
