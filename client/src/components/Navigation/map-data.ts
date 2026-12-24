import type { MiniNodeFlavor, StructuredContent } from "@/models";
import type { Graph, NodeAttributes } from "@/providers";
import {
  countFlavors,
  getNonConstituentChildren,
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
 * The search results below one view.
 */
export type ViewResults = {
  key: string;
  title: StructuredContent[];
  results: string[];
};

/**
 * Prepare a text for the comparison: without accents and in lower case.
 */
function normalize(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * Find the items whose title, authors, or key contain all words of the query.
 */
export function findItems(cards: CardData[], query: string): Set<string> {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return new Set();
  return new Set(
    cards
      .filter(({ key, kind, preview }) => {
        if (kind === "tag") return false;
        const text = normalize(`${preview.text} ${preview.authors} ${key}`);
        return words.every((word) => text.includes(word));
      })
      .map(({ key }) => key)
  );
}

/**
 * Group the search results by the views that contain them, with the view with the most results first.
 */
export function groupByView(
  graph: Graph,
  cards: CardData[],
  matches: ReadonlySet<string>
): ViewResults[] {
  return cards
    .filter(
      ({ key, flavor }) =>
        typeof flavor !== "string" && "View" in flavor && graph.hasNode(key)
    )
    .map(({ key, preview }) => ({
      key,
      title: preview.title,
      results: [...getNonConstituentChildren(graph, key).keys()].filter(
        (child) => child !== key && matches.has(child)
      ),
    }))
    .filter(({ results }) => results.length > 0)
    .sort((a, b) => b.results.length - a.results.length);
}
