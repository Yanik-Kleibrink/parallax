import { ChildStatistics, StructuredContentRenderer } from "@/components";
import { getColorForFlavor, getIconForFlavorURL } from "@/utils";
import type { PreviewData } from "./MapData";
import type { MapController } from "./MapController";
import { TagPill } from "./TagPill";

import { memo, useEffect, useLayoutEffect, useRef } from "react";

import "./MapPreviews.scss";

/**
 * The preview of a node on the map. Its size and position are set by MapController.
 */
const MapPreview = memo(function MapPreview({
  preview,
}: {
  preview: PreviewData;
}) {
  const { key, kind, flavor, content, counts } = preview;
  if (kind === "tag") {
    return (
      <div className="map-preview map-preview--tag" data-key={key}>
        <TagPill title={content.title} counts={counts} />
      </div>
    );
  }
  // The icon is drawn as on the map: as a mask that is filled with the color.
  const mask = `url("${getIconForFlavorURL(flavor, content.subtype)}")`;
  return (
    <div className="map-preview map-preview--item" data-key={key}>
      <div className="map-preview__content">
        <span
          className="map-preview__icon"
          style={{
            backgroundColor: getColorForFlavor(flavor),
            maskImage: mask,
          }}
        />
        <div className="map-preview__text" data-shrink>
          <div className="map-preview__title">
            {content.title.map((part, index) => (
              <StructuredContentRenderer
                key={index}
                content={part}
                context={{ depth: 0 }}
              />
            ))}
          </div>
          {content.detail && (
            <div className="map-preview__detail">{content.detail}</div>
          )}
          <ChildStatistics counts={counts} />
        </div>
      </div>
    </div>
  );
});

/**
 * All previews of the map. They are rendered once and then only moved, shown, and hidden.
 */
export const MapPreviews = memo(function MapPreviews({
  previews,
  controller,
}: {
  previews: PreviewData[];
  controller: MapController;
}) {
  const layer = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!layer.current) return;
    const elements = new Map(
      [...layer.current.children].map((element) => [
        (element as HTMLElement).dataset.key,
        element as HTMLElement,
      ])
    );
    controller.setPreviews(
      previews.flatMap((data) => {
        const element = elements.get(data.key);
        if (!element) return [];
        let weight = 0;
        data.counts.forEach((count) => {
          weight += count;
        });
        return [{ key: data.key, kind: data.kind, weight, data, element }];
      })
    );
  }, [previews, controller]);

  // Whether a preview fits is decided with its measured size, which depends on the font. The browser loads a font only once a text needs it, such as the fonts of the formulas. Until then, it uses another one, in which the text has another width. All previews are hence measured again once fonts have been loaded.
  useEffect(() => {
    const measure = () => controller.measureAll();
    document.fonts.addEventListener("loadingdone", measure);
    return () => document.fonts.removeEventListener("loadingdone", measure);
  }, [controller]);

  return (
    <div className="map-previews" ref={layer} aria-hidden>
      {previews.map((preview) => (
        <MapPreview key={preview.key} preview={preview} />
      ))}
    </div>
  );
});
