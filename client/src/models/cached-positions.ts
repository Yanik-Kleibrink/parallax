/**
 * CachedPositions interface represents the structure of the cached layout of a given base.
 * It is used to show the same graph layout again when the user opens a base, without having to wait till a full graph layout algorithm completes.
 */
export interface CachedPositions {
  base: string;
  timestamp: number;
  positions: Record<string, { x: number; y: number }>;
  // The edges for which the layout was computed. Missing if it was stored by an older client, which did not wait until the layout was at rest.
  edges?: string[];
}
