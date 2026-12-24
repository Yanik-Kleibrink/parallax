/**
 * This file prepares the data of the graph for the map: what each preview shows, and which of them the search finds.
 */

import type { MiniNodeFlavor, StructuredContent } from "@/models";
import { isLargeItem, type Graph, type NodeAttributes } from "@/providers";
import {
  containsWords,
  countFlavors,
  getNonConstituentChildren,
  getQueryWords,
  type PreviewContent,
  type PreviewKind,
} from "@/utils";

/**
 * Get the kind of a node, which determines the design of its preview.
 */
export function getKind({
  flavor,
}: Pick<NodeAttributes, "flavor">): PreviewKind {
  if (flavor === "Tag" || flavor === "Unknown") return "tag";
  return isLargeItem(flavor) ? "large" : "reference";
}

/**
 * What the preview of a node shows. The object is replaced only if its content changes.
 */
export type PreviewData = {
  key: string;
  kind: PreviewKind;
  flavor: NodeAttributes["flavor"];
  content: PreviewContent;
  counts: Map<MiniNodeFlavor, number>;
};

/**
 * Whether two values have the same content. An update often replaces an item by an identical one.
 */
function sameContent(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Collect the previews of all nodes of the graph.
 * @param graph The graph.
 * @param previous The previews collected before. They are reused where nothing changed, and returned as a whole if nothing changed at all.
 */
export function collectPreviews(
  graph: Graph,
  previous: PreviewData[]
): PreviewData[] {
  const old = new Map(previous.map((preview) => [preview.key, preview]));
  const previews: PreviewData[] = [];
  graph.forEachNode((key, attributes) => {
    const { preview: content, flavor } = attributes;
    // The item has not arrived yet, or it does not exist.
    if (!content) return;
    const counts = countFlavors(getNonConstituentChildren(graph, key), key);
    const last = old.get(key);
    const unchanged =
      last &&
      sameContent(last.content, content) &&
      sameContent(last.flavor, flavor) &&
      last.counts.size === counts.size &&
      [...counts].every(([name, count]) => last.counts.get(name) === count);
    previews.push(
      unchanged
        ? last
        : { key, kind: getKind(attributes), flavor, content, counts }
    );
  });
  const same =
    previews.length === previous.length &&
    previews.every((preview, i) => preview === previous[i]);
  return same ? previous : previews;
}

/**
 * The search results below one view, or those that are in no view, for which key and title are null.
 */
export type ViewResults = {
  key: string | null;
  title: StructuredContent[] | null;
  results: PreviewData[];
};

/**
 * Find the items that match a query. Tags only group items, so they are not searched.
 */
export function findItems(previews: PreviewData[], query: string): Set<string> {
  const words = getQueryWords(query);
  if (words.length === 0) return new Set();
  return new Set(
    previews
      .filter(
        ({ kind, content }) =>
          kind !== "tag" && containsWords(content.searchText, words)
      )
      .map(({ key }) => key)
  );
}

/**
 * Group the search results by the views that contain them, with the view with the most results first. The results that are in no view come last.
 */
export function groupByView(
  graph: Graph,
  previews: PreviewData[],
  matches: ReadonlySet<string>
): ViewResults[] {
  const found = previews.filter(({ key }) => matches.has(key));
  const rest = new Set(found);
  const views: ViewResults[] = [];
  for (const { key, flavor, content } of previews) {
    if (typeof flavor === "string" || !("View" in flavor)) continue;
    // The graph can be ahead of the previews, which are collected from time to time.
    if (!graph.hasNode(key)) continue;
    const children = getNonConstituentChildren(graph, key);
    const results = found.filter(
      (preview) => preview.key !== key && children.has(preview.key)
    );
    if (results.length === 0) continue;
    results.forEach((preview) => rest.delete(preview));
    views.push({ key, title: content.title, results });
  }
  views.sort((a, b) => b.results.length - a.results.length);
  if (rest.size > 0) views.push({ key: null, title: null, results: [...rest] });
  return views;
}

/**
 * Whether two sets have the same elements.
 */
export function sameKeys(
  a: ReadonlySet<string> | null,
  b: ReadonlySet<string> | null
): boolean {
  if (a === null || b === null) return a === b;
  return a.size === b.size && [...a].every((key) => b.has(key));
}
