import type { Point, PreviewNode, PreviewPlan } from "@/utils";
import { mostlyBelow } from "@/utils/percentile";
import type { MapSigma } from "./MapCamera";

/**
 * How often (ms) it is checked whether the previews have to be planned again, and how often at most this happens while the layout moves the nodes.
 */
const CHECK_INTERVAL = 700;
const MOVING_INTERVAL = 3000;

/**
 * While the layout moves the nodes, the worker rests this many times longer than the last plan took.
 */
const REST_FACTOR = 4;

/**
 * How far most nodes move (in units of the graph) between two checks: below the first one, the layout is at rest, and above the second one, it is still forming, so that planning would be in vain.
 */
const REST_DISTANCE = 0.3;
const UNSETTLED_DISTANCE = 15;

/**
 * What a plan depends on, apart from the positions of the nodes.
 */
type PlanInput = {
  previews: (Omit<PreviewNode, "x" | "y"> & { open: boolean })[];
  // The search results.
  matches: ReadonlySet<string> | null;
};

/**
 * Decides when the previews have to be planned (see preview-plan.ts) and lets a web worker do it.
 */
export class PreviewPlanner {
  sigma: MapSigma;
  getInput: () => PlanInput;
  onPlan: (plan: PreviewPlan) => void;

  // --- The worker that computes the plans, whether it is computing one, and whether it has computed one before.
  worker: Worker | null = null;
  planning: boolean = false;
  planned: boolean = false;

  // --- What the latest plan was requested for. This is compared with the current state to decide whether another plan is needed.
  // Set if the previews or the search results changed since then.
  outdated: boolean = false;
  plannedPositions: Map<string, Point> = new Map();
  // Whether the layout moved the nodes at that time. The plan then also depends on the previews that were open before.
  plannedWhileMoving: boolean = false;
  // When it was requested, and how long it took (ms).
  plannedAt: number = 0;
  planDuration: number = 0;

  // --- The regular check of whether the layout still moves the nodes: the positions at the last check, and how far most nodes had moved since the one before.
  timer: ReturnType<typeof setInterval> | null = null;
  checkedPositions: Map<string, Point> = new Map();
  moved: number = Infinity;

  /**
   * @param sigma The map.
   * @param getInput Gets the previews and the search results.
   * @param onPlan Called with each new plan.
   */
  constructor(
    sigma: MapSigma,
    getInput: () => PlanInput,
    onPlan: (plan: PreviewPlan) => void
  ) {
    this.sigma = sigma;
    this.getInput = getInput;
    this.onPlan = onPlan;
  }

  /**
   * Start the worker and the regular check.
   */
  start() {
    this.worker = new Worker(
      new URL("../../utils/preview-plan.worker.ts", import.meta.url),
      { type: "module" }
    );
    this.worker.onmessage = ({ data }: MessageEvent<PreviewPlan>) => {
      this.planning = false;
      this.planned = true;
      this.planDuration = performance.now() - this.plannedAt;
      this.onPlan(data);
    };
    this.worker.onerror = (event) => {
      // Without a worker, no further plans are requested. Previews then only open at the node that the user points at.
      console.error("Planning the previews of the map failed:", event.message);
      this.worker?.terminate();
      this.worker = null;
      this.planning = false;
    };
    this.timer = setInterval(() => this.check(), CHECK_INTERVAL);
  }

  stop() {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.worker?.terminate();
    this.worker = null;
    this.planning = false;
    this.outdated = true;
  }

  /**
   * Check how far the nodes moved since the last check, and request a plan if needed. This is called regularly.
   */
  check() {
    const positions = this.getGraphPositions();
    this.moved = movedDistance(this.checkedPositions, positions);
    this.checkedPositions = positions;
    this.request(positions);
  }

  /**
   * Get the positions of the nodes as the layout computed them, i.e., without moving them for the previews.
   */
  getGraphPositions(): Map<string, Point> {
    const positions = new Map<string, Point>();
    this.sigma.getGraph().forEachNode((key, { x, y }) => {
      positions.set(key, { x, y });
    });
    return positions;
  }

  /**
   * Request a plan from the worker, but only if the latest one does not fit the current state anymore.
   *
   * This is the only place where plans are requested. It is called regularly and when the search results change. A new plan is needed
   *
   * - if the previews or the search results changed, or
   * - if the layout moved the nodes. While it does, plans are made less often, and none while the map is still forming. Once it is at rest, a last one is made for the final positions.
   *
   * @param positions The current positions of the nodes.
   */
  request(positions: Map<string, Point> = this.getGraphPositions()) {
    if (this.planning || !this.worker || !this.isNeeded(positions)) return;
    const { previews, matches } = this.getInput();
    if (previews.length === 0) return;

    const nodes: PreviewNode[] = [];
    previews.forEach(({ key, kind, width, height, weight }) => {
      const position = positions.get(key);
      if (position) {
        nodes.push({ key, kind, width, height, weight, ...position });
      }
    });
    const moving = this.moved > REST_DISTANCE;
    const open = previews.filter((preview) => preview.open);

    this.planning = true;
    this.outdated = false;
    this.plannedPositions = positions;
    this.plannedAt = performance.now();
    this.plannedWhileMoving = moving;
    this.worker.postMessage({
      nodes,
      matches,
      open: moving ? new Set(open.map(({ key }) => key)) : null,
    });
  }

  /**
   * Whether a new plan is needed (see request).
   */
  isNeeded(positions: Map<string, Point>): boolean {
    const forming = this.moved > UNSETTLED_DISTANCE;
    // New previews and search results are shown even while the map is forming, but not before there is any plan.
    if (this.outdated) return this.planned || !forming;
    if (forming) return false;

    if (this.moved > REST_DISTANCE) {
      const pause = Math.max(MOVING_INTERVAL, REST_FACTOR * this.planDuration);
      return performance.now() - this.plannedAt >= pause;
    }
    return (
      this.plannedWhileMoving ||
      movedDistance(this.plannedPositions, positions) >= REST_DISTANCE
    );
  }
}

/**
 * Get how far most nodes moved, or infinity if there were none before.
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
  return distances.length === 0 ? Infinity : mostlyBelow(distances);
}
