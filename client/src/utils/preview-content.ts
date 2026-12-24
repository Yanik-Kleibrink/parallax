/**
 * This file determines what the preview of a node on the map shows, and by which text the search finds it.
 *
 * The graph manager calls it whenever an item changes and stores the result in the node of the graph. There, the map reads it for the previews (see MapPreviews) and for the search (see MapData.ts). NodePreview, which shows a node outside the map, does not use it, as it loads the whole item.
 */

import type { CitationType, Item, StructuredContent, Tag } from "@/models";
import { getSearchText, shortenAuthors } from "./search-text";

/**
 * What the preview of a node on the map shows. It is stored in the graph, so that the map does not have to load each item again.
 */
export type PreviewContent = {
  title: StructuredContent[];
  subtype: CitationType | null;
  // The text by which the search finds the item (see getSearchText). It is empty for tags, which are not searched.
  searchText: string;
  // The line below the title: the surnames of the authors, or the place and date of a discussion.
  detail: string | null;
};

/**
 * Unwrap the paragraphs of a title, which is only part of a line in a preview.
 *
 * The browser also skips the layout of paragraphs that are not visible, so that their size could not be measured.
 */
function toInlineTitle(title: StructuredContent[]): StructuredContent[] {
  return title.flatMap((c) =>
    "Paragraph" in c ? toInlineTitle(c.Paragraph.content) : [c]
  );
}

/**
 * Get what the preview of an item shows.
 */
export function previewOfItem(item: Item): PreviewContent {
  const citation = item.citation_information;
  const searchText = getSearchText(item.key, item);

  // A discussion has no title and is recognized by its participants.
  if (
    item.flavor === "GeneralReference" &&
    citation?.subtype === "Discussion"
  ) {
    const date = [citation.day, citation.month]
      .filter((part) => part !== null)
      .map((part) => `${part + 1}.`)
      .join("");
    return {
      title: [{ Text: citation.authors.join(", ") }],
      subtype: citation.subtype,
      searchText,
      detail: `${citation.location} (${date}${citation.year ?? ""})`,
    };
  }

  return {
    title: toInlineTitle(item.title ?? [{ Text: item.key }]),
    subtype: citation?.subtype ?? null,
    searchText,
    detail: citation ? shortenAuthors(citation.authors) : null,
  };
}

/**
 * Get what the preview of a tag shows.
 */
export function previewOfTag(tag: Tag): PreviewContent {
  return {
    title: toInlineTitle(tag.title),
    subtype: null,
    searchText: "",
    detail: null,
  };
}
