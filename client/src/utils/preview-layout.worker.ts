import { planPreviews, type PreviewNode } from "./preview-layout";

/**
 * Plans the previews of the map in the background, as this takes about half a second for a thousand nodes and several seconds for five thousand.
 */
self.onmessage = ({
  data,
}: MessageEvent<{
  nodes: PreviewNode[];
  matches: Set<string> | null;
  open: Set<string> | null;
}>) => {
  self.postMessage(planPreviews(data.nodes, data.matches, data.open));
};
