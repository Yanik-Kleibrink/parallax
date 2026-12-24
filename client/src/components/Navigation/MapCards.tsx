import { ChildStatistics, StructuredContentRenderer } from "@/components";
import { getColorForFlavor, getIconForFlavorURL } from "@/utils";
import type { CardData } from "./map-data";
import type { MapPreviews } from "./map-previews";
import { TagPill } from "./TagPill";

import { memo, useEffect, useLayoutEffect, useRef } from "react";

import "./MapCards.scss";

/**
 * The preview of a node on the map. Its size and position are set by MapPreviews.
 */
const MapCard = memo(function MapCard({ card }: { card: CardData }) {
  const { key, kind, flavor, preview, counts } = card;
  if (kind === "tag") {
    return (
      <div className="map-card map-card--tag" data-key={key}>
        <TagPill title={preview.title} counts={counts} />
      </div>
    );
  }
  // The icon is drawn as on the map: as a mask that is filled with the color.
  const mask = `url("${getIconForFlavorURL(flavor, preview.subtype)}")`;
  return (
    <div className="map-card map-card--item" data-key={key}>
      <div className="map-card__content">
        <span
          className="map-card__icon"
          style={{
            backgroundColor: getColorForFlavor(flavor),
            maskImage: mask,
          }}
        />
        <div className="map-card__text" data-shrink>
          <div className="map-card__title">
            {preview.title.map((content, index) => (
              <StructuredContentRenderer
                key={index}
                content={content}
                context={{ depth: 0 }}
              />
            ))}
          </div>
          {preview.detail && (
            <div className="map-card__detail">{preview.detail}</div>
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
export const MapCards = memo(function MapCards({
  cards,
  previews,
}: {
  cards: CardData[];
  previews: MapPreviews;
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
    previews.setCards(
      cards.flatMap((data) => {
        const element = elements.get(data.key);
        if (!element) return [];
        let weight = 0;
        data.counts.forEach((count) => {
          weight += count;
        });
        return [{ key: data.key, kind: data.kind, weight, data, element }];
      })
    );
  }, [cards, previews]);

  // Whether a preview fits is decided with its measured size, which depends on the font. The browser loads a font only once a text needs it, such as the fonts of the formulas. Until then, it uses another one, in which the text has another width. All previews are hence measured again once fonts have been loaded.
  useEffect(() => {
    const measure = () => previews.measureAll();
    document.fonts.addEventListener("loadingdone", measure);
    return () => document.fonts.removeEventListener("loadingdone", measure);
  }, [previews]);

  return (
    <div className="map-cards" ref={layer} aria-hidden>
      {cards.map((card) => (
        <MapCard key={card.key} card={card} />
      ))}
    </div>
  );
});
