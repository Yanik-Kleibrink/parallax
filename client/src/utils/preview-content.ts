/**
 * This file determines what the preview of a node on the map shows, and by which text the search finds it.
 *
 * The graph manager calls it whenever an item changes and stores the result in the node of the graph. There, the map reads it for the previews (see MapCards) and for the search (see map-data.ts). NodePreview, which shows a node outside the map, does not use it, as it loads the whole item.
 */

import type { CitationType, Item, StructuredContent, Tag } from "@/models";

/**
 * What the preview of a node on the map shows. It is stored in the graph, so that the map does not have to load each item again.
 */
export type MapPreview = {
  title: StructuredContent[];
  subtype: CitationType | null;
  // The title as the search sees it (see toSearchText). It is never shown.
  searchText: string;
  // The line below the title: the surnames of the authors, or the place and date of a discussion.
  detail: string | null;
  // All authors, for the search.
  authors: string;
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
 * Get the text by which the search on the map finds a title.
 *
 * In contrast to convertToString, it contains the characters of the formulas, so that "K3" finds a title with a formula of this kind. It is only meant for the search: the previews show the title itself, whose formulas contain MathML for screen readers.
 */
function toSearchText(content: StructuredContent[]): string {
  return content
    .map((c) => {
      if ("Text" in c) return c.Text;
      if ("Paragraph" in c) return toSearchText(c.Paragraph.content);
      if ("Bold" in c) return toSearchText(c.Bold);
      if ("Italic" in c) return toSearchText(c.Italic);
      if ("LaTeX" in c) {
        // KaTeX adds the formula a second time for screen readers.
        return c.LaTeX.html
          .replace(/<math[\s\S]*?<\/math>/g, "")
          .replace(/<[^>]*>/g, "")
          .replace(/&[a-z#0-9]+;/gi, "x");
      }
      return "";
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Get the surname of an author given as "first name last name", including particles such as "van" or "Le".
 */
function surname(author: string): string {
  const words = author.trim().split(/\s+/);
  let first = words.length - 1;
  while (
    first > 0 &&
    (/^\p{Ll}/u.test(words[first - 1]) ||
      // The first word can also be a first name.
      (first > 1 && /^(Le|La|De|Van|Von|Di)$/.test(words[first - 1])))
  ) {
    first--;
  }
  return words.slice(first).join(" ");
}

/**
 * Get the surnames of the authors. From four authors on, only the first one is named.
 */
function shortAuthors(authors: string[]): string | null {
  if (authors.length === 0) return null;
  if (authors.length > 3) return `${surname(authors[0])} et al.`;
  return authors.map(surname).join(", ");
}

/**
 * Get what the preview of an item shows.
 */
export function previewOfItem(item: Item): MapPreview {
  const citation = item.citation_information;
  const authors = citation?.authors.join(", ") ?? "";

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
      title: [{ Text: authors }],
      subtype: citation.subtype,
      searchText: authors,
      detail: `${citation.location} (${date}${citation.year ?? ""})`,
      authors,
    };
  }

  const title = toInlineTitle(item.title ?? [{ Text: item.key }]);
  return {
    title,
    subtype: citation?.subtype ?? null,
    searchText: toSearchText(title),
    detail: citation ? shortAuthors(citation.authors) : null,
    authors,
  };
}

/**
 * Get what the preview of a tag shows. The search does not look for tags.
 */
export function previewOfTag(tag: Tag): MapPreview {
  return {
    title: toInlineTitle(tag.title),
    subtype: null,
    searchText: toSearchText(tag.title),
    detail: null,
    authors: "",
  };
}
