import {
  BaseManagerContext,
  type Graph,
  type NodeAttributes,
  type EdgeAttributes,
  type GraphAttributes,
} from "@/providers";
import { getNonConstituentParents, getNonConstituentChildren } from "@/utils";
import { MapPreviews } from "./MapPreviews";
import { MapSearch } from "./MapSearch";
import {
  collectPreviews,
  findItems,
  groupByView,
  sameKeys,
  type PreviewData,
} from "./MapData";
import { MapController, type Focus } from "./MapController";

import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { ArrowsFullscreen } from "react-bootstrap-icons";

import { SigmaContainer, useRegisterEvents, useSigma } from "@react-sigma/core";
import "@react-sigma/core/lib/style.css";
import { createNodeImageProgram } from "@sigma/node-image";
import type { Settings } from "sigma/settings";

import "./Navigation.scss";

const sigmaStyle = { height: "100%", width: "100%" };

/**
 * How long (ms) the search waits for further input before the map moves.
 */
const SEARCH_DELAY = 220;

/**
 * How often (ms) the previews are updated while items arrive.
 */
const PREVIEWS_INTERVAL = 300;

/**
 * The content of the map: loads the graph and handles the events, the search, and the previews.
 */
export function GraphController({
  defaultNode,
  searchQuery,
  focusNode,
  highlightNode,
  temporaryDefaultNode,
  setFocusNode,
  setTemporaryDefaultNode,
}: {
  defaultNode: string | null;
  searchQuery: string;
  focusNode: string | null;
  highlightNode: string | null;
  temporaryDefaultNode: string | null;
  setFocusNode: (node: string | null) => void;
  setTemporaryDefaultNode: (node: string | null) => void;
}) {
  const sigma = useSigma<NodeAttributes, EdgeAttributes, GraphAttributes>();
  const controller = useMemo(() => new MapController(sigma), [sigma]);

  const [previews, setPreviews] = useState<PreviewData[]>([]);
  const [relatedNodes, setRelatedNodes] = useState<ReadonlySet<string> | null>(
    null
  );
  const [layoutFailed, setLayoutFailed] = useState<boolean>(false);
  const [query, setQuery] = useState<string>("");
  const [similar, setSimilar] = useState<{
    query: string;
    keys: string[];
  } | null>(null);
  const searchPanel = useRef<HTMLDivElement>(null);
  const flownTo = useRef<string>("");

  const registerEvents = useRegisterEvents<
    NodeAttributes,
    EdgeAttributes,
    GraphAttributes
  >();
  const baseManager = useContext(BaseManagerContext);
  const navigate = useNavigate();

  const emphasizedNode = highlightNode ?? focusNode;

  useEffect(() => controller.attach(), [controller]);

  // We directly use the setGraph method of sigma as this does not copy the graph but replaces it.
  // This is important for ensuring that event listeners are not lost when the graph is updated.
  // In particular, there is no flickering when a node is hovered on and the graph is updated.
  useEffect(() => {
    if (!baseManager) return;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    let latest: Graph | null = null;
    const unsubscribe = baseManager.subscribeGlobal((graph: Graph) => {
      sigma.setGraph(graph);
      setLayoutFailed(graph.getAttribute("layoutFailed") ?? false);
      latest = graph;
      timeout ??= setTimeout(() => {
        timeout = null;
        setPreviews((previous) => collectPreviews(latest!, previous));
      }, PREVIEWS_INTERVAL);
    });
    return () => {
      unsubscribe();
      if (timeout) clearTimeout(timeout);
    };
  }, [sigma, baseManager]);

  // The parents and children of the emphasized node.
  useEffect(() => {
    if (!baseManager) return;
    return baseManager.subscribeGlobal((graph: Graph) => {
      // A listed item can be missing from the graph, e.g. once its file is deleted. Nothing is related to it, so nothing is dimmed.
      const related =
        emphasizedNode && graph.hasNode(emphasizedNode)
          ? new Set([
              ...getNonConstituentParents(graph, emphasizedNode).keys(),
              ...getNonConstituentChildren(graph, emphasizedNode).keys(),
            ])
          : null;
      setRelatedNodes((previous) =>
        sameKeys(previous, related) ? previous : related
      );
    });
  }, [emphasizedNode, baseManager]);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    const timeout = setTimeout(
      () => setQuery(trimmed),
      trimmed ? SEARCH_DELAY : 0
    );
    return () => clearTimeout(timeout);
  }, [searchQuery]);

  useEffect(() => {
    if (!query || !baseManager) return;
    return baseManager.subscribeSearch(query, (keys) =>
      setSimilar({ query, keys })
    );
  }, [query, baseManager]);

  // The items that contain the query, or, if there are none, similar ones. Null without a search or while it is not known yet.
  const matches = useMemo(() => {
    if (!query || previews.length === 0) return null;
    const exact = findItems(previews, query);
    if (exact.size > 0) return exact;
    if (similar?.query !== query) return null;
    const known = new Set(previews.map(({ key }) => key));
    return new Set(similar.keys.filter((key) => known.has(key)));
  }, [query, previews, similar]);

  let summary = "";
  if (matches) {
    summary =
      matches.size === 0
        ? "No matches"
        : `${matches.size} ${matches.size === 1 ? "match" : "matches"}`;
  }

  const views = useMemo(
    () => (matches ? groupByView(sigma.getGraph(), previews, matches) : []),
    [sigma, previews, matches]
  );

  useEffect(() => {
    let focus: Focus | null = null;
    if (emphasizedNode && relatedNodes) {
      const shownAs = highlightNode
        ? "highlight"
        : emphasizedNode === defaultNode
          ? "none"
          : "preview";
      focus = { key: emphasizedNode, related: relatedNodes, shownAs };
    }
    controller.setEmphasis({ focus, matches });
  }, [
    controller,
    emphasizedNode,
    relatedNodes,
    matches,
    defaultNode,
    highlightNode,
  ]);

  const flyTo = (keys: Iterable<string>) => {
    const panel = searchPanel.current;
    const map = sigma.getContainer().getBoundingClientRect();
    controller.flyTo(
      keys,
      panel ? map.bottom - panel.getBoundingClientRect().top : 0
    );
  };

  // The map moves to the results of a new search, but not again when the items change later.
  useEffect(() => {
    if (flownTo.current === query) return;
    if (!query) {
      flownTo.current = "";
      controller.camera.flyHome();
    } else if (matches && matches.size > 0) {
      // Without results, the map still waits for items that have not arrived yet.
      flownTo.current = query;
      flyTo(matches);
    }
  });

  useEffect(() => {
    registerEvents({
      enterNode: (event) => {
        setFocusNode(event.node);
      },
      leaveNode: () => {
        setFocusNode(temporaryDefaultNode ? temporaryDefaultNode : defaultNode);
      },
      clickNode: (event) => {
        setTemporaryDefaultNode(event.node);
        // On a touch screen, no other event focuses the node before.
        setFocusNode(event.node);
      },
      clickStage: () => {
        setTemporaryDefaultNode(null);
        setFocusNode(defaultNode);
      },
      rightClickNode: (event) => {
        navigator.clipboard.writeText(event.node);
        event.event.original.preventDefault();
        event.preventSigmaDefault();
      },
      doubleClickNode: (event) => {
        navigate(`/${baseManager?.getName()}/${event.node}`);
        event.event.original.preventDefault();
        event.preventSigmaDefault();
      },
    });
  }, [
    registerEvents,
    temporaryDefaultNode,
    setTemporaryDefaultNode,
    setFocusNode,
    defaultNode,
    navigate,
    baseManager,
  ]);

  return (
    <>
      <MapPreviews previews={previews} controller={controller} />
      <div className="visually-hidden" role="status">
        {summary}
      </div>
      {matches && (
        <MapSearch
          ref={searchPanel}
          summary={summary}
          views={views}
          baseName={baseManager?.getName() ?? ""}
          onSelect={flyTo}
        />
      )}
      {layoutFailed && (
        <div className="navigation__error" role="alert">
          The map could not be arranged. Reload the page to try again.
        </div>
      )}
      {!defaultNode && (
        <button
          className="navigation__home button button--round"
          title="Show the whole map"
          aria-label="Show the whole map"
          onClick={() => controller.camera.flyHome()}
        >
          <ArrowsFullscreen />
        </button>
      )}
    </>
  );
}

/**
 *   Navigation uses a strongly typed version.
 *
 *   Hence the NodePictogramProgram is recreated here with the correct attribute types.
 *   Note that the other configuration options stem from the exported NodePictogramProgram
 *   in node-image.
 */
const NodePictogramProgram = createNodeImageProgram<
  NodeAttributes,
  EdgeAttributes,
  GraphAttributes
>({
  keepWithinCircle: false,
  size: { mode: "force", value: 256 },
  drawingMode: "color",
  // The previews show the icons centered by their box. Centered by their visible part, the icons would jump when a preview opens.
  correctCentering: false,
});

const sigmaSettings = {
  zIndex: true,
  allowInvalidContainer: true,
  // The previews are always upright.
  enableCameraRotation: false,
  nodeProgramClasses: {
    pictogram: NodePictogramProgram,
  },
  // MapController sets the sizes of the icons in px.
  itemSizesReference: "screen",
  zoomToSizeRatioFunction: () => 1,
} satisfies Partial<Settings<NodeAttributes, EdgeAttributes, GraphAttributes>>;

/**
 *   The navigation view in terms of a graph.
 *
 *   Zooming in, the nodes turn into previews wherever there is room for them.
 *
 *   @param defaultNode the node whose parents and children are emphasized when no other node is focused or hovered.
 *   @param searchQuery a search string. The map moves to the nodes that satisfy it and emphasizes them. It should
 *                      never be set at the same time as defaultNode.
 *   @param highlightNode a node that is highlighted and emphasized with its parents and children, before any focused or
 *                        hovered node and without its preview, as the list of child items already shows it.
 */
export function Navigation({
  defaultNode,
  searchQuery,
  highlightNode,
}: {
  defaultNode: string | null;
  searchQuery?: string;
  highlightNode?: string | null;
}) {
  const [focusNode, setFocusNode] = useState<string | null>(null);
  const [temporaryDefaultNode, setTemporaryDefaultNode] = useState<
    string | null
  >(null);

  return (
    <nav className="navigation">
      <SigmaContainer<NodeAttributes, EdgeAttributes, GraphAttributes>
        style={sigmaStyle}
        settings={sigmaSettings}
      >
        <GraphController
          defaultNode={defaultNode}
          searchQuery={searchQuery ?? ""}
          focusNode={focusNode}
          highlightNode={highlightNode ?? null}
          temporaryDefaultNode={temporaryDefaultNode}
          setFocusNode={setFocusNode}
          setTemporaryDefaultNode={setTemporaryDefaultNode}
        />
      </SigmaContainer>
    </nav>
  );
}
