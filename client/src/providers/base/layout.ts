import type { LayoutPhase } from "@/models/cached-positions";
import type { Graph } from "./graph-manager";

import forceAtlas2, {
  type ForceAtlas2Settings,
} from "graphology-layout-forceatlas2";
import DEFAULT_SETTINGS from "graphology-layout-forceatlas2/defaults";
import { graphToByteArrays } from "graphology-layout-forceatlas2/helpers";

/**
 * What the worker needs to compute a layout.
 */
export type LayoutRequest = {
  // The matrices of ForceAtlas2.
  nodes: Float32Array;
  edges: Float32Array;
  // The indices of the nodes that do not have their place yet.
  fresh: number[];
  // Whether the shape of the map has to be found first.
  rough: boolean;
  settings: ForceAtlas2Settings;
};

/**
 * What the worker reports while it computes a layout.
 */
export type LayoutProgress = {
  // The positions of all nodes, x and y in turn.
  positions: Float32Array;
  // Whether the layout has ended.
  done: boolean;
  // The phase with which the layout has to go on, or null if it is at rest. It can also be set at the end, as the time is limited.
  unfinished: LayoutPhase | null;
};

/**
 * Compute the layout of a graph in a web worker, which moves the nodes of the graph until they are at rest.
 * @param graph The graph. It may change in the meantime: new nodes do not take part, and removed ones are ignored.
 * @param fresh The nodes that do not have their place yet.
 * @param rough Whether the shape of the map has to be found first. Otherwise, the nodes only move a little to make room for the fresh ones.
 * @param onProgress Called whenever the nodes moved.
 * @param onFailure Called if the layout ended because of an error.
 * @returns A function that stops the layout.
 */
export function runLayout(
  graph: Graph,
  fresh: ReadonlySet<string>,
  rough: boolean,
  onProgress: (progress: Omit<LayoutProgress, "positions">) => void,
  onFailure: () => void
): () => void {
  const keys = graph.nodes();
  const { nodes, edges } = graphToByteArrays(graph, () => 1);
  const worker = new Worker(new URL("./layout.worker.ts", import.meta.url), {
    type: "module",
  });

  worker.onmessage = ({ data }: MessageEvent<LayoutProgress>) => {
    const { positions, done, unfinished } = data;
    const indices = new Map(keys.map((key, i) => [key, i]));
    graph.updateEachNodeAttributes(
      (key, attributes) => {
        const i = indices.get(key);
        if (i === undefined) return attributes;
        attributes.x = positions[2 * i];
        attributes.y = positions[2 * i + 1];
        return attributes;
      },
      { attributes: ["x", "y"] }
    );
    if (done) worker.terminate();
    onProgress({ done, unfinished });
  };
  const fail = (event: MessageEvent | ErrorEvent) => {
    // There is no message if the worker could not be loaded.
    const message = "message" in event && event.message;
    console.error("The layout of the map failed:", message || "unknown error");
    worker.terminate();
    onFailure();
  };
  worker.onerror = fail;
  worker.onmessageerror = fail;

  const request: LayoutRequest = {
    nodes,
    edges,
    fresh: keys.flatMap((key, i) => (fresh.has(key) ? [i] : [])),
    rough,
    settings: { ...DEFAULT_SETTINGS, ...forceAtlas2.inferSettings(graph) },
  };
  worker.postMessage(request, [nodes.buffer, edges.buffer]);

  return () => worker.terminate();
}
