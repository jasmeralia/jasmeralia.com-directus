import { describe, expect, it } from "vitest";

import {
  buildRenderChartModel,
  chartWidth,
  layoutRenderChart,
  targetAt,
  tooltipPosition,
  type RenderChartModel,
  type RenderChartOptions,
} from "./render-chart";
import type { GameSection } from "./game-sections";

const sections: GameSection[] = [
  { number: 1, title: "Opening", render_count: 100 },
  { number: 2, title: "Current episode", render_count: 80 },
  { number: 3, title: "Finale", render_count: 200 },
];

const model = (options: RenderChartOptions = {}, rows: GameSection[] = sections): RenderChartModel =>
  buildRenderChartModel(rows, options)!;

const inProgress = (currentSection: number, currentRender: number | null = null) =>
  ({ currentSection, currentRender, playerStatus: "in_progress" });

const layout = (chart: RenderChartModel, width = chartWidth(chart)) => layoutRenderChart(chart, width);

const target = (chart: RenderChartModel, key: string) =>
  layout(chart).targets.find((entry) => entry.key === key)!;

const count = (markup: string, className: string) =>
  markup.split(`class="${className}"`).length - 1;

describe("buildRenderChartModel", () => {
  it.each([
    ["no sections", []],
    ["no estimates", [{ number: 1, title: "One" }, { number: 2, title: "Two", render_count: null }]],
    ["only invalid estimates", [{ number: 1, title: "One", render_count: -1 }, { number: 2, title: "Two", render_count: 1.5 }]],
  ])("has no chart for %s", (_name, rows) => {
    expect(buildRenderChartModel(rows, inProgress(1, 25))).toBeNull();
  });

  it("has no chart when sections are missing altogether", () => {
    expect(buildRenderChartModel(null)).toBeNull();
    expect(buildRenderChartModel(undefined)).toBeNull();
  });

  it("charts a single section", () => {
    expect(model(inProgress(1), sections.slice(0, 1)).sections).toEqual([{ title: "Opening", count: 100 }]);
  });

  it("keeps sections without a valid estimate, in number order", () => {
    expect(model({}, [
      { number: 3, title: "Three", render_count: 1.5 },
      { number: 1, title: "One", render_count: 100 },
      { number: 2, title: "Two" },
      { number: 4, title: "Four", render_count: -1 },
    ]).sections).toEqual([
      { title: "One", count: 100 },
      { title: "Two", count: null },
      { title: "Three", count: null },
      { title: "Four", count: null },
    ]);
  });

  it("records how far through the current section the position is", () => {
    expect(model(inProgress(2, 25)).marker).toEqual({ kind: "section", index: 1, recorded: 25, fraction: 25 / 80 });
    expect(model(inProgress(2, 0)).marker).toEqual({ kind: "section", index: 1, recorded: 0, fraction: 0 });
  });

  it.each([null, 4.5, -1])("treats a current render of %s as not recorded", (currentRender) => {
    expect(model(inProgress(2, currentRender)).marker)
      .toEqual({ kind: "section", index: 1, recorded: null, fraction: null });
  });

  it("caps an overshooting position at the end of an earlier section", () => {
    expect(model(inProgress(2, 100)).marker).toEqual({ kind: "section", index: 1, recorded: 100, fraction: 1 });
  });

  it.each([undefined, 0])("cannot place a position in a section estimated at %s", (render_count) => {
    const chart = model(inProgress(2, 25), [sections[0], { number: 2, title: "Two", render_count }]);
    expect(chart.marker).toEqual({ kind: "section", index: 1, recorded: 25, fraction: null });
  });

  it.each(["completed", "waiting_for_update"])("puts a %s game on the end point", (playerStatus) => {
    expect(model({ playerStatus }).marker).toEqual({ kind: "end" });
    expect(model({ playerStatus, currentSection: 2, currentRender: 25 }).marker).toEqual({ kind: "end" });
  });

  it("puts finishing the final section on the end point", () => {
    expect(model(inProgress(3, 199)).marker).toEqual({ kind: "section", index: 2, recorded: 199, fraction: 199 / 200 });
    expect(model(inProgress(3, 200)).marker).toEqual({ kind: "end" });
    expect(model(inProgress(3, 500)).marker).toEqual({ kind: "end" });
    expect(model(inProgress(3), [...sections.slice(0, 2), { ...sections[2], completed: true }]).marker)
      .toEqual({ kind: "end" });
  });

  it("has no marker without a matching current section", () => {
    expect(model({ playerStatus: "not_started" }).marker).toBeNull();
    expect(model(inProgress(9)).marker).toBeNull();
  });

  it("defaults the section noun", () => {
    expect(model().noun).toBe("Chapter");
    expect(model({ noun: "Act" }).noun).toBe("Act");
  });
});

describe("chartWidth", () => {
  const many = model({}, Array.from({ length: 20 }, (_, index) => ({
    number: index + 1,
    title: `Chapter ${index + 1}`,
    render_count: 10,
  })));

  it("keeps the usual width when there is room", () => {
    expect(chartWidth(model())).toBe(620);
    expect(chartWidth(model(), 900)).toBe(620);
    expect(chartWidth(many)).toBe(1852);
  });

  it("narrows to fit a smaller space", () => {
    expect(chartWidth(model(), 340.6)).toBe(340);
    expect(chartWidth(model(), 224)).toBe(224);
    expect(chartWidth(many, 1000)).toBe(1000);
  });

  it("keeps the usual spacing and scrolls when the sections cannot fit", () => {
    expect(chartWidth(model(), 223)).toBe(356);
    expect(chartWidth(many, 340)).toBe(1852);
  });
});

describe("layoutRenderChart", () => {
  it("starts at zero and plots each section estimate at its end point", () => {
    const chart = model();
    const { targets, markup, label } = layout(chart);

    expect(targets.map((entry) => entry.key)).toEqual([
      "section-0", "section-1", "section-2", "start", "point-1", "point-2", "end",
    ]);
    expect(target(chart, "end").anchorX).toBe(target(chart, "section-2").anchorX);
    expect(markup).toContain('cx="54" cy="178"');
    expect(markup).toContain(`cx="${target(chart, "end").anchorX}" cy="30"`);
    expect(markup).not.toContain("chart-track");
    expect(markup).toContain(">End of content</text>");
    expect(label).toContain("End of available content, ~380 renders in 3 chapters, Not reached yet, Not a chapter");
  });

  it("gives the columns the whole height with no gaps between them", () => {
    const { targets, height, width } = layout(model());
    const columns = targets.filter((entry) => entry.key.startsWith("section-") || entry.key === "end");

    expect(columns.every((entry) => entry.y0 === 0 && entry.y1 === height)).toBe(true);
    columns.slice(1).forEach((entry, index) => expect(entry.x0).toBe(columns[index].x1));
    expect(columns.at(-1)!.x1).toBe(width);
  });

  it("draws an unrecorded position hollow, over the whole section", () => {
    const { markup } = layout(model(inProgress(3)));

    expect(count(markup, "chart-marker is-hollow")).toBe(1);
    expect(count(markup, "chart-marker")).toBe(0);
    expect(count(markup, "chart-track-range")).toBe(1);
    expect(count(markup, "chart-track-progress")).toBe(0);
  });

  it("keeps partial progress in the final section short of the endpoint", () => {
    const chart = model(inProgress(3, 100));
    const position = target(chart, "position");

    expect(count(layout(chart).markup, "chart-marker")).toBe(1);
    expect(position.anchorX).toBeCloseTo((target(chart, "section-2").x0 + target(chart, "end").anchorX) / 2);
    expect(position.lines).toEqual(["Finale, render 100 (50%)", "of ~200 (100 left in this chapter)"]);
    expect(target(chart, "end").lines).toContain("Not reached yet");
  });

  it("moves the diamond along the line toward the next section", () => {
    const chart = model(inProgress(1, 50));
    const position = target(chart, "position");

    expect(position.anchorX).toBeCloseTo((54 + target(chart, "section-0").anchorX) / 2);
    expect(position.anchorY).toBeCloseTo((178 + target(chart, "section-0").anchorY) / 2);
  });

  it("puts the diamond on the endpoint when the content is finished", () => {
    const chart = model({ playerStatus: "completed" });
    const { markup } = layout(chart);

    expect(target(chart, "position").anchorX).toBe(target(chart, "end").anchorX);
    expect(target(chart, "position").title).toBe("At the end");
    expect(target(chart, "end").lines).toContain("Reached");
    expect(target(chart, "section-0").lines.at(-1)).toBe("Played");
    expect(target(chart, "section-2").lines.at(-1)).toBe("Finished");
    expect(count(markup, "chart-line is-reached")).toBe(3);
    expect(count(markup, "chart-end-dot")).toBe(0);
    expect(count(markup, "chart-marker")).toBe(1);
  });

  it("says where each section stands relative to the current one", () => {
    const chart = model({ ...inProgress(2), noun: "Act" });

    expect(target(chart, "section-0").lines).toEqual(["~100 estimated renders", "Played"]);
    expect(target(chart, "section-1").lines).toEqual(["~80 estimated renders", "Current act: position not recorded"]);
    expect(target(chart, "section-2").lines).toEqual(["~200 estimated renders", "Not reached yet"]);
    expect(target(model(inProgress(2, 25)), "section-1").lines.at(-1)).toBe("Current chapter: at render 25 (31%)");
    expect(target(model(), "section-0").lines).toEqual(["~100 estimated renders"]);
  });

  it("marks a missing estimate without breaking the line or inventing a value", () => {
    const chart = model(inProgress(2, 25), [sections[0], { number: 2, title: "Gap" }, sections[2]]);
    const { markup } = layout(chart);

    expect(count(markup, "chart-point-missing")).toBe(1);
    expect(count(markup, "chart-line is-reached")).toBe(1);
    expect(count(markup, "chart-marker is-hollow")).toBe(1);
    expect(target(chart, "section-1").lines[0]).toBe("No render estimate");
    expect(target(chart, "position").lines).toEqual(["Gap, render 25", "Chapter total unknown"]);
    expect(target(chart, "end").lines[0]).toBe("Total unknown: an estimate is missing");
  });

  it("reports a position beyond an earlier section's estimate", () => {
    expect(target(model(inProgress(2, 100)), "position").lines[1]).toBe("above the estimate of ~80");
  });

  it("draws one section followed by the endpoint", () => {
    const chart = model(inProgress(1, 50), sections.slice(0, 1));

    expect(layout(chart).targets.map((entry) => entry.key)).toEqual(["section-0", "start", "end", "position"]);
    expect(target(chart, "end").lines[0]).toBe("~100 renders in 1 chapter");
  });

  it("escapes section titles", () => {
    const { markup } = layout(model({}, [{ number: 1, title: `<b> & "quoted"`, render_count: 1 }]));

    expect(markup).toContain("&lt;b&gt; &amp; &quot;quoted&quot;");
    expect(markup).not.toContain("<b>");
  });

  it("copes with estimates that are all zero", () => {
    const { markup } = layout(model(inProgress(1), [{ number: 1, title: "Empty", render_count: 0 }]));

    expect(markup).not.toContain("NaN");
  });
});

describe("targetAt", () => {
  const chart = layout(model(inProgress(3, 100)));
  const position = chart.targets.find((entry) => entry.key === "position")!;

  it("anchors section point targets at the plotted data points", () => {
    const plottedPoint = chart.targets.find((entry) => entry.key === "point-1")!;
    expect(targetAt(chart.targets, plottedPoint.anchorX, plottedPoint.anchorY)?.key).toBe("point-1");
  });

  it("prefers the position over the column under it", () => {
    expect(targetAt(chart.targets, position.anchorX, position.anchorY)?.key).toBe("position");
    expect(targetAt(chart.targets, position.anchorX, 0)?.key).not.toBe("position");
  });

  it("finds nothing outside the chart", () => {
    expect(targetAt(chart.targets, -5, 10)).toBeNull();
    expect(targetAt(chart.targets, 10, chart.height + 1)).toBeNull();
  });
});

describe("tooltipPosition", () => {
  const tooltip = { width: 100, height: 40 };
  const bounds = { width: 300, minTop: 0 };

  it("centres above the point", () => {
    expect(tooltipPosition({ x: 150, y: 100 }, tooltip, bounds)).toEqual({ left: 100, top: 42 });
  });

  it("stays inside the chart's width", () => {
    expect(tooltipPosition({ x: 10, y: 100 }, tooltip, bounds).left).toBe(0);
    expect(tooltipPosition({ x: 295, y: 100 }, tooltip, bounds).left).toBe(200);
  });

  it("drops below the point when there is no room above", () => {
    expect(tooltipPosition({ x: 150, y: 30 }, tooltip, bounds).top).toBe(48);
    expect(tooltipPosition({ x: 150, y: 100 }, tooltip, { ...bounds, minTop: 60 }).top).toBe(118);
  });

  it("stays below the header when the point is under it", () => {
    expect(tooltipPosition({ x: 150, y: 30 }, tooltip, { ...bounds, minTop: 80 }).top).toBe(80);
  });
});
