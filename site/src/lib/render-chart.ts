// Model and SVG layout for the "Estimated renders by section" chart. Everything
// here is pure: SectionRenderChart.astro draws it at build time and its client
// script redraws it with the same functions when the available width changes.
import {
  hasReachedFinalSectionEnd,
  hasSectionRenderCounts,
  orderedSections,
  pluralizeNoun,
  sectionNoun,
  type GameSection,
} from "./game-sections";

export type RenderChartSection = { title: string; count: number | null };

// "end": everything available has been played. "section": the current section,
// with the recorded render position when there is one, and how far through the
// section it is when that can be worked out.
export type RenderChartMarker =
  | { kind: "end" }
  | { kind: "section"; index: number; recorded: number | null; fraction: number | null };

export type RenderChartModel = {
  noun: string;
  sections: RenderChartSection[];
  marker: RenderChartMarker | null;
};

export type RenderChartOptions = {
  currentSection?: number | null;
  currentRender?: number | null;
  playerStatus?: string | null;
  noun?: string | null;
};

// A tappable area in SVG coordinates, with the point its tooltip is anchored to.
export type RenderChartTarget = {
  key: string;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  anchorX: number;
  anchorY: number;
  title: string;
  lines: string[];
};

export type RenderChartLayout = {
  width: number;
  height: number;
  markup: string;
  label: string;
  targets: RenderChartTarget[];
};

const END_STATUSES = new Set(["completed", "waiting_for_update"]);

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

// Returns null when no section has a render estimate: such games have no chart.
export const buildRenderChartModel = (
  sections: GameSection[] | null | undefined,
  { currentSection = null, currentRender = null, playerStatus = null, noun = null }: RenderChartOptions = {},
): RenderChartModel | null => {
  if (!hasSectionRenderCounts(sections)) return null;
  const ordered = orderedSections(sections);

  let marker: RenderChartMarker | null = null;
  if (END_STATUSES.has(playerStatus ?? "") || hasReachedFinalSectionEnd(ordered, currentSection, currentRender)) {
    marker = { kind: "end" };
  } else {
    const index = ordered.findIndex((section) => section.number === currentSection);
    if (index >= 0) {
      const recorded = isCount(currentRender) ? currentRender : null;
      const count = ordered[index].render_count;
      const fraction = recorded !== null && isCount(count) && count > 0
        ? Math.min(recorded / count, 1)
        : null;
      marker = { kind: "section", index, recorded, fraction };
    }
  }

  return {
    noun: sectionNoun(noun),
    sections: ordered.map((section) => ({
      title: section.title,
      count: isCount(section.render_count) ? section.render_count : null,
    })),
    marker,
  };
};

const LEFT = 54;
const RIGHT = 24;
const INSET = 14;
const TOP = 30;
const BASE = TOP + 148;
const HEIGHT = BASE + 132;
const MIN_STEP = 44;
const NATURAL_STEP = 88;
const NATURAL_WIDTH = 620;

// The chart keeps its usual width where there is room and narrows to fit a
// smaller space. When the sections would end up closer than MIN_STEP apart, it
// keeps the usual spacing instead and scrolls.
export const chartWidth = (model: RenderChartModel, available = Number.POSITIVE_INFINITY): number => {
  const fixed = LEFT + INSET + RIGHT;
  const steps = model.sections.length;
  const spaced = fixed + NATURAL_STEP * steps;
  if (available < fixed + MIN_STEP * steps) return spaced;
  return Math.min(Math.max(NATURAL_WIDTH, spaced), Math.floor(available));
};

const formatCount = (value: number): string => value.toLocaleString("en-US");

const sectionLines = (model: RenderChartModel, index: number): string[] => {
  const { marker, noun, sections } = model;
  const { count } = sections[index];
  const lines = [count === null ? "No render estimate" : `~${formatCount(count)} estimated renders`];
  if (marker?.kind === "end") {
    lines.push(index === sections.length - 1 ? "Finished" : "Played");
  } else if (marker?.kind === "section") {
    if (index < marker.index) lines.push("Played");
    else if (index > marker.index) lines.push("Not reached yet");
    else lines.push(`Current ${noun.toLowerCase()}: ${marker.recorded === null
      ? "position not recorded"
      : `at render ${formatCount(marker.recorded)}${marker.fraction === null ? "" : ` (${Math.round(marker.fraction * 100)}%)`}`}`);
  }
  return lines;
};

const endLines = (model: RenderChartModel): string[] => {
  const { marker, noun, sections } = model;
  const complete = sections.every((section) => section.count !== null);
  const total = sections.reduce((sum, section) => sum + (section.count ?? 0), 0);
  const sectionWord = (sections.length === 1 ? noun : pluralizeNoun(noun)).toLowerCase();
  return [
    complete
      ? `~${formatCount(total)} renders in ${sections.length} ${sectionWord}`
      : "Total unknown: an estimate is missing",
    marker?.kind === "end" ? "Reached" : "Not reached yet",
    `Not a ${noun.toLowerCase()}`,
  ];
};

const positionText = (model: RenderChartModel): { title: string; lines: string[] } | null => {
  const { marker, noun, sections } = model;
  if (marker?.kind === "end") {
    return {
      title: "At the end",
      lines: [`Finished ${sections[sections.length - 1].title}`, "All available content played"],
    };
  }
  if (marker?.kind !== "section" || marker.recorded === null) return null;
  const { title, count } = sections[marker.index];
  const remaining = count === null
    ? `${noun} total unknown`
    : marker.recorded <= count
      ? `of ~${formatCount(count)} (${formatCount(count - marker.recorded)} left in this ${noun.toLowerCase()})`
      : `above the estimate of ~${formatCount(count)}`;
  const percent = marker.fraction === null ? "" : ` (${Math.round(marker.fraction * 100)}%)`;
  return { title: "Current position", lines: [`${title}, render ${formatCount(marker.recorded)}${percent}`, remaining] };
};

const escapeXml = (value: string): string => value
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");

const element = (tag: string, attributes: Record<string, string | number>, body = ""): string =>
  `<${tag} ${Object.entries(attributes).map(([name, value]) => `${name}="${escapeXml(String(value))}"`).join(" ")}>${body}</${tag}>`;

const line = (x1: number, y1: number, x2: number, y2: number, className: string): string =>
  element("line", { x1, y1, x2, y2, class: className });

const text = (x: number, y: number, body: string, className: string, extra: Record<string, string> = {}): string =>
  element("text", { x, y, class: className, ...extra }, escapeXml(body));

const slantedText = (x: number, y: number, body: string, className: string): string =>
  text(x, y, body, className, { transform: `rotate(-48 ${x} ${y})`, "text-anchor": "end" });

const diamond = (x: number, y: number, solid: boolean): string => element("polygon", {
  points: `${x},${y - 8} ${x + 8},${y} ${x},${y + 8} ${x - 8},${y}`,
  class: solid ? "chart-marker" : "chart-marker is-hollow",
});

export const layoutRenderChart = (model: RenderChartModel, width: number): RenderChartLayout => {
  const { sections, marker } = model;
  const steps = sections.length;
  const right = width - RIGHT;
  // X follows section order from the origin; Y shows the estimate for the
  // section ending at each point, so estimates can rise and fall.
  const pointValues: (number | null)[] = [0, ...sections.map((section) => section.count)];
  const tickStep = Math.ceil(Math.max(...pointValues.map((count) => count ?? 0), 1) / 4);

  // The first point is exactly at the (0, 0) axes intersection.
  const x = (index: number): number => LEFT + (right - LEFT) * index / steps;
  const y = (count: number): number => BASE - (BASE - TOP) * count / (tickStep * 4);
  const pointY = (index: number): number => pointValues[index] === null ? BASE - 18 : y(pointValues[index]!);
  const endX = x(steps);
  const endY = pointY(steps);
  const reached = marker?.kind === "end";
  const state = reached ? " is-reached" : "";

  let markup = "";
  for (let tick = 0; tick <= 4; tick++) {
    const tickY = y(tickStep * tick);
    markup += line(LEFT, tickY, right, tickY, "chart-grid")
      + text(LEFT - 10, tickY + 4, String(tickStep * tick), "chart-axis-label", { "text-anchor": "end" });
  }
  markup += line(LEFT, TOP, LEFT, BASE, "chart-axis") + line(LEFT, BASE, right, BASE, "chart-axis");
  const middle = (TOP + BASE) / 2;
  markup += text(16, middle, "Renders", "chart-axis-title", {
    transform: `rotate(-90 16 ${middle})`,
    "text-anchor": "middle",
  });

  markup += line(endX, TOP - 4, endX, BASE, `chart-end-post${state}`)
    + line(endX, TOP - 24, endX, TOP - 6, `chart-end-flag-pole${state}`)
    + element("path", { d: `M${endX} ${TOP - 24} h-16 l4 5 l-4 5 h16 z`, class: `chart-end-flag${state}` });

  for (let index = 0; index < steps; index++) {
    if (pointValues[index] !== null && pointValues[index + 1] !== null) {
      const reached = marker?.kind === "end"
        || (marker?.kind === "section" && marker.recorded !== null && index < marker.index);
      markup += line(x(index), pointY(index), x(index + 1), pointY(index + 1), `chart-line${reached ? " is-reached" : ""}`);
    }
  }

  let markerX = endX;
  let markerY = endY;
  let markerSolid = marker?.kind === "end";
  if (marker?.kind === "section") {
    const { index } = marker;
    const fraction = pointValues[index] === null || pointValues[index + 1] === null ? null : marker.fraction;
    markerSolid = fraction !== null;
    const startX = x(index);
    const startY = pointY(index);
    markerX = startX + (x(index + 1) - startX) * (fraction ?? 0);
    const nextY = pointY(index + 1);
    markerY = startY + (nextY - startY) * (fraction ?? 0);
    markup += fraction === null
      // Somewhere in this section: shade all of it, stopping short of the end ring.
      ? line(startX, startY, x(index + 1) - (index === steps - 1 ? 12 : 0), nextY, "chart-track-range")
      : line(startX, startY, markerX, markerY, "chart-track-progress");
  }

  pointValues.forEach((count, index) => {
    const pointX = x(index);
    const reached = marker?.kind === "end"
      || (marker?.kind === "section" && marker.recorded !== null && index <= marker.index);
    const pointYValue = pointY(index);
    const isMissingEstimateBoundary = index > 0 && sections[index - 1].count === null;
    markup += isMissingEstimateBoundary
      ? element("circle", { cx: pointX, cy: pointYValue, r: 9, class: "chart-point-missing" })
        + text(pointX, pointYValue + 4, "?", "chart-missing-text", { "text-anchor": "middle" })
      : count === null ? ""
        : element("circle", { cx: pointX, cy: pointYValue, r: 4, class: `chart-point${reached ? " is-reached" : ""}` });
  });
  sections.forEach((section, index) => {
    const labelX = (x(index) + x(index + 1)) / 2;
    markup += slantedText(labelX - 5, BASE + 16, section.title, "chart-section-label");
  });
  markup += slantedText(endX - 5, BASE + 16, "End of content", `chart-end-label${state}`);

  markup += element("circle", { cx: endX, cy: endY, r: 12, class: `chart-end-ring${state}` });
  if (!reached) markup += element("circle", { cx: endX, cy: endY, r: 4, class: "chart-end-dot" });
  if (marker) markup += diamond(markerX, markerY, markerSolid);

  const column = { y0: 0, y1: HEIGHT };
  const targets: RenderChartTarget[] = sections.map((section, index) => ({
    key: `section-${index}`,
    x0: index === 0 ? LEFT : x(index),
    x1: index === steps - 1 ? endX - 12 : x(index + 1),
    ...column,
    anchorX: x(index + 1),
    anchorY: pointY(index + 1),
    title: section.title,
    lines: sectionLines(model, index),
  }));
  targets.push({
    key: "start",
    x0: LEFT - 12,
    x1: LEFT + 12,
    y0: BASE - 12,
    y1: BASE + 12,
    anchorX: x(0),
    anchorY: pointY(0),
    title: "Start",
    lines: ["0 renders", "Start of available content"],
  });
  for (let index = 1; index < steps; index++) {
    targets.push({
      key: `point-${index}`,
      x0: x(index) - 18,
      x1: x(index) + 18,
      y0: pointY(index) - 18,
      y1: pointY(index) + 18,
      anchorX: x(index),
      anchorY: pointY(index),
      title: sections[index - 1].title,
      lines: sectionLines(model, index - 1),
    });
  }
  targets.push({
    key: "end",
    x0: endX - 12,
    x1: width,
    ...column,
    anchorX: endX,
    anchorY: endY,
    title: "End of available content",
    lines: endLines(model),
  });
  // Last, so that it wins over the columns underneath it.
  const position = positionText(model);
  if (position) {
    targets.push({
      key: "position",
      x0: markerX - 22,
      x1: markerX + 22,
      y0: markerY - 22,
      y1: markerY + 22,
      anchorX: markerX,
      anchorY: markerY,
      ...position,
    });
  }

  markup += element("g", { class: "chart-highlight", visibility: "hidden" },
    line(0, 0, 0, BASE, "chart-highlight-guide")
    + element("circle", { cx: 0, cy: 0, r: 15, class: "chart-highlight-ring" }));
  markup += targets.map((target, index) => element("rect", {
    x: target.x0,
    y: target.y0,
    width: Math.max(target.x1 - target.x0, 1),
    height: target.y1 - target.y0,
    class: "chart-hit",
    tabindex: 0,
    role: "button",
    "data-target": index,
    "aria-label": `${target.title}: ${target.lines.join(", ")}`,
  })).join("");

  const label = `Estimated renders by section: ${targets
    .filter((target) => target.key !== "position")
    .map((target) => `${target.title}, ${target.lines.join(", ")}`)
    .join("; ")}`;

  return { width, height: HEIGHT, markup, label, targets };
};

export const targetAt = (
  targets: RenderChartTarget[],
  x: number,
  y: number,
): RenderChartTarget | null => targets
  .slice()
  .reverse()
  .find((target) => x >= target.x0 && x <= target.x1 && y >= target.y0 && y <= target.y1) ?? null;

const TOOLTIP_GAP = 18;

// Centred above the point, kept inside the chart's width; below the point when
// there is no room above (top of the chart, or under the sticky site header).
export const tooltipPosition = (
  anchor: { x: number; y: number },
  tooltip: { width: number; height: number },
  bounds: { width: number; minTop: number },
): { left: number; top: number } => {
  const above = anchor.y - tooltip.height - TOOLTIP_GAP;
  return {
    left: Math.max(0, Math.min(anchor.x - tooltip.width / 2, bounds.width - tooltip.width)),
    top: above >= bounds.minTop ? above : Math.max(anchor.y + TOOLTIP_GAP, bounds.minTop),
  };
};
