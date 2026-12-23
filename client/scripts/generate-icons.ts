import fs from "node:fs/promises";
import Handlebars from "handlebars";

// Generate assets folder if it does not exist
await fs.mkdir("src/assets", { recursive: true });

const template = await fs.readFile("scripts/icon.svg.hbs", "utf8");

// This ensures that the ids used in the SVG are unique, preventing conflicts when multiple icons are used on the same page.
let id = 1;

const compile = Handlebars.compile(template);

const variants = [
  {
    flavor: "View",
    iconName: "pause",
    segments: 4,
    filled: 0,
    name: "view-inactive",
  },
  {
    flavor: "View",
    iconName: "binoculars-fill",
    segments: 4,
    filled: 1,
    name: "view-start",
  },
  {
    flavor: "View",
    iconName: "binoculars-fill",
    segments: 4,
    filled: 2,
    name: "view-expansion",
  },
  {
    flavor: "View",
    iconName: "binoculars-fill",
    segments: 4,
    filled: 3,
    name: "view-activation",
  },
  {
    flavor: "View",
    iconName: "binoculars-fill",
    segments: 4,
    filled: 4,
    name: "view-active",
  },
  {
    flavor: "Research",
    iconName: "pause",
    segments: 5,
    filled: 0,
    name: "research-paused",
  },
  {
    flavor: "Research",
    iconName: "bug-fill",
    segments: 5,
    filled: 0,
    name: "research-failed",
  },
  {
    flavor: "Research",
    iconName: "flask",
    segments: 5,
    filled: 1,
    name: "research-upgrading",
  },
  {
    flavor: "Research",
    iconName: "flask",
    segments: 5,
    filled: 2,
    name: "research-active",
  },
  {
    flavor: "Research",
    iconName: "flask",
    segments: 5,
    filled: 3,
    name: "research-formalizing",
  },
  {
    flavor: "Research",
    iconName: "flask",
    segments: 5,
    filled: 4,
    name: "research-preprint",
  },
  {
    flavor: "Research",
    iconName: "check-lg",
    segments: 5,
    filled: 5,
    name: "research-published",
  },
  {
    flavor: "Report",
    iconName: "file-earmark-text-fill",
    segments: 2,
    filled: 1,
    name: "report-draft",
  },
  {
    flavor: "Report",
    iconName: "check-lg",
    segments: 2,
    filled: 2,
    name: "report-final",
  },
  {
    flavor: "Report",
    iconName: "bug-fill",
    segments: 2,
    filled: 0,
    name: "report-abandoned",
  },
  {
    flavor: "Project",
    iconName: "folder-fill",
    segments: 1,
    filled: 1,
    name: "project-active",
  },
  {
    flavor: "Project",
    iconName: "bug-fill",
    segments: 1,
    filled: 0,
    name: "project-abandoned",
  },
  {
    flavor: "Teaching",
    iconName: "book-fill",
    segments: 1,
    filled: 1,
    name: "teaching-current",
  },
  {
    flavor: "Teaching",
    iconName: "check-lg",
    segments: 1,
    filled: 0,
    name: "teaching-archived",
  },
  {
    flavor: "Activity",
    iconName: "calendar-event-fill",
    segments: 1,
    filled: 1,
    name: "activity-preparing",
  },
  {
    flavor: "Activity",
    iconName: "check-lg",
    segments: 1,
    filled: 0,
    name: "activity-archived",
  },
  {
    flavor: "Activity",
    iconName: "bug-fill",
    segments: 1,
    filled: 0,
    name: "activity-abandoned",
  },
  {
    flavor: "Talk",
    iconName: "chat-square-text-fill",
    segments: 2,
    filled: 1,
    name: "talk-draft",
  },
  {
    flavor: "Talk",
    iconName: "check-lg",
    segments: 2,
    filled: 2,
    name: "talk-final",
  },
  {
    flavor: "Talk",
    iconName: "bug-fill",
    segments: 2,
    filled: 0,
    name: "talk-abandoned",
  },
  {
    flavor: "Knowledge",
    iconName: "book-fill",
    segments: 0,
    filled: 0,
    name: "knowledge",
  },
];

for (const variant of variants) {
  // Get icon
  const icon = (
    await fs.readFile(
      `node_modules/bootstrap-icons/icons/${variant.iconName}.svg`,
      "utf8"
    )
  )
    .replace(/<svg[^>]*>/i, "") // Remove opening <svg ...> tag
    .replace(/<\/svg>/i, "") // Remove closing </svg> tag
    .trim();
  const circumference = 2 * 40 * Math.PI;
  const gap = circumference * 0.04; // 2% gap
  const gapInside = circumference * 0.05; // 3% gap
  const segmentLength =
    variant.segments == 0
      ? 2 * circumference // Needs to exceed circumference to not create the rounded stop at the end of the circle
      : circumference / variant.segments;
  const segmentContentInside = segmentLength - gapInside; // 3% gap
  const segmentContent = segmentLength - gap; // 2% gap
  const svg = compile({
    ...variant,
    id: id,
    offsetOutside: -gap / 2,
    offsetInside: -gapInside / 2,
    notEmpty: variant.filled != 0,
    patternProgress:
      variant.filled > 0 && variant.segments > 0
        ? `${segmentContent} ${gap} `.repeat(variant.filled - 1) +
          `${segmentContent} ` +
          ((variant.segments - variant.filled) * segmentLength + gap)
        : "",
    patternInside:
      variant.segments > 0 ? `${segmentContentInside} ${gapInside}` : "",
    patternOutside: variant.segments > 0 ? `${segmentContent} ${gap}` : "",
    icon: icon,
  });
  id = id + 1;

  const svgPath = `src/assets/${variant.name}.svg`;

  await fs.writeFile(svgPath, svg, "utf8");
}

/**
 * Read an icon of Bootstrap without its <svg> tag.
 */
async function readIcon(name: string): Promise<string> {
  const icon = await fs.readFile(
    `node_modules/bootstrap-icons/icons/${name}.svg`,
    "utf8"
  );
  return icon
    .replace(/<svg[^>]*>/i, "")
    .replace(/<\/svg>/i, "")
    .trim();
}

const compileReferences = Handlebars.compile(
  await fs.readFile("scripts/references.svg.hbs", "utf8")
);

/**
 * Write the icon of a reference: a hexagon with a symbol cut out and, for an article, three bars around it that show how far it has been read.
 *
 * The bars are apart from each other, so that they do not look like the ring of the round icons.
 * @param name The name of the icon.
 * @param icon The symbol, drawn on 16 x 16, or an empty string for none.
 * @param levels The read and the desire state (0 to 3) of an article. A bar is filled up to the read state, outlined up to the desire state, and pale beyond.
 */
async function writeReference(
  name: string,
  icon: string,
  levels?: { achieved: number; desired: number }
) {
  // Without the bars, there is room for a larger hexagon.
  const radius = levels ? 37 : 43;
  const scale = levels ? 2.8 : 3;
  const svg = compileReferences({
    id: id,
    icon,
    mask: icon ? `url(#iconMask_${id})` : "none",
    iconTransform: `translate(${70 - 8 * scale} ${70 - 8 * scale}) scale(${scale})`,
    points: [0, 60, 120, 180, 240, 300]
      .map((angle) => (angle * Math.PI) / 180)
      .map((angle) =>
        [70 + radius * Math.cos(angle), 70 + radius * Math.sin(angle)]
          .map((coordinate) => coordinate.toFixed(2))
          .join(",")
      )
      .join(" "),
    bars: levels
      ? [0, 1, 2].map((level) => ({
          angle: 120 * level,
          achieved: level < levels.achieved,
          desired: level < levels.desired,
        }))
      : [],
  });
  id = id + 1;

  await fs.writeFile(`src/assets/${name}.svg`, svg, "utf8");
}

const variantsReferences = [
  {
    name: "paper",
    // Lines of text, as the journal icons of Bootstrap are too detailed for the size in lists.
    icon: `<path d="M3.2 4.6h9.6M3.2 8h9.6M3.2 11.4h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
  },
  {
    name: "talk",
    icon: await readIcon("chat-square-text-fill"),
  },
  {
    name: "patent",
    icon: await readIcon("file-earmark-text-fill"),
  },
];

const states = ["new", "one", "two", "three"];
for (const { name, icon } of variantsReferences) {
  for (const [desired, desireState] of states.entries()) {
    for (const [achieved, readState] of states.entries()) {
      await writeReference(`${name}-${readState}-${desireState}`, icon, {
        achieved,
        desired,
      });
    }
  }
}

await writeReference("generalreference", await readIcon("book-fill"));
await writeReference("discussion", await readIcon("people-fill"));
// The generic reference icon.
await writeReference("reference", "");

// Copy tag icon
const tagIcon = await fs.readFile(
  `node_modules/bootstrap-icons/icons/tag-fill.svg`,
  "utf8"
);
await fs.writeFile(`src/assets/tag.svg`, tagIcon, "utf8");

// These icons are shown at the size of text, where the detailed icons above are not legible.
const miniIcons = [
  {
    name: "article",
    iconName: "journal-text",
  },
  {
    name: "generalreference",
    iconName: "book",
  },
  {
    name: "knowledge",
    iconName: "book-fill",
  },
  {
    name: "research",
    iconName: "flask",
  },
  {
    name: "report",
    iconName: "file-earmark-text",
  },
  {
    name: "project",
    iconName: "folder",
  },
  {
    name: "teaching",
    iconName: "book",
  },
  {
    name: "activity",
    iconName: "calendar-event",
  },
  {
    name: "talk",
    iconName: "chat-square-text",
  },
  {
    name: "view",
    iconName: "binoculars",
  },
  {
    name: "error",
    iconName: "exclamation-triangle",
  },
];

for (const miniIcon of miniIcons) {
  const icon = await fs.readFile(
    `node_modules/bootstrap-icons/icons/${miniIcon.iconName}.svg`,
    "utf8"
  );
  await fs.writeFile(`src/assets/${miniIcon.name}-mini.svg`, icon, "utf8");
}
