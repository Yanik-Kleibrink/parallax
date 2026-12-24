/**
 * Get the 90th percentile of distances, i.e., how far most nodes moved. A few nodes that move further do not count.
 * @param distances The distances, of which there has to be at least one.
 */
export function mostlyBelow(distances: number[]): number {
  const sorted = [...distances].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length * 0.9)];
}
