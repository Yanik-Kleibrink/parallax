import { StructuredContentRenderer } from "@/components";
import { getMainColorForFlavor, getMiniIconForFlavorReact } from "@/utils";
import type { ViewResults } from "./map-data";

import type { Ref } from "react";

import "./MapSearch.scss";

/**
 * Lists how many search results each view has. A click on a view moves the map to its results.
 */
export function MapSearch({
  total,
  views,
  onSelect,
  ref,
}: {
  total: number;
  views: ViewResults[];
  onSelect: (results: string[]) => void;
  ref: Ref<HTMLDivElement>;
}) {
  const ViewIcon = getMiniIconForFlavorReact("View");
  return (
    <div className="map-search" ref={ref}>
      <div className="map-search__total">
        {total === 0
          ? "No matches"
          : `${total} ${total === 1 ? "match" : "matches"}`}
      </div>
      {views.map(({ key, title, results }) => (
        <button
          key={key}
          className="map-search__view"
          onClick={() => onSelect(results)}
        >
          <ViewIcon
            className="map-search__view__icon"
            color={getMainColorForFlavor("View")}
          />
          <span className="map-search__view__title">
            {title.map((content, index) => (
              <StructuredContentRenderer
                key={index}
                content={content}
                context={{ depth: 0 }}
              />
            ))}
          </span>
          <span className="map-search__view__count">{results.length}</span>
        </button>
      ))}
    </div>
  );
}
