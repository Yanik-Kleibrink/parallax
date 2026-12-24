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
 * The positions of all nodes (x and y in turn), and whether they are final.
 */
export type LayoutProgress = {
  positions: Float32Array;
  done: boolean;
};

/**
 * Compute the layout of a graph in a web worker, which moves the nodes of the graph until they are at rest.
 * @param graph The graph. It may change in the meantime: new nodes do not take part, and removed ones are ignored.
 * @param fresh The nodes that do not have their place yet.
 * @param rough Whether the shape of the map has to be found first. Otherwise, the nodes only move a little to make room for the fresh ones.
 * @param onProgress Called whenever the nodes moved.
 * @returns A function that stops the layout.
 */
export function runLayout(
  graph: Graph,
  fresh: ReadonlySet<string>,
  rough: boolean,
  onProgress: (done: boolean) => void
): () => void {
  const keys = graph.nodes();
  const { nodes, edges } = graphToByteArrays(graph, () => 1);
  const worker = new Worker(new URL("./layout.worker.ts", import.meta.url), {
    type: "module",
  });

  worker.onmessage = ({ data }: MessageEvent<LayoutProgress>) => {
    const { positions, done } = data;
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
    onProgress(done);
  };
  worker.onerror = (event) => {
    console.error("The layout of the map failed:", event.message);
    worker.terminate();
  };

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
