/**
 * This file contains the pills that point to emphasized TQFs outside the visible part of a page (see NodeContent).
 *
 * While the remote control emphasizes a TQF, its card carries the pulse class (see useRemoteTQF).
 * The pill at the top edge points to the emphasized cards above the visible part, the one at the bottom edge to those below it.
 * A click scrolls to the nearest of them in its direction, and each further click goes one card further.
 * A pill disappears once no emphasized card is left off-screen in its direction, also when the emphasis ends.
 * In the sidebar layout, the pills sit centered over the sidebar, where the stacks are; otherwise they overlay the text (see NodeContent.scss).
 */

import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

/**
 * The time (ms) within which a further click goes on from the card that the last click scrolled to, even if the smooth scroll has not brought it into view yet.
 */
const CHAIN = 1000;

/**
 * The share of the visible height above a card that a click scrolls to, so that the card is read in its context.
 */
const TARGET_OFFSET = 1 / 3;

/**
 * The selector of a TQF card (see StructuredContentRenderer).
 */
const CARD = ".structured-content__tqf";

/**
 * The selector of the outermost cards that are emphasized or hold an emphasized card: a card in a stack inside another card may be folded away, so it counts by the outer card.
 */
const EMPHASIZED = `${CARD}:not(${CARD} *):is(${CARD}--pulse, :has(${CARD}--pulse))`;

/**
 * The direction of a pill: "up" for the cards above the visible part, "down" for those below it.
 */
type EmphasisDirection = "up" | "down";

/**
 * Find the emphasized cards beyond the edges of the visible part.
 * @param root The scroller.
 * @returns The cards (see EMPHASIZED) above and below the visible part, each nearest first.
 */
function offScreen(
  root: HTMLElement
): Record<EmphasisDirection, HTMLElement[]> {
  const view = root.getBoundingClientRect();
  const cards = { up: [] as HTMLElement[], down: [] as HTMLElement[] };
  for (const card of root.querySelectorAll<HTMLElement>(EMPHASIZED)) {
    const rect = card.getBoundingClientRect();
    // A card that is not laid out (e.g. in a minimized pane) has no position.
    if (rect.width === 0 && rect.height === 0) continue;
    if (rect.bottom <= view.top) cards.up.unshift(card);
    else if (rect.top >= view.bottom) cards.down.push(card);
  }
  return cards;
}

/**
 * This component renders the content of a page between its two pills (see the top of this file).
 *
 * Each pill sits in a strip of no height that sticks to its edge of the scroller, so the component has to fill the content container.
 * The page is read whenever it changes, resizes, or scrolls, at most once per frame, and the component renders again only when a pill appears or disappears.
 * @param scrollRef The ref of the scroller of the page.
 * @param children The content of the page.
 */
export function EmphasisPills({
  scrollRef,
  children,
}: {
  scrollRef: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const [shown, setShown] = useState({ up: false, down: false });
  const chain = useRef<{ target: HTMLElement; time: number } | null>(null);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const cards = offScreen(root);
      const up = cards.up.length > 0;
      const down = cards.down.length > 0;
      setShown((last) =>
        last.up === up && last.down === down ? last : { up, down }
      );
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const mutations = new MutationObserver(schedule);
    mutations.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["class"],
    });
    const resizes = new ResizeObserver(schedule);
    resizes.observe(root);
    if (root.firstElementChild) resizes.observe(root.firstElementChild);
    root.addEventListener("scroll", schedule, { passive: true });
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      mutations.disconnect();
      resizes.disconnect();
      root.removeEventListener("scroll", schedule);
    };
  }, [scrollRef]);

  const jump = (direction: EmphasisDirection, now: number) => {
    const root = scrollRef.current;
    if (!root) return;
    const targets = offScreen(root)[direction];
    let target = targets[0];
    // While the last scroll is on its way, its card may still be off-screen, so a further click goes to the card after it.
    const last = chain.current;
    if (last && now - last.time < CHAIN) {
      const index = targets.indexOf(last.target);
      if (index >= 0) target = targets[index + 1] ?? targets[index];
    }
    if (!target) return;
    chain.current = { target, time: now };
    const view = root.getBoundingClientRect();
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    // An absolute position, as a relative one would add to the end of a smooth scroll that is still on its way.
    root.scrollTo({
      top:
        root.scrollTop +
        target.getBoundingClientRect().top -
        view.top -
        view.height * TARGET_OFFSET,
      behavior: reduced ? "auto" : "smooth",
    });
  };

  const pill = (direction: EmphasisDirection) => (
    <div className={`emphasis-pill emphasis-pill--${direction}`}>
      {shown[direction] && (
        <button
          type="button"
          className="emphasis-pill__button"
          onClick={(event) => jump(direction, event.timeStamp)}
          aria-label={`Scroll to the next emphasized card ${direction === "up" ? "above" : "below"}`}
        >
          {direction === "up" ? "↑" : "↓"}
        </button>
      )}
    </div>
  );

  return (
    <>
      {pill("up")}
      {children}
      {pill("down")}
    </>
  );
}
