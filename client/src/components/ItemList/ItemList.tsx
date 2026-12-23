import { StructuredContentRenderer } from "@/components";
import type { Item, Tag } from "@/models";
import { BaseManagerContext } from "@/providers";
import {
  convertToString,
  getColorForFlavor,
  getIconForFlavorReact,
  getNode,
} from "@/utils";

import {
  createElement,
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ContextType,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import {
  CaretDownFill,
  ChevronDown,
  ListNested,
  Search,
  XLg,
} from "react-bootstrap-icons";
import { Link, useNavigate } from "react-router";

import "./ItemList.scss";

/**
 * The share of the sidebar that the list may cover. Dragged below the minimum, it closes.
 */
const MIN_HEIGHT = 0.25;
const MAX_HEIGHT = 0.9;
const DEFAULT_HEIGHT = 0.55;

/**
 * The time (ms) and distance (px) within which a second click makes a double-click.
 */
const DOUBLE_CLICK_TIME = 400;
const DOUBLE_CLICK_DISTANCE = 6;

/**
 * How long (ms) the pointer or the selection rests on an entry before the map highlights it, so that moving across the list does not redraw the map for every entry.
 */
const HIGHLIGHT_DELAY = 80;

const OPEN_KEY = "item-list-open";
const HEIGHT_KEY = "item-list-height";

/**
 * Read a remembered setting, or null if there is none or the browser blocks the storage.
 */
function readSetting(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * Remember a setting on this device. It is only lost if the browser blocks the storage.
 */
function writeSetting(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The setting then lasts until the page is reloaded.
  }
}

/**
 * Read the remembered height of the list as a share of the sidebar.
 */
function readHeight(): number {
  const height = Number(readSetting(HEIGHT_KEY));
  return height >= MIN_HEIGHT && height <= MAX_HEIGHT ? height : DEFAULT_HEIGHT;
}

/**
 * A tag with its child items and subtags, as the list shows it.
 */
interface Group {
  /**
   * The ID of the tag's node in the map (<item key>.<tag key>...).
   */
  id: string;
  tag: Tag;
  items: string[];
  groups: Group[];
}

/**
 * Get the groups of some tags. Tags without items at any level are left out.
 * @param parentID The ID of the node that the tags belong to.
 * @param tags The tags.
 * @param matches Whether an item is shown.
 */
function toGroups(
  parentID: string,
  tags: Tag[],
  matches: (key: string) => boolean
): Group[] {
  return tags
    .map((tag) => {
      const id = `${parentID}.${tag.key}`;
      return {
        id,
        tag,
        items: [...new Set(tag.subitems)].filter(matches),
        groups: toGroups(id, tag.subtags, matches),
      };
    })
    .filter((group) => group.items.length > 0 || group.groups.length > 0);
}

/**
 * Get the keys of the items in a group and its subgroups, each once, as an item can have several tags.
 */
function groupKeys(group: Group): Set<string> {
  return new Set([
    ...group.items,
    ...group.groups.flatMap((subgroup) => [...groupKeys(subgroup)]),
  ]);
}

/**
 * Get the IDs of the entries (<tag ID>/<item key>) in the order in which they are shown.
 */
function entryIDs(groups: Group[], folded: Set<string>): string[] {
  return groups.flatMap((group) =>
    folded.has(group.id)
      ? []
      : [
          ...group.items.map((key) => `${group.id}/${key}`),
          ...entryIDs(group.groups, folded),
        ]
  );
}

/**
 * Get the key of the item of an entry.
 */
function entryKey(entryID: string): string {
  return entryID.slice(entryID.lastIndexOf("/") + 1);
}

/**
 * Bring a text into the form in which the filter compares it: lower case and without accents.
 */
function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/**
 * Get the text of an item that the filter searches: its key, title, authors, and year.
 */
function searchText(key: string, item: Item | undefined): string {
  const citation = item?.citation_information;
  return normalize(
    [
      key,
      item?.title ? convertToString(item.title) : "",
      citation?.title,
      ...(citation?.authors ?? []),
      citation?.year,
    ].join(" ")
  );
}

/**
 * Get the last name from a name of the form "First Last" or "Last, First".
 */
function lastName(author: string): string {
  return author.includes(",")
    ? author.split(",")[0].trim()
    : (author.trim().split(/\s+/).pop() ?? "");
}

/**
 * Get those of the items whose last version is still at hand.
 */
function cachedItems(
  baseManager: ContextType<typeof BaseManagerContext>,
  keys: string[]
): Map<string, Item> {
  return new Map(
    keys.flatMap((key) => {
      const item = baseManager?.cached(key);
      return item ? [[key, item] as const] : [];
    })
  );
}

/**
 * Subscribe to several items at once.
 *
 * The items arrive one by one, so all that arrive within a frame are passed on together. Until an item arrives, its last known version is used.
 * @param keys The keys of the items.
 * @returns The items that have arrived.
 */
function useItems(keys: string[]): Map<string, Item> {
  const baseManager = useContext(BaseManagerContext);
  const [items, setItems] = useState(() => cachedItems(baseManager, keys));

  // The keys as one value, so that an edit of the page that keeps its child items does not subscribe again.
  const joinedKeys = keys.join("\n");
  useEffect(() => {
    if (!baseManager || !joinedKeys) return;
    const keys = joinedKeys.split("\n");
    const arrived = cachedItems(baseManager, keys);
    let stopped = false;
    let frame: number | undefined;
    const unsubscribe = keys.map((key) =>
      baseManager.subscribe(key, (item) => {
        if (stopped) return; // An item that was being read can still arrive after unsubscribing.
        arrived.set(key, item);
        frame ??= requestAnimationFrame(() => {
          frame = undefined;
          setItems((previous) => {
            const next = new Map<string, Item>();
            for (const key of keys) {
              const item = arrived.get(key) ?? previous.get(key);
              if (item) next.set(key, item);
            }
            return next;
          });
        });
      })
    );
    return () => {
      stopped = true;
      unsubscribe.forEach((stop) => stop());
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [baseManager, joinedKeys]);

  return items;
}

/**
 * The child items of the open item, in a panel that slides up over the map, and the button that opens it.
 *
 * The items are grouped by the tags of the open item, in the same hierarchy. Nothing is shown for an item without child items.
 * Whether the panel is open and its height are remembered on this device.
 * The key "/" opens the panel and starts filtering.
 * @param nodeID The open item (or tag).
 * @param minimized Whether the sidebar is minimized, which hides the panel and shows a button for the strip instead (see Sidebar).
 * @param setMinimized The function that minimizes the sidebar or opens it again.
 * @param showButton Whether the button is shown while the panel is closed.
 * @param shortcut Whether the key "/" is active.
 * @param openPreview The function that opens an item in a preview.
 * @param setHighlight The function that is called with the ID of the node that the map should highlight, or with null.
 */
export function ItemList({
  nodeID,
  minimized,
  setMinimized,
  showButton,
  shortcut,
  openPreview,
  setHighlight,
}: {
  nodeID: string;
  minimized: boolean;
  setMinimized: (minimized: boolean) => void;
  showButton: boolean;
  shortcut: boolean;
  openPreview: (key: string) => void;
  setHighlight: (nodeID: string | null) => void;
}) {
  const baseManager = useContext(BaseManagerContext);
  const key = nodeID.split(".")[0];

  const [item, setItem] = useState<Item | null>(null);
  useEffect(() => baseManager?.subscribe(key, setItem), [baseManager, key]);

  const loaded = item?.key === key;
  const tags = useMemo(() => {
    const node = item?.key === key ? getNode(nodeID, item) : null;
    if (!node) return [];
    // A tag that is open itself is shown as the only group.
    if ("subtags" in node) return [node];
    return node.content.flatMap((content) =>
      "Tag" in content ? [content.Tag] : []
    );
  }, [item, key, nodeID]);
  // The IDs of the tags continue that of the node around them.
  const parentID = nodeID.includes(".")
    ? nodeID.slice(0, nodeID.lastIndexOf("."))
    : nodeID;
  const isEmpty = useMemo(
    () => toGroups(parentID, tags, () => true).length === 0,
    [parentID, tags]
  );

  const [open, setOpen] = useState(() => readSetting(OPEN_KEY) === "true");
  const [closing, setClosing] = useState(false);
  const [focusFilter, setFocusFilter] = useState(false);

  const changeOpen = (open: boolean) => {
    setOpen(open);
    setClosing(!open);
    setFocusFilter(false);
    writeSetting(OPEN_KEY, String(open));
    if (!open) setHighlight(null);
  };

  useEffect(() => {
    if (!shortcut || isEmpty) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey)
        return;
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable]"))
        return;
      event.preventDefault(); // Otherwise the slash is typed into the filter (or opens the search of Firefox).
      setMinimized(false);
      setOpen(true);
      setClosing(false);
      setFocusFilter(true);
      writeSetting(OPEN_KEY, "true");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcut, isEmpty, setMinimized]);

  // A panel that goes away while it slides out does not finish, and would otherwise slide out again when it is shown next.
  if (closing && (minimized || (loaded && isEmpty))) setClosing(false);

  // While the next item loads, the panel stays, so that it does not slide in again on every page.
  if (loaded && isEmpty) return null;

  if (minimized) {
    if (!loaded) return null;
    return (
      <button
        className="sidebar-container__strip-button"
        title="Child items (/)"
        aria-label="Child items"
        onClick={() => {
          setMinimized(false);
          changeOpen(true);
        }}
      >
        <ListNested />
      </button>
    );
  }

  if (!open && !closing) {
    if (!showButton || !loaded) return null;
    return (
      <button
        className="item-list__open button button--round"
        title="Child items (/)"
        aria-label="Child items"
        onClick={() => changeOpen(true)}
      >
        <ListNested />
      </button>
    );
  }

  return (
    <ItemListPanel
      parentID={parentID}
      nodeID={nodeID}
      tags={tags}
      accent={getColorForFlavor(loaded && item ? item.flavor : "Tag")}
      closing={closing}
      focusFilter={focusFilter}
      onFilterFocused={() => setFocusFilter(false)}
      onClose={() => changeOpen(false)}
      onClosed={() => setClosing(false)}
      openPreview={openPreview}
      setHighlight={setHighlight}
    />
  );
}

/**
 * The panel of the ItemList: a handle to change its height, the filter, and the list.
 * @param parentID The ID of the node that the tags belong to.
 * @param nodeID The open item (or tag). The filter is cleared when it changes.
 * @param tags The tags whose items are listed.
 * @param accent The color of the open item.
 * @param closing Whether the panel is sliding out.
 * @param focusFilter Whether the filter should take the focus.
 * @param onFilterFocused The function that is called once it has.
 * @param onClose The function that starts closing the panel.
 * @param onClosed The function that is called once the panel has slid out.
 * @param openPreview The function that opens an item in a preview.
 * @param setHighlight The function that sets the node that the map highlights.
 */
function ItemListPanel({
  parentID,
  nodeID,
  tags,
  accent,
  closing,
  focusFilter,
  onFilterFocused,
  onClose,
  onClosed,
  openPreview,
  setHighlight,
}: {
  parentID: string;
  nodeID: string;
  tags: Tag[];
  accent: string;
  closing: boolean;
  focusFilter: boolean;
  onFilterFocused: () => void;
  onClose: () => void;
  onClosed: () => void;
  openPreview: (key: string) => void;
  setHighlight: (nodeID: string | null) => void;
}) {
  const baseManager = useContext(BaseManagerContext);
  const navigate = useNavigate();

  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [folded, setFolded] = useState<Set<string>>(new Set());

  const [shownNode, setShownNode] = useState(nodeID);
  if (shownNode !== nodeID) {
    setShownNode(nodeID);
    setQuery("");
    setSelected(null);
  }

  const allKeys = useMemo(
    () => [
      ...new Set(
        toGroups(parentID, tags, () => true).flatMap((group) => [
          ...groupKeys(group),
        ])
      ),
    ],
    [parentID, tags]
  );
  const items = useItems(allKeys);

  // Every word of the filter has to occur, in any order.
  const groupsFor = (query: string) => {
    const words = normalize(query).split(/\s+/).filter(Boolean);
    return toGroups(parentID, tags, (key) => {
      if (words.length === 0) return true;
      const text = searchText(key, items.get(key));
      return words.every((word) => text.includes(word));
    });
  };
  const filtering = query.trim() !== "";
  const groups = groupsFor(query);
  // The filter shows every match, also in folded tags.
  const shownFolded = filtering ? new Set<string>() : folded;
  const entries = entryIDs(groups, shownFolded);
  const matchCount = new Set(entries.map(entryKey)).size;

  const root = useRef<HTMLDivElement>(null);
  const filter = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!focusFilter) return;
    // Without preventScroll, the browser scrolls the sidebar to the panel, which is still sliding in.
    filter.current?.focus({ preventScroll: true });
    filter.current?.select();
    onFilterFocused();
  }, [focusFilter, onFilterFocused]);

  // The map highlights the entry under the pointer, and otherwise the selected one.
  const highlightTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const highlighted = useRef<string | null>(null);
  const highlight = (id: string | null) => {
    if (id === highlighted.current) return;
    highlighted.current = id;
    clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(
      () => setHighlight(id ?? (selected && entryKey(selected))),
      HIGHLIGHT_DELAY
    );
  };
  useEffect(
    () => () => {
      highlighted.current = null;
      clearTimeout(highlightTimer.current);
      setHighlight(null);
    },
    [nodeID, setHighlight]
  );

  const select = (entry: string | null) => {
    setSelected(entry);
    highlighted.current = null;
    clearTimeout(highlightTimer.current);
    // Delayed as well, so that holding an arrow key does not redraw the map for every entry.
    highlightTimer.current = setTimeout(
      () => setHighlight(entry && entryKey(entry)),
      HIGHLIGHT_DELAY
    );
  };

  // Keep the selected entry in view, moving only the list.
  useLayoutEffect(() => {
    if (!selected) return;
    list.current
      ?.querySelector("[aria-current]")
      ?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const changeQuery = (query: string) => {
    setQuery(query);
    select(
      query.trim() === ""
        ? null
        : (entryIDs(groupsFor(query), new Set())[0] ?? null)
    );
  };

  const onFilterKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return; // The key belongs to an accent or character being composed.
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (entries.length === 0) return;
      const index = selected ? entries.indexOf(selected) : -1;
      const next =
        event.key === "ArrowDown"
          ? Math.min(index + 1, entries.length - 1)
          : Math.max(index - 1, 0);
      select(entries[next]);
    } else if (event.key === "Enter") {
      if (!selected || !entries.includes(selected)) return;
      event.preventDefault();
      filter.current?.blur(); // Typing must not go on filtering behind the preview.
      openPreview(entryKey(selected));
    } else if (event.key === "Escape") {
      if (query) changeQuery("");
      else filter.current?.blur();
    }
  };

  // A click opens the preview at once, which then covers the entry. So the second click of a double-click never reaches the entry and is caught here.
  const stopDoubleClick = useRef<() => void>(undefined);
  useEffect(() => () => stopDoubleClick.current?.(), []);
  const onEntryClick = (event: MouseEvent, key: string) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return; // The browser opens the link in a new tab or window.
    event.preventDefault();
    const { clientX, clientY } = event;

    const onSecondClick = (second: globalThis.MouseEvent) => {
      stopDoubleClick.current?.();
      if (
        Math.hypot(second.clientX - clientX, second.clientY - clientY) >
        DOUBLE_CLICK_DISTANCE
      )
        return;
      second.preventDefault();
      second.stopPropagation();
      navigate(`/${baseManager?.getName()}/${key}`);
    };
    stopDoubleClick.current?.();
    const timer = setTimeout(
      () => stopDoubleClick.current?.(),
      DOUBLE_CLICK_TIME
    );
    // Added after this click has ended, which would otherwise count as the second one.
    const start = setTimeout(() =>
      window.addEventListener("click", onSecondClick, true)
    );
    stopDoubleClick.current = () => {
      clearTimeout(timer);
      clearTimeout(start);
      window.removeEventListener("click", onSecondClick, true);
    };

    openPreview(key);
  };

  // The height is changed directly, as rendering the list on every move would be slow for long lists.
  const height = useRef(DEFAULT_HEIGHT);
  const applyHeight = (value: number) => {
    height.current = value;
    root.current?.style.setProperty("--height", `${value * 100}%`);
  };
  useLayoutEffect(() => applyHeight(readHeight()), []);

  const onHandleMove = (event: PointerEvent<HTMLDivElement>) => {
    const sidebar = root.current?.parentElement;
    if (!sidebar || !event.currentTarget.hasPointerCapture(event.pointerId))
      return;
    const { bottom, height } = sidebar.getBoundingClientRect();
    applyHeight(
      Math.min(Math.max((bottom - event.clientY) / height, 0.05), MAX_HEIGHT)
    );
  };
  const onHandleEnd = () => {
    if (height.current < MIN_HEIGHT) onClose();
    else writeSetting(HEIGHT_KEY, String(height.current));
  };

  return (
    <div
      ref={root}
      className={["item-list", closing && "item-list--closing"]
        .filter(Boolean)
        .join(" ")}
      style={{ "--accent": accent } as CSSProperties}
      onAnimationEnd={(event) => {
        if (closing && event.target === event.currentTarget) onClosed();
      }}
    >
      <div
        className="item-list__handle"
        onPointerDown={(event) =>
          event.currentTarget.setPointerCapture(event.pointerId)
        }
        onPointerMove={onHandleMove}
        onLostPointerCapture={onHandleEnd}
      />
      <div className="item-list__header">
        <label className="item-list__filter">
          <Search />
          <input
            ref={filter}
            type="text"
            placeholder={`Filter ${allKeys.length} ${allKeys.length === 1 ? "item" : "items"}`}
            aria-label="Filter the child items"
            value={query}
            onChange={(event) => changeQuery(event.target.value)}
            onKeyDown={onFilterKey}
          />
          {filtering && (
            <span className="item-list__filter__count">
              {matchCount} of {allKeys.length}
            </span>
          )}
          {query && (
            <button
              title="Clear the filter"
              aria-label="Clear the filter"
              onClick={() => {
                changeQuery("");
                filter.current?.focus();
              }}
            >
              <XLg />
            </button>
          )}
        </label>
        <button
          className="item-list__close"
          title="Close the list"
          aria-label="Close the list"
          onClick={onClose}
        >
          <ChevronDown />
        </button>
      </div>

      <div
        ref={list}
        className="item-list__list"
        onPointerLeave={() => highlight(null)}
      >
        {groups.map((group) => (
          <ItemGroup
            key={group.id}
            group={group}
            context={{
              items,
              folded: shownFolded,
              selected,
              baseName: baseManager?.getName() ?? "",
              toggle: filtering
                ? undefined
                : (id) =>
                    setFolded((folded) => {
                      const next = new Set(folded);
                      if (!next.delete(id)) next.add(id);
                      return next;
                    }),
              highlight,
              onEntryClick,
            }}
          />
        ))}
        {filtering && entries.length === 0 && (
          <p className="item-list__none">No matching items</p>
        )}
      </div>
    </div>
  );
}

/**
 * What the groups of the list share.
 */
interface ItemGroupContext {
  /**
   * The items that have arrived.
   */
  items: Map<string, Item>;

  /**
   * The IDs of the folded tags.
   */
  folded: Set<string>;

  /**
   * The ID of the entry that the keyboard has selected (see entryIDs).
   */
  selected: string | null;

  /**
   * The name of the base, for the links.
   */
  baseName: string;

  /**
   * Fold or unfold a tag. It is undefined while filtering, when every tag is unfolded.
   */
  toggle?: (id: string) => void;

  /**
   * Highlight a node in the map.
   *
   * It is called when the pointer moves, not when it enters an entry, which also happens when the panel opens or scrolls under a resting pointer.
   */
  highlight: (nodeID: string) => void;
  onEntryClick: (event: MouseEvent, key: string) => void;
}

/**
 * A tag with its items, followed by its subtags.
 */
function ItemGroup({
  group,
  context,
}: {
  group: Group;
  context: ItemGroupContext;
}) {
  const folded = context.folded.has(group.id);
  return (
    <section>
      <button
        className="item-list__tag"
        aria-expanded={!folded}
        disabled={!context.toggle}
        onClick={() => context.toggle?.(group.id)}
        onPointerMove={() => context.highlight(group.id)}
      >
        <CaretDownFill
          className={[
            "item-list__tag__caret",
            folded && "item-list__tag__caret--folded",
          ]
            .filter(Boolean)
            .join(" ")}
        />
        <span className="item-list__tag__title">
          {group.tag.title.map((content, index) => (
            <StructuredContentRenderer
              key={index}
              content={content}
              context={{ depth: 0 }}
            />
          ))}
        </span>
        <span className="item-list__tag__count">{groupKeys(group).size}</span>
      </button>
      {!folded && (
        <div className="item-list__children">
          {group.items.map((key) => {
            const selected = context.selected === `${group.id}/${key}`;
            return (
              <Link
                key={key}
                to={`/${context.baseName}/${key}`}
                className={[
                  "item-list__entry",
                  selected && "item-list__entry--selected",
                ]
                  .filter(Boolean)
                  .join(" ")}
                aria-current={selected || undefined}
                onClick={(event) => context.onEntryClick(event, key)}
                onPointerMove={() => context.highlight(key)}
              >
                <ItemEntry itemKey={key} item={context.items.get(key)} />
              </Link>
            );
          })}
          {group.groups.map((subgroup) => (
            <ItemGroup key={subgroup.id} group={subgroup} context={context} />
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * The content of an entry: the icon, the title, and the authors with the year. A discussion shows its participants and its date.
 *
 * Until the item arrives, it shows the key. It is memoized, as every key press in the filter renders the list.
 */
const ItemEntry = memo(function ItemEntry({
  itemKey,
  item,
}: {
  itemKey: string;
  item: Item | undefined;
}) {
  const citation = item?.citation_information;
  const flavor = item?.flavor ?? "Unknown";
  const authors = citation?.authors ?? [];
  const isDiscussion =
    flavor === "GeneralReference" && citation?.subtype === "Discussion";

  let title;
  let names = "";
  let date;
  let tooltip;
  if (isDiscussion && citation) {
    title = authors.join(", ") || itemKey;
    // The day and month count from 0.
    date = [
      citation.day !== null ? `${citation.day + 1}.` : "",
      citation.month !== null ? `${citation.month + 1}.` : "",
      citation.year ?? "",
    ].join("");
    tooltip = [title, citation.location, date].filter(Boolean).join("\n");
  } else {
    title = item?.title?.length
      ? item.title.map((content, index) => (
          <StructuredContentRenderer
            key={index}
            content={content}
            context={{ depth: 0 }}
          />
        ))
      : citation?.title || itemKey;
    names =
      authors.length > 3
        ? `${lastName(authors[0])} et al.`
        : authors.map(lastName).join(", ");
    date = citation?.year ?? "";
    tooltip = [
      citation?.title ||
        (item?.title ? convertToString(item.title).trim() : "") ||
        itemKey,
      authors.join(", "),
    ]
      .filter(Boolean)
      .join("\n");
  }

  return (
    <>
      {item ? (
        createElement(
          getIconForFlavorReact(flavor, citation?.subtype ?? null),
          {
            color: getColorForFlavor(flavor),
            className: "item-list__entry__icon",
          }
        )
      ) : (
        <span className="item-list__entry__icon" />
      )}
      <span className="item-list__entry__title" title={tooltip}>
        {title}
      </span>
      <span className="item-list__entry__names">{names}</span>
      <span className="item-list__entry__date">{date}</span>
    </>
  );
});
