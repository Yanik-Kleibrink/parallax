import type { MiniNodeFlavor } from "@/models";
import { getMainColorForFlavor, getMiniIconForFlavorReact } from "@/utils";

import type { CSSProperties } from "react";

import "./ChildStatistics.scss";

/**
 * The flavors in the order of their counts, each with its name (singular and plural) for the tooltip.
 *
 * The order is fixed, as the order in which the graph lists the children changes while it loads.
 */
const COUNTED_FLAVORS: [MiniNodeFlavor, string, string][] = [
  ["Tag", "tag", "tags"],
  ["View", "view", "views"],
  ["Research", "research project", "research projects"],
  ["Project", "project", "projects"],
  ["Article", "article", "articles"],
  ["GeneralReference", "general reference", "general references"],
  ["Knowledge", "knowledge item", "knowledge items"],
  ["Report", "report", "reports"],
  ["Talk", "talk", "talks"],
  ["Teaching", "teaching item", "teaching items"],
  ["Activity", "activity", "activities"],
  ["Constituent", "constituent", "constituents"],
  ["Unknown", "unknown item", "unknown items"],
];

/**
 * Shows how many children of each flavor a node has.
 * @param counts The number of children of each flavor.
 */
export function ChildStatistics({
  counts,
}: {
  counts: Map<MiniNodeFlavor, number>;
}) {
  if (counts.size === 0) return null;
  return (
    <div className="child-statistics">
      {COUNTED_FLAVORS.map(([flavor, singular, plural]) => {
        const count = counts.get(flavor);
        if (!count) return null;
        const MiniIcon = getMiniIconForFlavorReact(flavor);
        return (
          <span
            key={flavor}
            className="child-statistics__item"
            style={
              {
                "--accent": getMainColorForFlavor(flavor),
              } as CSSProperties
            }
            title={`${count} ${count === 1 ? singular : plural}`}
          >
            <MiniIcon className="child-statistics__item__icon" />
            {count}
          </span>
        );
      })}
    </div>
  );
}
