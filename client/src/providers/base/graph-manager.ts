import { debounce } from "@/utils/debouncer";
import { type Item, type ItemFlavor, type Tag } from "@/models";
import {
  getColorForFlavor,
  getIconForFlavorURL,
  previewOfItem,
  previewOfTag,
  type MapPreview,
} from "@/utils";

import { runLayout } from "./layout";

import GraphologyGraph from "graphology";

export type NodeAttributes = {
  x: number;
  y: number;
  size: number;
  zIndex: number;
  color: string;
  image: string | null;
  flavor: ItemFlavor | "Tag" | "Unknown";
  hash: number;
  staleNode: boolean;
  type: "pictogram";
  // What the preview on the map shows, or null if the item is not known (yet).
  preview: MapPreview | null;
  // This is set when the item originates from the cache, so that we can give server updates precedence.
  //
  // It is only used for item nodes, not for tag nodes, which are always generated from the item content.
  fromCache?: boolean;
};

export type EdgeAttributes = {
  staleEdge?: boolean;
};

export type GraphAttributes = Record<string, never>;

export type Graph = GraphologyGraph<
  NodeAttributes,
  EdgeAttributes,
  GraphAttributes
>;

/**
 * A utility function to determine if an item flavor represents a "large" item in the graph.
 * Large items are typically those that have more complex structures or relationships, such as Knowledge items or items with specific flavors like Research, Report, Project, Teaching, Activity, Talk, or View.
 * @param flavor - The flavor of the item or "Tag".
 * @returns A boolean indicating whether the item is considered large.
 */
export function isLargeItem(flavor: ItemFlavor | "Tag" | "Unknown"): boolean {
  if (flavor === "Tag") {
    return false;
  }
  if (flavor === "Knowledge") {
    return true;
  }
  if (
    typeof flavor !== "string" &&
    ("Research" in flavor ||
      "Report" in flavor ||
      "Project" in flavor ||
      "Teaching" in flavor ||
      "Activity" in flavor ||
      "Talk" in flavor ||
      "View" in flavor)
  ) {
    return true;
  }
  return false;
}

/**
 * A utility function to hash a string into a pair of x and y coordinates.
 *
 * This is used to generate consistent positions for nodes in the graph based on their identifiers.
 * It is used to ensure that nodes have a consistent layout across different updates of the graph.
 */
function hashToXY(str: string): { x: number; y: number } {
  let hash = 0x811c9dc5;

  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }

  // Mix to get two different values
  const h1 = hash >>> 0;
  const h2 = Math.imul(hash ^ 0x9e3779b9, 0x85ebca6b) >>> 0;

  return { x: h1 % 1001, y: h2 % 1001 };
}

/**
 * A layout at rest: the positions of the nodes, and the edges for which it was computed (see edgeName).
 */
export type SettledLayout = {
  positions: Record<string, { x: number; y: number }>;
  edges: string[];
};

/**
 * If more than this share of the nodes has no place yet, the whole map is laid out anew. Otherwise, the others keep their places.
 */
const ROUGH_SHARE = 0.2;

/**
 * How often (ms) the client is informed of changes at most.
 */
const CALLBACK_INTERVAL = 100;

function edgeName(source: string, target: string): string {
  return `${source}\n${target}`;
}

/**
 * A manager for handling graph layouts and updates stemming from item changes.
 */
export class GraphManager {
  /**
   * The underlying graphology graph instance.
   */
  graph: Graph = new GraphologyGraph();

  /**
   * The positions of the nodes when the layout was last at rest. They are used before the hashed positions, so that the map keeps its shape.
   */
  settledPositions: Record<string, { x: number; y: number }>;

  /**
   * The edges when the layout was last at rest.
   */
  settledEdges: Set<string>;

  /**
   * Stops the layout that runs in a web worker, or null if none runs.
   */
  stopLayout: (() => void) | null = null;

  /**
   * The timeout after which the client is informed of the changes to the graph.
   */
  callbackTimeout: ReturnType<typeof setTimeout> | null = null;

  /**
   * The callback function that is called whenever the graph is updated. This can be used to inform clients about changes to the graph.
   **/
  callback: ((graph: Graph) => void) | null = null;

  /**
   * The callback function that is called whenever the layout comes to rest.
   */
  onSettled: ((layout: SettledLayout) => void) | null = null;

  /**
   * Set once the graph manager is discarded, so that pending relayouts do not restart the layout.
   */
  disposed: boolean = false;

  /**
   * @param settled The layout of an earlier session.
   */
  constructor(settled: SettledLayout = { positions: {}, edges: [] }) {
    this.settledPositions = settled.positions;
    this.settledEdges = new Set(settled.edges);
  }

  /**
   * Returns the initial position for a node based on its key. If the node had a position when the layout was last at rest, it will be used; otherwise, a hash of the key will be used to generate a position.
   */
  initialPosition(key: string, near?: string): { x: number; y: number } {
    const position = this.settledPositions[key];
    if (position) {
      return { ...position };
    }
    // Place the node next to its parent, with a small deterministic offset.
    if (near && this.graph.hasNode(near)) {
      const { x, y } = this.graph.getNodeAttributes(near);
      const offset = hashToXY(key);
      return { x: x + (offset.x - 500) / 50, y: y + (offset.y - 500) / 50 };
    }
    // Otherwise, use a hash of the key to generate a position.
    return hashToXY(key);
  }

  /**
   * An internal method to add an edge between two nodes.
   *
   * If the source node does not exist, it will be created. Often it will be added again when the server updates the client with the item.
   * @param sourceID - The ID of the source node.
   * @param targetID - The ID of the target node.
   * @returns A boolean indicating whether a relayout may be needed due to new nodes or edges.
   */
  addEdge(sourceID: string, targetID: string): boolean {
    let relayoutNeeded = false;
    if (!this.graph.hasEdge(sourceID, targetID)) {
      // if node with sourceID does not exist, create it
      if (!this.graph.hasNode(sourceID)) {
        this.graph.addNode(sourceID, {
          ...this.initialPosition(sourceID),
          size: 3,
          zIndex: 100,
          color: "rgba(255,0,0,0)",
          type: "pictogram",
          image: getIconForFlavorURL("Unknown", null),
          flavor: "Unknown" satisfies ItemFlavor | "Tag" | "Unknown",
          staleNode: false,
          preview: null,
          hash: 0, // Use a date in the path such that any incoming item will overwrite this one.
        });
        relayoutNeeded = true;
      }
      if (!this.graph.hasNode(targetID)) {
        this.graph.addNode(targetID, {
          ...this.initialPosition(targetID, sourceID),
          size: 3,
          zIndex: 100,
          color: "rgba(255,0,0,0)",
          type: "pictogram",
          image: getIconForFlavorURL("Unknown", null),
          flavor: "Unknown" satisfies ItemFlavor | "Tag" | "Unknown",
          staleNode: false,
          preview: null,
          hash: 0, // Use a date in the path such that any incoming item will overwrite this one.
        });
        relayoutNeeded = true;
      }

      this.graph.addEdge(sourceID, targetID);
      relayoutNeeded = true;
    } else {
      // If the edge already exists, we can mark it as not stale.
      const edgeKey = this.graph.edge(sourceID, targetID);
      this.graph.mergeEdgeAttributes(edgeKey, { staleEdge: false });
    }

    return relayoutNeeded;
  }

  /**
   * This internal update function for tags.
   *
   * @param parentID - The ID of the parent node (item or tag) to which the tags belong.
   * @param tags - An array of tags to be added to the graph.
   * @returns A boolean indicating whether a relayout may be needed due to new nodes or edges.
   */
  updateNode(parentID: string, tags: Array<Tag>): boolean {
    let relayoutNeeded = false;
    for (const tag of tags.values()) {
      console.debug("Adding tag to graph:", tag);
      const key = `${parentID}.${tag.key}`;

      const newAttributes: Partial<NodeAttributes> = {
        type: "pictogram",
        size: 3,
        zIndex: 0,
        color: getColorForFlavor("Tag"),
        image: getIconForFlavorURL("Tag", null),
        flavor: "Tag" satisfies ItemFlavor | "Tag",
        staleNode: false,
        preview: previewOfTag(tag),
        hash: Date.now(), // Use the current timestamp for tags, as they don't have a hash field
      };
      if (this.graph.hasNode(key)) {
        this.graph.mergeNodeAttributes(key, newAttributes);
      } else {
        this.graph.addNode(key, {
          ...this.initialPosition(key, parentID),
          ...newAttributes,
        } as NodeAttributes);
        relayoutNeeded = true;
      }

      if (this.addEdge(parentID, key)) {
        relayoutNeeded = true;
      }

      if (this.updateNode(key, tag.subtags)) {
        relayoutNeeded = true;
      }

      tag.subitems.forEach((subitemKey) => {
        if (this.addEdge(key, subitemKey)) {
          relayoutNeeded = true;
        }
      });
    }
    return relayoutNeeded;
  }

  /**
   * The public function to call when an item is updated.
   *
   * It resets the cached graph and updates the nodes and edges based on the item's content.
   */
  updateItem(item: Item, fromCache: boolean = false) {
    console.debug("Updating item in graph manager:", item);

    // Check whether the existing item is from the server.
    if (fromCache && this.graph.hasNode(item.key)) {
      const existingNodeAttributes = this.graph.getNodeAttributes(item.key);
      if (!existingNodeAttributes.fromCache) {
        console.debug(
          "Skipping update for item from cache because a server version already exists:",
          item.key
        );
        return;
      }
    }

    this.markItemStale(item.key);

    if (item.flavor !== "Constituent") {
      // A relayout is only triggered if a new node or edge appeared. A removal does not trigger it.
      let relayoutNeeded = false;

      const isLargeNode = isLargeItem(item.flavor);

      const newAttributes: Partial<NodeAttributes> = {
        type: "pictogram",
        size: isLargeNode ? 15 : 8,
        zIndex: isLargeNode ? 100 : 1,
        color: getColorForFlavor(item.flavor),
        image: getIconForFlavorURL(
          item.flavor,
          item.citation_information?.subtype ?? null
        ),
        flavor: item.flavor,
        hash: item.hash,
        staleNode: false,
        preview: previewOfItem(item),
        fromCache: fromCache,
      };

      if (this.graph.hasNode(item.key)) {
        this.graph.mergeNodeAttributes(item.key, newAttributes);
      } else {
        this.graph.addNode(item.key, {
          ...this.initialPosition(item.key),
          ...newAttributes,
        } as NodeAttributes);
        relayoutNeeded = true;
      }

      // Now iterate over the item's tags and add them as nodes and edges
      if (
        this.updateNode(
          item.key,
          item.content
            .filter((content): content is { Tag: Tag } => "Tag" in content)
            .map((content) => content.Tag)
        )
      ) {
        relayoutNeeded = true;
      }

      if (relayoutNeeded) {
        this.debouncedResyncLayout(); // Trigger a relayout if needed
      }
    }

    this.dropStaleNodesAndEdges();
    this.scheduleCallback();
  }

  /**
   * The public function to call when an item is removed.
   * @param itemKey - The key of the item to be removed.
   */
  removeItem(itemKey: string) {
    console.debug("Removing item from graph manager:", itemKey);

    this.markItemStale(itemKey);
    this.dropStaleNodesAndEdges();
    this.scheduleCallback();
  }

  /**
   * Marks the nodes of an item (the item itself and its tags) and their outgoing edges as stale.
   * @param itemKey - The key of the item.
   */
  markItemStale(itemKey: string) {
    this.graph.forEachNode((nodeKey) => {
      if (nodeKey === itemKey || nodeKey.startsWith(`${itemKey}.`)) {
        this.graph.mergeNodeAttributes(nodeKey, { staleNode: true });
        this.graph.outEdges(nodeKey).forEach((edgeKey) => {
          this.graph.mergeEdgeAttributes(edgeKey, {
            staleEdge: true,
          });
        });
      }
    });
  }

  /**
   * Drops all nodes and edges that are still marked as stale.
   */
  dropStaleNodesAndEdges() {
    this.graph.forEachNode((nodeKey, attributes) => {
      if (attributes.staleNode) {
        this.graph.dropNode(nodeKey);
      }
    });
    this.graph.forEachEdge((edgeKey, edgeAttributes) => {
      if (edgeAttributes.staleEdge) {
        this.graph.dropEdge(edgeKey);
      }
    });
  }

  /**
   * Sets the callback function that will be called whenever the graph is updated. This can be used to inform clients about changes to the graph.
   */
  setCallbackFunction(callback: (graph: Graph) => void) {
    this.callback = callback;

    this.scheduleCallback();
  }

  /**
   * Inform the client of the changes to the graph soon. Several changes within a short time are combined.
   */
  scheduleCallback() {
    if (this.disposed) return;
    this.callbackTimeout ??= setTimeout(() => {
      this.callbackTimeout = null;
      this.callback?.(this.graph);
    }, CALLBACK_INTERVAL);
  }

  /**
   * Returns the current positions of all nodes in the graph.
   * @returns A record mapping node keys to their x and y coordinates.
   */
  getCurrentPositions(): Record<string, { x: number; y: number }> {
    const positions: Record<string, { x: number; y: number }> = {};
    this.graph.forEachNode((nodeKey, attributes) => {
      positions[nodeKey] = { x: attributes.x, y: attributes.y };
    });
    return positions;
  }

  /**
   * Returns the current graph.
   */
  async getGraph(): Promise<Graph> {
    return this.graph;
  }

  /**
   * Find the nodes that do not have their place yet: those that are new, and those that moved to other parents and children.
   */
  findFreshNodes(): Set<string> {
    return new Set(
      this.graph.filterNodes(
        (key) =>
          !Object.hasOwn(this.settledPositions, key) ||
          (this.graph.degree(key) > 0 &&
            !this.graph.someEdge(key, (_edge, _attributes, source, target) =>
              this.settledEdges.has(edgeName(source, target))
            ))
      )
    );
  }

  /**
   * Put fresh nodes next to a parent or child that has its place, and then those next to them, and so on.
   */
  placeNearNeighbors(fresh: ReadonlySet<string>) {
    const waiting = new Set(fresh);
    let placed: string[];
    do {
      placed = [];
      waiting.forEach((key) => {
        const neighbor = this.graph.findNeighbor(
          key,
          (other) => !waiting.has(other)
        );
        if (neighbor === undefined) return;
        const { x, y } = this.graph.getNodeAttributes(neighbor);
        const offset = hashToXY(key);
        this.graph.mergeNodeAttributes(key, {
          x: x + (offset.x - 500) / 25,
          y: y + (offset.y - 500) / 25,
        });
        placed.push(key);
      });
      placed.forEach((key) => waiting.delete(key));
    } while (placed.length > 0);
  }

  /**
   * Restarts the layout process for the graph if it has nodes or edges that the current layout does not take into account. The layout stops once the nodes are at rest.
   */
  resyncLayout() {
    if (this.disposed || this.graph.order === 0) return;

    const edgesSettled = this.graph.everyEdge(
      (_edge, _attributes, source, target) =>
        this.settledEdges.has(edgeName(source, target))
    );
    const fresh = this.findFreshNodes();
    if (fresh.size === 0 && edgesSettled) return;

    this.stopLayout?.();
    const rough = fresh.size > ROUGH_SHARE * this.graph.order;
    if (!rough) this.placeNearNeighbors(fresh);

    this.stopLayout = runLayout(this.graph, fresh, rough, (done) => {
      this.scheduleCallback();
      if (!done) return;
      this.stopLayout = null;
      this.settle();
    });
  }

  /**
   * Remember the current layout as the one at rest.
   *
   * Nodes that are not in the graph keep their places, as they may only not have arrived yet.
   */
  settle() {
    const positions = {
      ...this.settledPositions,
      ...this.getCurrentPositions(),
    };
    const edges = this.graph.mapEdges((_edge, _attributes, source, target) =>
      edgeName(source, target)
    );
    this.settledEdges.forEach((edge) => {
      const [source, target] = edge.split("\n");
      if (!this.graph.hasNode(source) || !this.graph.hasNode(target)) {
        edges.push(edge);
      }
    });
    this.settledPositions = positions;
    this.settledEdges = new Set(edges);
    this.onSettled?.({ positions, edges });
  }

  /**
   * Stops the layout and all timers so that the graph manager can be discarded.
   */
  dispose() {
    this.disposed = true;
    this.stopLayout?.();
    this.stopLayout = null;
    if (this.callbackTimeout) clearTimeout(this.callbackTimeout);
    this.callback = null;
    this.onSettled = null;
  }

  /**
   * Debounced version of resyncLayout to prevent excessive calls during rapid updates.
   */
  debouncedResyncLayout = debounce(this.resyncLayout.bind(this), 1000);
}
