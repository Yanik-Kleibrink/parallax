/**
 * The phases of the layout: the rough one finds the shape of the map, and the exact one then makes room for the nodes.
 */
export type LayoutPhase = "rough" | "exact";

/**
 * A layout of the graph of a base, as it is kept between sessions.
 */
export interface StoredLayout {
  positions: Record<string, { x: number; y: number }>;
  // The edges for which the layout was computed (see edgeName).
  edges: string[];
  // The phase with which the layout has to go on, or null if it came to rest.
  unfinished: LayoutPhase | null;
}

/**
 * CachedPositions interface represents the structure of the stored layout of a given base.
 * It is used to show the same graph layout again whenever the user opens a base. It never expires.
 *
 * Older clients stored neither the edges nor whether the layout is finished.
 */
export interface CachedPositions
  extends
    Pick<StoredLayout, "positions">,
    Partial<Omit<StoredLayout, "positions">> {
  base: string;
  timestamp: number;
}
