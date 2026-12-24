/**
 * This file prepares the data of the graph for the map: what each preview shows, and which of them the search finds.
 */

import type { MiniNodeFlavor, StructuredContent } from "@/models";
import type { Graph, NodeAttributes } from "@/providers";
import {
  containsWords,
  countFlavors,
  getNonConstituentChildren,
  getQueryWords,
  type MapPreview,
  type PreviewKind,
} from "@/utils";
import { kindOf } from "./map-previews";

/**
 * What the preview of a node shows. The object is replaced only if its content changes.
 */
export type CardData = {
  key: string;
  kind: PreviewKind;
  flavor: NodeAttributes["flavor"];
  preview: MapPreview;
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
export function collectCards(graph: Graph, previous: CardData[]): CardData[] {
  const old = new Map(previous.map((card) => [card.key, card]));
  const cards: CardData[] = [];
  graph.forEachNode((key, attributes) => {
    const { preview, flavor } = attributes;
    // The item has not arrived yet, or it does not exist.
    if (!preview) return;
    const counts = countFlavors(getNonConstituentChildren(graph, key), key);
    const last = old.get(key);
    const unchanged =
      last &&
      sameContent(last.preview, preview) &&
      sameContent(last.flavor, flavor) &&
      last.counts.size === counts.size &&
      [...counts].every(([name, count]) => last.counts.get(name) === count);
    cards.push(
      unchanged
        ? last
        : { key, kind: kindOf(attributes), flavor, preview, counts }
    );
  });
  const same =
    cards.length === previous.length &&
    cards.every((card, i) => card === previous[i]);
  return same ? previous : cards;
}

/**
 * The search results below one view, or those that are in no view, for which key and title are null.
 */
export type ViewResults = {
  key: string | null;
  title: StructuredContent[] | null;
  results: CardData[];
};

/**
 * Find the items that match a query. Tags only group items, so they are not searched.
 */
export function findItems(cards: CardData[], query: string): Set<string> {
  const words = getQueryWords(query);
  if (words.length === 0) return new Set();
  return new Set(
    cards
      .filter(
        ({ kind, preview }) =>
          kind !== "tag" && containsWords(preview.searchText, words)
      )
      .map(({ key }) => key)
  );
}

/**
 * Group the search results by the views that contain them, with the view with the most results first. The results that are in no view come last.
 */
export function groupByView(
  graph: Graph,
  cards: CardData[],
  matches: ReadonlySet<string>
): ViewResults[] {
  const found = cards.filter(({ key }) => matches.has(key));
  const rest = new Set(found);
  const views: ViewResults[] = [];
  for (const { key, flavor, preview } of cards) {
    if (typeof flavor === "string" || !("View" in flavor)) continue;
    // The graph can be ahead of the previews, which are collected from time to time.
    if (!graph.hasNode(key)) continue;
    const children = getNonConstituentChildren(graph, key);
    const results = found.filter(
      (card) => card.key !== key && children.has(card.key)
    );
    if (results.length === 0) continue;
    results.forEach((card) => rest.delete(card));
    views.push({ key, title: preview.title, results });
  }
  views.sort((a, b) => b.results.length - a.results.length);
  if (rest.size > 0) views.push({ key: null, title: null, results: [...rest] });
  return views;
}
