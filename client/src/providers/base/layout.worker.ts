import iterate from "graphology-layout-forceatlas2/iterate";

import type { LayoutPhase } from "@/models/cached-positions";
import type { LayoutProgress, LayoutRequest } from "./layout";

/**
 * The values per node in the matrix of ForceAtlas2, which starts with the position of the node.
 */
const VALUES_PER_NODE = 10;

/**
 * The layout is checked for rest after this number of iterations.
 */
const ITERATIONS_PER_CHECK = 100;

/**
 * For each phase of the layout, how far nodes may still move between two checks, relative to the radius of the map, once it is at rest.
 *
 * The rough phase finds the shape of the map. It is fast, as it approximates the forces of distant nodes, and as the nodes may pass through each other instead of getting stuck. The approximation ignores the sizes of the nodes, so they end up too close to each other. The exact phase then makes room for them.
 */
const REST: Record<LayoutPhase, number> = { rough: 0.005, exact: 0.0015 };

/**
 * The number of checks in a row for which the nodes have to be at rest.
 */
const CHECKS_AT_REST = 3;

/**
 * The time (ms) after which a phase ends in any case, as some graphs never come to rest. Graphs with thousands of nodes need several minutes.
 */
const MAX_PHASE_DURATION = 300000;

/**
 * How often (ms) the positions are sent.
 */
const PROGRESS_INTERVAL = 100;

/**
 * Get the 90th percentile of the distances that the given nodes moved.
 */
function movedDistance(
  nodes: number[],
  before: Float32Array,
  after: Float32Array
): number {
  if (nodes.length === 0) return 0;
  const distances = nodes.map((node) => {
    const i = node * VALUES_PER_NODE;
    return Math.hypot(after[i] - before[i], after[i + 1] - before[i + 1]);
  });
  distances.sort((a, b) => a - b);
  return distances[Math.floor(distances.length * 0.9)];
}

/**
 * Get the root mean square of the distances of the nodes to their center.
 */
function radius(matrix: Float32Array): number {
  const count = matrix.length / VALUES_PER_NODE;
  let x = 0;
  let y = 0;
  for (let i = 0; i < matrix.length; i += VALUES_PER_NODE) {
    x += matrix[i] / count;
    y += matrix[i + 1] / count;
  }
  let sum = 0;
  for (let i = 0; i < matrix.length; i += VALUES_PER_NODE) {
    sum += (matrix[i] - x) ** 2 + (matrix[i + 1] - y) ** 2;
  }
  return Math.sqrt(sum / count);
}

/**
 * Send the current positions of the nodes to the page. All other values of the matrix only matter to the layout.
 * @param matrix The matrix of the nodes.
 * @param done Whether the layout has ended.
 * @param unfinished The phase with which the layout has to go on, or null if it is at rest.
 */
function send(
  matrix: Float32Array,
  done: boolean,
  unfinished: LayoutPhase | null
) {
  const positions = new Float32Array((matrix.length / VALUES_PER_NODE) * 2);
  for (let i = 0; i < positions.length / 2; i++) {
    positions[2 * i] = matrix[i * VALUES_PER_NODE];
    positions[2 * i + 1] = matrix[i * VALUES_PER_NODE + 1];
  }
  self.postMessage({ positions, done, unfinished } satisfies LayoutProgress);
}

/**
 * Runs the layout until it is at rest, or until the time is up. To stop it earlier, terminate the worker.
 */
self.onmessage = ({ data }: MessageEvent<LayoutRequest>) => {
  const { nodes, edges, fresh, rough, settings } = data;
  const all = Array.from(
    { length: nodes.length / VALUES_PER_NODE },
    (_, i) => i
  );
  let sent = performance.now();

  // Returns whether the phase came to rest.
  const runPhase = (phase: LayoutPhase): boolean => {
    const isRough = phase === "rough";
    const phaseSettings = {
      ...settings,
      barnesHutOptimize: isRough,
      adjustSizes: !isRough,
    };
    const start = performance.now();
    let checksAtRest = 0;
    while (
      checksAtRest < CHECKS_AT_REST &&
      performance.now() - start < MAX_PHASE_DURATION
    ) {
      const before = nodes.slice();
      for (let i = 0; i < ITERATIONS_PER_CHECK; i++) {
        iterate(phaseSettings, nodes, edges);
        if (performance.now() - sent > PROGRESS_INTERVAL) {
          send(nodes, false, phase);
          sent = performance.now();
        }
      }
      const limit = REST[phase] * radius(nodes);
      // A few new nodes would not count among all others.
      const atRest =
        movedDistance(all, before, nodes) <= limit &&
        movedDistance(fresh, before, nodes) <= limit;
      checksAtRest = atRest ? checksAtRest + 1 : 0;
    }
    return checksAtRest >= CHECKS_AT_REST;
  };

  // The exact phase follows in any case, as the map is hard to read without it.
  const hasShape = !rough || runPhase("rough");
  const hasRoom = runPhase("exact");
  send(nodes, true, !hasShape ? "rough" : !hasRoom ? "exact" : null);
};
