import { describe, expect, it } from "vitest";

import { buildRenderChartPoints } from "./render-chart";

const sections = [
  { number: 1, title: "Opening", render_count: 100 },
  { number: 2, title: "Current episode", render_count: 80 },
  { number: 3, title: "Finale", render_count: 200 },
];

describe("buildRenderChartPoints", () => {
  it("places the current marker at the recorded render while retaining the estimated section total", () => {
    const points = buildRenderChartPoints(sections, 2, 25, "in_progress");

    expect(points[1]).toEqual({
      title: "Current episode",
      number: 2,
      count: 80,
      isCurrent: true,
      currentPosition: 25,
      markerCount: 25,
    });
  });

  it("shows a recorded zero at the start of the section", () => {
    expect(buildRenderChartPoints(sections, 2, 0, "in_progress")[1].markerCount).toBe(0);
  });

  it("falls back to the section estimate when the current render is absent or invalid", () => {
    const missing = buildRenderChartPoints(sections, 2, null, "in_progress")[1];
    const fractional = buildRenderChartPoints(sections, 2, 4.5, "in_progress")[1];
    const negative = buildRenderChartPoints(sections, 2, -1, "in_progress")[1];

    expect(missing.currentPosition).toBeNull();
    expect(missing.markerCount).toBe(80);
    expect(fractional.markerCount).toBe(80);
    expect(negative.markerCount).toBe(80);
  });

  it("keeps a recorded position above the estimate and preserves that scale value", () => {
    expect(buildRenderChartPoints(sections, 2, 100, "in_progress")[1].markerCount).toBe(100);
  });

  it("ignores recorded positions for completed and waiting-for-update games", () => {
    const completed = buildRenderChartPoints(sections, 2, 25, "completed")[1];
    const waiting = buildRenderChartPoints(sections, 2, 25, "waiting_for_update")[1];

    expect(completed.isCurrent).toBe(false);
    expect(completed.currentPosition).toBeNull();
    expect(completed.markerCount).toBe(80);
    expect(waiting.isCurrent).toBe(true);
    expect(waiting.currentPosition).toBeNull();
    expect(waiting.markerCount).toBe(80);
  });

  it("shows a recorded position even when the current section has no estimate", () => {
    expect(buildRenderChartPoints([
      { number: 1, title: "Opening", render_count: 100 },
      { number: 2, title: "Current episode" },
    ], 2, 25, "in_progress")).toEqual([
      {
        title: "Opening",
        number: 1,
        count: 100,
        isCurrent: false,
        currentPosition: null,
        markerCount: 100,
      },
      {
        title: "Current episode",
        number: 2,
        count: null,
        isCurrent: true,
        currentPosition: 25,
        markerCount: 25,
      },
    ]);

    const zeroEstimate = buildRenderChartPoints([
      { number: 1, title: "Opening", render_count: 100 },
      { number: 2, title: "Current episode", render_count: 0 },
    ], 2, 25, "in_progress");
    expect(zeroEstimate[1].currentPosition).toBe(25);
    expect(zeroEstimate[1].markerCount).toBe(25);

    const unrecorded = buildRenderChartPoints([
      { number: 1, title: "Opening", render_count: 100 },
      { number: 2, title: "Current episode" },
    ], 2, null, "in_progress");
    expect(unrecorded).toHaveLength(1);
  });

  it("omits negative render-count estimates", () => {
    expect(buildRenderChartPoints([
      { number: 1, title: "Invalid estimate", render_count: -1 },
      { number: 2, title: "Fractional estimate", render_count: 1.5 },
      ...sections,
    ], 3, null, "in_progress").map((point) => point.title)).toEqual([
      "Opening",
      "Current episode",
      "Finale",
    ]);
  });
});
