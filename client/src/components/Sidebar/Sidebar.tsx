import { Navigation, BaseInformation, ItemList } from "@/components";
import { BaseManagerContext } from "@/providers";

import {
  Compass,
  ArrowsAngleExpand,
  FullscreenExit,
} from "react-bootstrap-icons";
import { useState, useContext } from "react";
import { useNavigate } from "react-router";
import { Search, XLg } from "react-bootstrap-icons";

import "./Sidebar.scss";

/**
 * The sidebar (or topbar on mobile) component that contains the navigation as well as the base selector.
 *
 * The base selector should be overlaid on top of the navigation.
 * @param openPreview The function that opens a child item of the default node in a preview. Without it, the list of child items is not offered.
 * @param covered Whether a preview covers the page, so that the sidebar's keyboard shortcut is off.
 */
export function Sidebar({
  defaultNode,
  minimized,
  setMinimized,
  layout,
  openPreview,
  covered,
}: {
  defaultNode: string | null;
  minimized: boolean;
  setMinimized: (minimized: boolean) => void;
  layout: "vertical" | "horizontal";
  openPreview?: (nodeID: string) => void;
  covered?: boolean;
}) {
  const [previewActive, setPreviewActive] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [highlightNode, setHighlightNode] = useState<string | null>(null);

  const navigate = useNavigate();
  const baseManager = useContext(BaseManagerContext);

  return (
    <div
      className={[
        "sidebar-container",
        minimized && "sidebar-container--minimized",
        `sidebar-container--${layout}`,
      ]
        .filter(Boolean)
        .join(" ")}
      onClick={() => {
        if (minimized) {
          setMinimized(false);
        }
      }}
    >
      {!minimized && (
        <div className="sidebar-container__base-information">
          <BaseInformation />
        </div>
      )}
      <Navigation
        defaultNode={defaultNode}
        searchQuery={searchQuery}
        highlightNode={highlightNode}
        setPreviewActive={setPreviewActive}
      />
      {!defaultNode && !previewActive && (
        <div className="sidebar-container__search">
          <Search />
          <input
            type="text"
            placeholder="Search..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button onClick={() => setSearchQuery("")}>
              <XLg />
            </button>
          )}
        </div>
      )}

      {/* The strip of the minimized sidebar: its buttons in a column. A click anywhere else on it opens the map as well. */}
      {minimized && layout === "horizontal" && (
        <button
          className="sidebar-container__strip-button"
          title="Open the map"
          aria-label="Open the map"
        >
          <Compass />
        </button>
      )}

      {defaultNode && openPreview && (
        <ItemList
          nodeID={defaultNode}
          minimized={minimized}
          setMinimized={setMinimized}
          showButton={!previewActive}
          shortcut={!covered}
          openPreview={openPreview}
          setHighlight={setHighlightNode}
        />
      )}

      {/* Don't show the buttons on the entry page where there is no default node. */}
      {!previewActive && !minimized && defaultNode && (
        <div className="sidebar-container__controls">
          <div
            className="button button--round"
            onClick={() => {
              setMinimized(true);
            }}
          >
            <FullscreenExit />
          </div>
          <div
            className="button button--round"
            onClick={(event) => {
              navigate(`/${baseManager?.getName()}`);
              event.stopPropagation();
            }}
          >
            <ArrowsAngleExpand />
          </div>
        </div>
      )}
      {minimized && layout === "horizontal" && (
        <button
          className="sidebar-container__strip-button sidebar-container__strip-button--last"
          title="Open the full map"
          aria-label="Open the full map"
          onClick={(event) => {
            navigate(`/${baseManager?.getName()}`);
            event.stopPropagation();
          }}
        >
          <ArrowsAngleExpand />
        </button>
      )}
      {minimized && layout === "vertical" && (
        <div
          className="sidebar-container__overlay"
          onClick={(event) => {
            navigate(`/${baseManager?.getName()}`);
            event.stopPropagation();
          }}
        >
          <Compass />
        </div>
      )}
    </div>
  );
}
