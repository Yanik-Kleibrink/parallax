import { StructuredContentRenderer } from "@/components/StructuredContentRenderer";
import type { MiniNodeFlavor, StructuredContent } from "@/models";
import { getColorForFlavor, getIconForFlavorReact } from "@/utils";

import "./TagPill.scss";

const TagIcon = getIconForFlavorReact("Tag", null);

/**
 * The preview of a tag on the map: its name and the number of items below it.
 *
 * A tag only groups other items. It is hence smaller and plainer than the preview of an item.
 * @param title The title of the tag.
 * @param counts The number of its children of each flavor.
 */
export function TagPill({
  title,
  counts,
}: {
  title: StructuredContent[];
  counts: Map<MiniNodeFlavor, number>;
}) {
  let items = 0;
  counts.forEach((count, flavor) => {
    if (flavor !== "Tag") items += count;
  });

  return (
    <div className="tag-pill">
      <TagIcon color={getColorForFlavor("Tag")} className="tag-pill__icon" />
      <span className="tag-pill__title">
        {title.map((content, index) => (
          <StructuredContentRenderer
            key={index}
            content={content}
            context={{ depth: 0 }}
          />
        ))}
      </span>
      {items > 0 && (
        <span
          className="tag-pill__count"
          title={`${items} ${items === 1 ? "item" : "items"}`}
        >
          {items}
        </span>
      )}
    </div>
  );
}
