/**
 * The parts of ForceAtlas2 that come without types.
 */
declare module "graphology-layout-forceatlas2/iterate" {
  import type { ForceAtlas2Settings } from "graphology-layout-forceatlas2";

  export default function iterate(
    settings: ForceAtlas2Settings,
    nodes: Float32Array,
    edges: Float32Array
  ): void;
}

declare module "graphology-layout-forceatlas2/defaults" {
  import type { ForceAtlas2Settings } from "graphology-layout-forceatlas2";

  const DEFAULT_SETTINGS: ForceAtlas2Settings;
  export default DEFAULT_SETTINGS;
}

declare module "graphology-layout-forceatlas2/helpers" {
  import type Graph from "graphology-types";

  export function graphToByteArrays(
    graph: Graph,
    getEdgeWeight: () => number
  ): {
    nodes: Float32Array<ArrayBuffer>;
    edges: Float32Array<ArrayBuffer>;
  };
}
