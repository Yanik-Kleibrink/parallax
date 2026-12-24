/**
 * This file contains what the search on the map (see MapData.ts) and the filter of the list of child items (see ItemList.tsx) have in common: the text by which they find an item, and the short form in which both show its authors.
 */

import type { Item, StructuredContent } from "@/models";

/**
 * Prepare a text for the comparison: without accents and in lower case.
 *
 * Names are often typed without their accents, so "poincare" should find "Poincaré". NFD splits a letter with an accent into the letter and the accent, which is then removed.
 */
function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/**
 * Convert a title to the text by which it is found.
 *
 * In contrast to convertToString, it contains the characters of the formulas, so that "K3" finds a title with a formula of this kind. It is only meant for the search: what is shown is the title itself, whose formulas contain MathML for screen readers.
 */
function titleToSearchText(title: StructuredContent[]): string {
  return title
    .map((c) => {
      if ("Text" in c) return c.Text;
      if ("Paragraph" in c) return titleToSearchText(c.Paragraph.content);
      if ("Bold" in c) return titleToSearchText(c.Bold);
      if ("Italic" in c) return titleToSearchText(c.Italic);
      if ("LaTeX" in c) {
        // KaTeX adds the formula a second time for screen readers.
        return c.LaTeX.html
          .replace(/<math[\s\S]*?<\/math>/g, "")
          .replace(/<[^>]*>/g, "")
          .replace(/&[a-z#0-9]+;/gi, " ");
      }
      return "";
    })
    .join("");
}

/**
 * Get the text by which an item is found: its key, title, authors, and year.
 * @param key The key of the item.
 * @param item The item, if it is known already.
 */
export function getSearchText(key: string, item: Item | undefined): string {
  const citation = item?.citation_information;
  return normalize(
    [
      key,
      titleToSearchText(item?.title ?? []),
      citation?.title,
      ...(citation?.authors ?? []),
      citation?.year,
    ].join(" ")
  );
}

/**
 * Split a query into its words. A text matches if it contains all of them, in any order (see containsWords).
 */
export function getQueryWords(query: string): string[] {
  return normalize(query).split(/\s+/).filter(Boolean);
}

/**
 * Whether a text from getSearchText contains all words of a query.
 */
export function containsWords(searchText: string, words: string[]): boolean {
  return words.every((word) => searchText.includes(word));
}

/**
 * Get the surname from a name of the form "First Last" or "Last, First", including particles such as "van" or "Le".
 */
function getSurname(author: string): string {
  if (author.includes(",")) return author.split(",")[0].trim();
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
export function shortenAuthors(authors: string[]): string {
  return authors.length > 3
    ? `${getSurname(authors[0])} et al.`
    : authors.map(getSurname).join(", ");
}
