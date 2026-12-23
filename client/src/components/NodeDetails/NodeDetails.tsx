import { BaseManagerContext } from "@/providers";
import { StructuredSectionRenderer, NodePreview } from "@/components";
import type { Item } from "@/models";
import { getColorForFlavor, getNode } from "@/utils";

import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";

import "./NodeDetails.scss";

/**
 * The room (px) that the highlighted entry keeps to the top and bottom of the table of contents, which fades out at the bottom (see NodeDetails.scss).
 */
const ENTRY_MARGIN = 56;

/**
 * NodeDetails component displays the details of a node (Item or Tag) based on its nodeID.
 *
 * The table of contents highlights the section that the user reads (currentSection) and scrolls along with it.
 */
export function NodeDetails({
  nodeID,
  collapsed,
  openLink,
  currentSection,
}: {
  nodeID: string;
  collapsed?: boolean;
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
    <>
      <NodePreview nodeID={nodeID} collapsed={collapsed} />
      <div
        ref={toc}
        className="node-details__toc"
        style={
          {
            "--accent": getColorForFlavor(
              node && "flavor" in node ? node.flavor : "Tag"
            ),
          } as CSSProperties
        }
      >
        <ul className="node-details__toc__list">
          {node?.content.map((content, index) => (
            <StructuredSectionRenderer
              key={index}
              content={content}
              context={{ openLink, currentSection }}
            />
          ))}
        </ul>
      </div>
    </>
  );
}
