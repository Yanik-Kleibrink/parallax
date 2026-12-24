import { StructuredContentRenderer } from "@/components";
import type { StructuredContent } from "@/models";
import { getMainColorForFlavor, getMiniIconForFlavorReact } from "@/utils";
import type { ViewResults } from "./map-data";

import { useState, type Ref } from "react";
import { flushSync } from "react-dom";
import { Link } from "react-router";

import "./MapSearch.scss";

const ViewIcon = getMiniIconForFlavorReact("View");

function Title({ title }: { title: StructuredContent[] }) {
  return title.map((content, index) => (
    <StructuredContentRenderer
      key={index}
      content={content}
      context={{ depth: 0 }}
    />
  ));
}

/**
 * Lists how many search results each view has. A click on a view moves the map to its results and lists them, with links to their pages.
 */
export function MapSearch({
  total,
  views,
  baseName,
  onSelect,
  ref,
}: {
  total: number;
  views: ViewResults[];
  baseName: string;
  onSelect: (results: string[]) => void;
  ref: Ref<HTMLDivElement>;
}) {
  // The view whose results are listed: null for those in no view, and undefined for none.
  const [selected, setSelected] = useState<string | null | undefined>();

  return (
    <div className="map-search" ref={ref}>
      <div className="map-search__total">
        {total === 0
          ? "No matches"
          : `${total} ${total === 1 ? "match" : "matches"}`}
      </div>
      {views.map(({ key, title, results }) => (
        <div key={key ?? ""}>
          <button
            className="map-search__view"
            aria-expanded={selected === key}
            onClick={() => {
              // The map has to know how much of it the longer list covers.
              flushSync(() => setSelected(selected === key ? undefined : key));
              onSelect(results.map((result) => result.key));
            }}
          >
            <ViewIcon
              className="map-search__view__icon"
              color={getMainColorForFlavor("View")}
              visibility={key === null ? "hidden" : undefined}
            />
            <span className="map-search__view__title">
              {title ? <Title title={title} /> : "In no view"}
            </span>
            <span className="map-search__view__count">{results.length}</span>
          </button>
          {selected === key && (
            <ul className="map-search__items">
              {results.map((result) => (
                <li key={result.key}>
                  <Link
                    className="map-search__item"
                    to={`/${baseName}/${result.key}`}
                  >
                    <span>
                      <Title title={result.preview.title} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}
