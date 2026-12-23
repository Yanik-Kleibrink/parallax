import { BaseManagerContext } from "@/providers";
import { StructuredSectionRenderer, NodePreview } from "@/components";
import type { Item, StructuredContent } from "@/models";
import { getColorForFlavor, getNode } from "@/utils";

import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type PointerEvent,
} from "react";

import "./NodeDetails.scss";

/**
 * The room (px) that the highlighted entry keeps to the top and bottom of the table of contents, which fades out at the bottom (see NodeDetails.scss).
 */
const ENTRY_MARGIN = 56;

/**
 * How long (ms) the pointer rests on the outline before the table of contents pops up, and how long it stays after the pointer has left, so that the pointer can cross the gap between them.
 */
const POPUP_OPEN_DELAY = 120;
const POPUP_CLOSE_DELAY = 250;

/**
 * NodeDetails component displays the details of a node (Item or Tag) based on its nodeID.
 *
 * The table of contents highlights the section that the user reads (currentSection) and scrolls along with it.
 * Collapsed with an outline, it shows a short line for each section instead (see NodeView.scss), and the table of contents pops up next to them while the pointer is on them.
 * @param nodeID The node.
 * @param collapsed Whether the panel is collapsed.
 * @param outline Whether the collapsed panel shows the outline.
 * @param openLink The function that jumps to a section, given its path (see sectionPath in NodeContent).
 * @param currentSection The path of the section that the user reads.
 */
export function NodeDetails({
  nodeID,
  collapsed,
  outline,
  openLink,
  currentSection,
}: {
  nodeID: string;
  collapsed?: boolean;
  outline?: boolean;
  openLink?: (path: string) => void;
  currentSection?: string;
}) {
  const baseManager = useContext(BaseManagerContext);

  const key = nodeID.split(".")[0];

  const [item, setItem] = useState<Item | null>(null);
  const node = item && item.key === key ? getNode(nodeID, item) : null;

  useEffect(() => {
    if (!baseManager) return;

    // subscribe already delivers the stored item (or requests it from the server), so no separate retrieve is needed.
    return baseManager.subscribe(key, setItem);
  }, [baseManager, key]);

  const hasOutline = !!collapsed && !!outline;
  const [popup, setPopup] = useState(false);
  if (popup && !hasOutline) setPopup(false); // The panel was opened, and must not start with the popup when it collapses again.

  const popupTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(popupTimer.current), []);
  const changePopup = (open: boolean) => {
    clearTimeout(popupTimer.current);
    popupTimer.current = setTimeout(
      () => setPopup(open),
      open ? POPUP_OPEN_DELAY : POPUP_CLOSE_DELAY
    );
  };
  // A finger does not hover: its tap opens the panel.
  const hover = {
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType !== "touch") changePopup(true);
    },
    onPointerLeave: () => changePopup(false),
  };

  const accent = getColorForFlavor(
    node && "flavor" in node ? node.flavor : "Tag"
  );
  const content = node?.content ?? [];

  return (
    <>
      <NodePreview nodeID={nodeID} collapsed={collapsed} />
      <TableOfContents
        content={content}
        accent={accent}
        // A click on the outline opens the panel (see NodeView) and does not jump, as the lines are too small to aim at.
        openLink={collapsed ? undefined : openLink}
        currentSection={currentSection}
        {...(hasOutline && hover)}
      />
      {popup && hasOutline && (
        <div
          className="node-details__popup"
          onClick={(event) => event.stopPropagation()} // Otherwise the click opens the panel.
          {...hover}
        >
          <TableOfContents
            content={content}
            accent={accent}
            openLink={openLink}
            currentSection={currentSection}
          />
        </div>
      )}
    </>
  );
}

/**
 * The table of contents: the sections of some content, at all levels.
 * @param content The content.
 * @param accent The color of the highlighted entry.
 * @param openLink The function that jumps to a section, given its path.
 * @param currentSection The path of the section that is highlighted and kept in view.
 * @param props The event handlers of the list.
 */
function TableOfContents({
  content,
  accent,
  openLink,
  currentSection,
  ...props
}: {
  content: StructuredContent[];
  accent: string;
  openLink?: (path: string) => void;
  currentSection?: string;
} & Pick<ComponentProps<"div">, "onPointerEnter" | "onPointerLeave">) {
  // Keep the highlighted entry in view, moving only the table of contents and only when the section changes, so that the user can scroll it freely.
  const toc = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = toc.current;
    const entry = list?.querySelector("[aria-current]");
    if (!list || !entry) return;
    const area = list.getBoundingClientRect();
    const rect = entry.getBoundingClientRect();
    const above = rect.top - (area.top + ENTRY_MARGIN);
    const below = rect.bottom - (area.bottom - ENTRY_MARGIN);
    if (above < 0) list.scrollTop += above;
    else if (below > 0) list.scrollTop += below;
  }, [currentSection]);

  return (
    <div
      ref={toc}
      className="node-details__toc"
      style={{ "--accent": accent } as CSSProperties}
      {...props}
    >
      <ul className="node-details__toc__list">
        {content.map((content, index) => (
          <StructuredSectionRenderer
            key={index}
            content={content}
            context={{ openLink, currentSection }}
          />
        ))}
      </ul>
    </div>
  );
}
