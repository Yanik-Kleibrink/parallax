import type { StructuredContent, Item, ProgressState } from "@/models";
import { BaseManagerContext } from "@/providers";
import { ProgressIcon } from "@/utils";
import { StructuredContentRenderer } from "@/components";

import { useContext, useEffect, useState } from "react";

import "./StructuredSectionRenderer.scss";

/**
 * A context that tracks important information during the rendering of structured sections.
 */
interface StructuredSectionRendererContext {
  /**
   * The action to undertake when a link is clicked.
   *
   * This might involve opening the contents section. It gets the path of the section (see sectionPath in NodeContent).
   */
  openLink?: (path: string) => void;

  /**
   * The path of the section that the user reads, whose entry is highlighted (see sectionPath in NodeContent).
   */
  currentSection?: string;

  /**
   * The path of the section around the content, through constituents as well. It is empty at the top level.
   */
  path?: string;
}

/**
 * Renders exactly the (progress) sections in the passed content.
 */
export function StructuredSectionRenderer({
  content,
  context,
}: {
  content: StructuredContent;
  context: StructuredSectionRendererContext;
}) {
  if ("Section" in content) {
    return <SectionEntry section={content.Section} context={context} />;
  }
  if ("ProgressSection" in content) {
    return (
      <SectionEntry
        section={content.ProgressSection}
        progress={content.ProgressSection.state}
        context={context}
      />
    );
  }
  if ("Add" in content) {
    return <ConstituentSection name={content.Add} context={context} />;
  }

  return null;
}

/**
 * Renders the entry of one section, followed by the entries of the sections inside it.
 * @param section The section.
 * @param progress The progress state, for a progress section.
 * @param context The rendering context.
 */
function SectionEntry({
  section,
  progress,
  context,
}: {
  section: {
    key: string;
    title: StructuredContent[];
    content: StructuredContent[];
  };
  progress?: ProgressState;
  context: StructuredSectionRendererContext;
}) {
  // The key alone is not enough, as sections with the same title have the same key.
  const path = `${context.path ?? ""}/${section.key}`;
  const current = context.currentSection === path;

  return (
    <li className="structured-section__section">
      {/*
        href is not used to prevent navigate from jumping to the section.
        Instead a custom scroll function in NodeContent will trigger.
          */}
      <a
        onClick={() => context.openLink?.(path)}
        className={[
          "structured-section__section__anchor",
          current && "structured-section__section__anchor--current",
        ]
          .filter(Boolean)
          .join(" ")}
        aria-current={current ? "location" : undefined}
      >
        <span className="structured-section__section__headline">
          <span className="structured-section__section__headline__title">
            {section.title.map((subContent, index) => (
              <StructuredContentRenderer
                key={index}
                content={subContent}
                context={{ depth: 0 }}
              />
            ))}
          </span>
          {progress && (
            <ProgressIcon
              progress={progress}
              className="structured-section__section__headline__progress"
            />
          )}
        </span>
      </a>
      <ul className="structured-section__subsections">
        {section.content
          .filter(
            (subContent) =>
              "Section" in subContent ||
              "ProgressSection" in subContent ||
              "Add" in subContent
          )
          .map((subContent, index) => (
            <StructuredSectionRenderer
              key={index}
              content={subContent}
              context={{ ...context, path }}
            />
          ))}
      </ul>
    </li>
  );
}

/**
 * A component that renders a single constituent of structured content. In particular, it only works when a base manager is available in the context. If a base manager is not available, it will render nothing.
 */
function ConstituentSection({
  name,
  context,
}: {
  name: string;
  context: StructuredSectionRendererContext;
}) {
  const baseManager = useContext(BaseManagerContext);

  // Starts with the item if it is known (see BaseManager.cached), so that a table of contents that opens is complete at once.
  const [item, setItem] = useState<Item | null>(
    () => baseManager?.cached(name) ?? null
  );

  useEffect(() => {
    if (!baseManager) return;

    const unsubscribe = baseManager.subscribe(name, setItem);

    baseManager
      .retrieve(name)
      .then(setItem)
      .catch(() => {});

    return unsubscribe;
  }, [baseManager, name]);

  if (item && item.content) {
    return (
      <>
        {item.content.map((subContent, index) => (
          <StructuredSectionRenderer
            key={index}
            content={subContent}
            context={context}
          />
        ))}
      </>
    );
  } else {
    return null;
  }
}
