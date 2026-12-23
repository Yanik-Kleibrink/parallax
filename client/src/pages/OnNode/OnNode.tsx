import { Sidebar, NodeView } from "@/components";
import {
  BaseManagerContext,
  pageTitle,
  type RemoteNavigationState,
} from "@/providers";

import {
  useParams,
  useNavigate,
  useLocation,
  useNavigationType,
  type MetaFunction,
} from "react-router";
import { useState, useEffect, useContext, useMemo } from "react";
import { ArrowsAngleExpand } from "react-bootstrap-icons";

import "./OnNode.scss";

// Set the window title.
export const meta: MetaFunction = ({ params }) => [
  { title: pageTitle(params.node) },
];

export default function OnNode() {
  const [layout, setLayout] = useState<"vertical" | "horizontal">("horizontal");
  const [maxNumberOfOpenWindows, setMaxNumberOfOpenWindows] = useState(1);
  const [navigationState, setNavigationState] = useState<"Open" | "Minimized">(
    "Open"
  );
  const [modalNode, setModalNode] = useState<string | null>(null);
  const location = useLocation();
  const navigationType = useNavigationType();
  // A section or PDF page that the remote control asked for comes as router state (see RemoteNavigationState).
  // The id of a section's headline is node-<key> (see StructuredContentRenderer).
  // Back, forward, and reload (POP) restore the state of their entry, but must not jump to its section or page again.
  const navigationTarget =
    navigationType === "POP"
      ? null
      : (location.state as Partial<RemoteNavigationState> | null);
  const section = navigationTarget?.section;
  const page = navigationTarget?.page;
  const sectionHash =
    typeof section === "string" ? `node-${section}` : undefined;
  // The location key makes every navigation with a page a new target, so opening the same page again scrolls again.
  const pdfPage = useMemo(
    () => (typeof page === "number" ? { page, key: location.key } : undefined),
    [page, location.key]
  );
  const [hash, setHash] = useState<string | undefined>(sectionHash);

  // Each navigation has its own key, so opening the same section again scrolls again.
  // Every navigation replaces the target, so that a target that was never found does not jump later on another page.
  // Adjusted during render rather than in an effect, which would render the page a second time.
  const [hashLocation, setHashLocation] = useState(location.key);
  if (hashLocation !== location.key) {
    setHashLocation(location.key);
    setHash(sectionHash);
    setModalNode(null); // A preview modal would cover the page that the navigation shows.
  }

  const { base, node } = useParams<{ base: string; node: string }>();
  const navigate = useNavigate();
  const baseManager = useContext(BaseManagerContext);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const query250 = window.matchMedia("(min-width: 250ch)");
    const query150 = window.matchMedia("(min-width: 150ch)");

    const updateLayout = () => {
      if (query250.matches) {
        setLayout("horizontal");
        setMaxNumberOfOpenWindows(2);
      } else if (query150.matches) {
        setLayout("horizontal");
        setMaxNumberOfOpenWindows(1);
      } else {
        setLayout("vertical");
        setMaxNumberOfOpenWindows(1);
        setNavigationState("Minimized");
      }
    };

    // Initial sync
    updateLayout();

    query250.addEventListener("change", updateLayout);
    query150.addEventListener("change", updateLayout);

    return () => {
      query250.removeEventListener("change", updateLayout);
      query150.removeEventListener("change", updateLayout);
    };
  }, [setLayout, setMaxNumberOfOpenWindows, setNavigationState]);

  // Derived during render: an effect that sets it would render the whole page (and everything below) a second time.
  const nodePreviewFunction = useMemo(() => {
    if (!baseManager) return undefined;
    if (layout === "vertical") {
      return (nodeID: string) => {
        navigate(`/${baseManager.getName()}/${nodeID}`);
      };
    }
    return (nodeID: string) => setModalNode(nodeID);
  }, [layout, baseManager, navigate]);

  return (
    <div
      className={["on-node-container", `on-node-container--${layout}`].join(
        " "
      )}
    >
      {layout === "horizontal" && (
        <div
          className={[
            "on-node-container__sidebar",
            navigationState === "Minimized" &&
              "on-node-container__sidebar--minimized",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <Sidebar
            defaultNode={node!}
            minimized={navigationState === "Minimized"}
            setMinimized={(minimized: boolean) =>
              setNavigationState(minimized ? "Minimized" : "Open")
            }
            layout={layout}
            openPreview={setModalNode}
            covered={modalNode !== null}
          />
        </div>
      )}
      <NodeView
        nodeID={node!}
        // Until the base in the address has loaded, the previous base's item may still be shown, which must not take over the target.
        hash={baseManager?.getName() === base ? hash : undefined}
        setHash={setHash}
        pdfPage={baseManager?.getName() === base ? pdfPage : undefined}
        layout={layout}
        maxOpenWindows={maxNumberOfOpenWindows}
        showNavigationButton={layout === "vertical"}
        nodePreviewFunction={nodePreviewFunction}
      />

      {layout === "horizontal" && modalNode && (
        <div
          className="on-node-container__modal__container"
          onClick={() => {
            // Only events that click on the container and not the modal will reach here
            // as the other events are stopped by the modal.
            setModalNode(null);
          }}
        >
          <div
            className="on-node-container__modal"
            onClick={(event) => {
              event.stopPropagation();
            }}
          >
            <NodeView
              nodeID={modalNode.split("#")[0]}
              hash={
                modalNode.split("#")[1]
                  ? `${modalNode.split("#")[1]}`
                  : undefined
              }
              setHash={(hash) => {
                const modalKey = modalNode.split("#")[0];
                setModalNode(hash ? `${modalKey}#${hash}` : modalKey);
              }}
              layout="horizontal"
              maxOpenWindows={maxNumberOfOpenWindows}
              showNavigationButton={false}
              nodePreviewFunction={nodePreviewFunction}
            />

            <button
              className="on-node-container__modal__pin button button--round"
              onClick={() => {
                setModalNode(null);
                navigate(`/${baseManager?.getName()}/${modalNode}`);
              }}
            >
              <ArrowsAngleExpand />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
