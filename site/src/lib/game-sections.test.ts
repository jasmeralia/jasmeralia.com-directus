import { describe, expect, it } from "vitest";

import {
  buildSectionTree,
  directGameSections,
  directGameSectionsByPosition,
  groupSectionsByCategory,
  hasReachedFinalSectionEnd,
  isSectionCategoryComplete,
  isSectionComplete,
  matchesSectionRowFilter,
  orderedSections,
  pluralizeNoun,
  questProgressPercent,
  sectionNoun,
  sectionCategoryCompletionPercent,
  sectionRenderProgressPercent,
  sectionProgressPercent,
  sectionProgressSummary,
  type GameSection,
} from "./game-sections";

describe("game section helpers", () => {
  it.each([
    [null, "Chapter"],
    [undefined, "Chapter"],
    ["", "Chapter"],
    ["Act", "Act"],
  ])("normalizes section noun %s", (value, expected) => {
    expect(sectionNoun(value)).toBe(expected);
  });

  it.each([
    ["Story", "Stories"],
    ["Day", "Days"],
    ["Chapter", "Chapters"],
    ["Match", "Matches"],
    ["Box", "Boxes"],
    ["Batch", "Batches"],
    ["Quest", "Quests"],
  ])("pluralizes %s", (noun, expected) => {
    expect(pluralizeNoun(noun)).toBe(expected);
  });

  it("orders sections numerically without mutating the source", () => {
    const sections: GameSection[] = [
      { number: 10, title: "Ten" },
      { number: 2, title: "Two" },
      { number: 1, title: "One" },
    ];

    expect(orderedSections(sections).map(({ number }) => number)).toEqual([1, 2, 10]);
    expect(sections.map(({ number }) => number)).toEqual([10, 2, 1]);
    expect(orderedSections(null)).toEqual([]);
  });

  it("orders by sort (falling back to number) instead of number, and excludes bundle members", () => {
    const sections: GameSection[] = [
      { number: 2, sort: 5, title: "Rae 2", category: "Rae" },
      { number: 1, sort: 1, title: "Main 1", category: "Main" },
      { number: 1, sort: 4, title: "Rae 1", category: "Rae" },
      { number: 3, sort: null, title: "No sort, falls back to number" },
      { number: 1, sort: 2, title: "Bundled", bundle_member_id: 9, category: "Main" },
    ];

    expect(directGameSectionsByPosition(sections).map(({ title }) => title)).toEqual([
      "Main 1",
      "No sort, falls back to number",
      "Rae 1",
      "Rae 2",
    ]);
    expect(directGameSectionsByPosition(undefined)).toEqual([]);
  });

  it("returns only direct sections and excludes all bundle member references", () => {
    const sections: GameSection[] = [
      { number: 3, title: "Direct 3", bundle_member_id: null },
      { number: 1, title: "Bundled", bundle_member_id: 5 },
      { number: 2, title: "Direct 2" },
      { number: 4, title: "Bundled object", bundle_member_id: { id: 6 } },
    ];

    expect(directGameSections(sections).map(({ title }) => title)).toEqual([
      "Direct 2",
      "Direct 3",
    ]);
    expect(sections).toHaveLength(4);
    expect(directGameSections(undefined)).toEqual([]);
  });

  it("derives linear completion from current position and row completion", () => {
    const entry = {
      current_section: 2,
      player_status: "in_progress",
      section_style: "linear",
    };

    expect(isSectionComplete({ number: 1, title: "Passed" }, entry)).toBe(true);
    expect(isSectionComplete({ number: 2, title: "Current" }, entry)).toBe(false);
    expect(isSectionComplete({ number: 2, title: "Current", completed: true }, entry)).toBe(true);
    expect(isSectionComplete({ number: 3, title: "Future" }, entry)).toBe(false);
    expect(isSectionComplete(
      { number: 1, title: "Untracked" },
      { current_section: null, player_status: "on_hold", section_style: "linear" },
    )).toBe(false);
  });

  it("marks every linear section complete when the game is completed", () => {
    expect(isSectionComplete(
      { number: 4, title: "Ending" },
      { player_status: "completed", section_style: "linear" },
    )).toBe(true);
  });

  it("requires every nonlinear row to be completed before its category is complete", () => {
    const entry = { player_status: "completed", section_style: "nonlinear" };
    const complete = [
      { number: 1, title: "One", completed: true },
      { number: 2, title: "Two", completed: true },
    ];
    const partial = [...complete, { number: 3, title: "Three", completed: false }];

    expect(isSectionCategoryComplete(complete, entry)).toBe(true);
    expect(isSectionCategoryComplete(partial, entry)).toBe(false);
    expect(isSectionCategoryComplete([], entry)).toBe(false);
  });

  it("calculates category completion from factual nonlinear row flags", () => {
    expect(sectionCategoryCompletionPercent([
      { number: 1, title: "Done", completed: true },
      { number: 2, title: "Open", completed: false },
      { number: 3, title: "Unrecorded" },
    ])).toBe(33);
    expect(sectionCategoryCompletionPercent([{ number: 1, title: "Open" }])).toBe(0);
    expect(sectionCategoryCompletionPercent([])).toBe(0);
  });

  it("weights category progress by renders and includes the active linear section", () => {
    const sections: GameSection[] = [
      { number: 1, title: "Done", completed: true, render_count: 100 },
      { number: 2, title: "Active", render_count: 300 },
      { number: 3, title: "Future", render_count: 100 },
    ];
    expect(sectionCategoryCompletionPercent(sections, {
      section_style: "linear", current_section: 2, current_render: 150,
    })).toBe(50);
  });

  it("uses section counts when estimates are incomplete or total zero", () => {
    expect(sectionCategoryCompletionPercent([
      { number: 1, title: "Done", completed: true, render_count: 100 },
      { number: 2, title: "Open", render_count: null },
    ], { section_style: "nonlinear" })).toBe(50);
    expect(sectionCategoryCompletionPercent([
      { number: 1, title: "Done", completed: true, render_count: 0 },
      { number: 2, title: "Open", render_count: 0 },
    ], { section_style: "nonlinear" })).toBe(50);
  });

  it("calculates current section render percentages and rejects unavailable estimates", () => {
    const section = { number: 2, title: "Active", render_count: 100 };
    expect(sectionRenderProgressPercent(section, 2, 25)).toBe(25);
    expect(sectionRenderProgressPercent(section, 2, 150)).toBe(100);
    expect(sectionRenderProgressPercent(section, 1, 25)).toBeNull();
    expect(sectionRenderProgressPercent({ ...section, render_count: 0 }, 2, 25)).toBeNull();
    expect(sectionRenderProgressPercent(section, 2, null)).toBeNull();
  });

  it("excludes completed quests from the active filter", () => {
    const activeCompleted = { completed: true, is_active: true };
    const inactiveOpen = { completed: false, is_active: false };
    const activeOpen = { completed: false, is_active: true };
    expect(matchesSectionRowFilter(activeCompleted, "all")).toBe(true);
    expect(matchesSectionRowFilter(activeCompleted, "complete")).toBe(true);
    expect(matchesSectionRowFilter(activeCompleted, "active")).toBe(false);
    expect(matchesSectionRowFilter(activeCompleted, "incomplete")).toBe(false);
    expect(matchesSectionRowFilter(inactiveOpen, "incomplete")).toBe(true);
    expect(matchesSectionRowFilter(inactiveOpen, "active")).toBe(false);
    expect(matchesSectionRowFilter(activeOpen, "active")).toBe(true);
  });
});

describe("sectionProgressPercent", () => {
  it("uses half credit for in-progress and on-hold games", () => {
    expect(sectionProgressPercent(2, 10, "in_progress")).toBe(15);
    expect(sectionProgressPercent(2, 10, "on_hold")).toBe(15);
  });

  it("treats waiting for update as complete and uses the upper boundary for unknown statuses", () => {
    expect(sectionProgressPercent(2, 10, "waiting_for_update")).toBe(100);
    expect(sectionProgressPercent(2, 10, null)).toBe(20);
  });

  it("always returns 100 for completed games", () => {
    expect(sectionProgressPercent(2, 10, "completed")).toBe(100);
    expect(sectionProgressPercent(0, 0, "completed")).toBe(100);
  });

  it("clamps invalid section positions to zero", () => {
    expect(sectionProgressPercent(-1, 10, "in_progress")).toBe(0);
    expect(sectionProgressPercent(0, 10, "in_progress")).toBe(0);
    expect(sectionProgressPercent(5, 2, "in_progress")).toBe(100);
  });

  it("never reads as 100 while progress is unfinished", () => {
    const sections: GameSection[] = [
      { number: 1, title: "One", render_count: 5000 },
      { number: 2, title: "Two", render_count: 1000 },
    ];

    // Rounds to 100 without the cap.
    expect(sectionProgressPercent(2, 2, "in_progress", false, sections, 999)).toBe(99);
    // The section-count upper bound reaches 100 on the final section.
    expect(sectionProgressPercent(2, 2, "did_not_finish", false, sections)).toBe(99);
    expect(sectionProgressPercent(2, 2, "did_not_finish")).toBe(99);
    expect(sectionProgressPercent(2, 2, "not_started")).toBe(99);
    expect(sectionProgressPercent(2, 2, "plan_to_play")).toBe(99);
  });

  it("reads as 100 once the final section is finished", () => {
    const sections: GameSection[] = [
      { number: 1, title: "One", render_count: 100 },
      { number: 2, title: "Two", render_count: 100 },
    ];

    expect(sectionProgressPercent(2, 2, "in_progress", false, sections, 100)).toBe(100);
    expect(sectionProgressPercent(2, 2, "in_progress", true, sections)).toBe(100);
    expect(sectionProgressPercent(2, 2, "did_not_finish", true)).toBe(100);
  });

  it("detects the end of the final section only", () => {
    const sections: GameSection[] = [
      { number: 2, title: "Two", render_count: 100 },
      { number: 1, title: "One", render_count: 100 },
    ];

    expect(hasReachedFinalSectionEnd(sections, 2, 100)).toBe(true);
    expect(hasReachedFinalSectionEnd(sections, 2, 99)).toBe(false);
    expect(hasReachedFinalSectionEnd(sections, 2, null)).toBe(false);
    expect(hasReachedFinalSectionEnd(sections, 1, 100)).toBe(false);
    expect(hasReachedFinalSectionEnd([{ number: 1, title: "One" }], 1, 100)).toBe(false);
    expect(hasReachedFinalSectionEnd([{ number: 1, title: "One", render_count: 0 }], 1, 0)).toBe(false);
    expect(hasReachedFinalSectionEnd([{ number: 1, title: "One", completed: true }], 1, null)).toBe(true);
    expect(hasReachedFinalSectionEnd(null, 1, 100)).toBe(false);
  });

  it("gives full credit for the current section when it is itself marked completed", () => {
    expect(sectionProgressPercent(2, 10, "in_progress", true)).toBe(20);
    expect(sectionProgressPercent(2, 10, "on_hold", true)).toBe(20);
    expect(sectionProgressPercent(2, 10, "in_progress", false)).toBe(15);
    expect(sectionProgressPercent(2, 10, "waiting_for_update", true)).toBe(100);
  });

  it("weights linear progress by render counts when every section has a count", () => {
    const sections: GameSection[] = [
      { number: 1, title: "One", render_count: 100 },
      { number: 2, title: "Two", render_count: 100 },
      { number: 3, title: "Three", render_count: 300 },
    ];

    expect(sectionProgressPercent(2, 3, "in_progress", false, sections)).toBe(30);
    expect(sectionProgressPercent(2, 3, "waiting_for_update", false, sections)).toBe(100);
    expect(sectionProgressPercent(2, 3, "in_progress", true, sections)).toBe(40);
  });

  it("falls back to section progress when render counts sum to zero", () => {
    const sections: GameSection[] = [
      { number: 1, title: "One", render_count: 0 },
      { number: 2, title: "Two", render_count: 0 },
    ];

    expect(sectionProgressPercent(2, 2, "in_progress", false, sections)).toBe(75);
  });

  it("falls back to section progress when the current section row is missing", () => {
    const sections: GameSection[] = [
      { number: 1, title: "One", render_count: 100 },
      { number: 3, title: "Three", render_count: 300 },
    ];

    expect(sectionProgressPercent(2, 2, "in_progress", false, sections)).toBe(75);
    expect(sectionProgressPercent(2, 2, "in_progress", false, sections, 25)).toBe(75);
  });

  it("uses valid current-render progress, including zero, and clamps it to the section", () => {
    const sections: GameSection[] = [
      { number: 1, title: "One", render_count: 100 },
      { number: 2, title: "Two", render_count: 100 },
      { number: 3, title: "Three", render_count: 300 },
    ];

    expect(sectionProgressPercent(2, 3, "in_progress", false, sections, 0)).toBe(20);
    expect(sectionProgressPercent(2, 3, "in_progress", false, sections, 25)).toBe(25);
    expect(sectionProgressPercent(2, 3, "in_progress", false, sections, 500)).toBe(40);
  });

  it("uses a known active-section render count when other section counts are missing", () => {
    expect(sectionProgressPercent(2, 3, "in_progress", false, [
      { number: 1, title: "One" },
      { number: 2, title: "Two", render_count: 100 },
      { number: 3, title: "Three" },
    ], 25)).toBe(42);
  });

  it("keeps estimated progress for invalid current renders and ignores the override for completed or waiting games", () => {
    const sections: GameSection[] = [
      { number: 1, title: "One", render_count: 100 },
      { number: 2, title: "Two", render_count: 100 },
      { number: 3, title: "Three", render_count: 300 },
    ];

    expect(sectionProgressPercent(2, 3, "in_progress", false, sections, -1)).toBe(30);
    expect(sectionProgressPercent(2, 3, "in_progress", false, sections, 10.5)).toBe(30);
    expect(sectionProgressPercent(2, 3, "waiting_for_update", false, sections, 0)).toBe(100);
    expect(sectionProgressPercent(2, 3, "completed", false, sections, 0)).toBe(100);
    expect(sectionProgressPercent(2, 3, "in_progress", false, [
      ...sections.slice(0, 1),
      { number: 2, title: "Two", render_count: 0 },
      ...sections.slice(2),
    ], 10)).toBe(25);
  });

  it("uses section-count progress if any render count is missing", () => {
    const sections: GameSection[] = [
      { number: 1, title: "One", render_count: 100 },
      { number: 2, title: "Two" },
      { number: 3, title: "Three", render_count: 300 },
    ];

    expect(sectionProgressPercent(2, 3, "in_progress", false, sections)).toBe(50);
  });

  it("uses an active section render override with section-count fallback when another count is missing", () => {
    const sections: GameSection[] = [
      { number: 1, title: "One", render_count: 100 },
      { number: 2, title: "Two", render_count: 100 },
      { number: 3, title: "Three" },
    ];

    expect(sectionProgressPercent(2, 3, "in_progress", false, sections, 25)).toBe(42);
  });

  it("gives completed current sections full credit before applying a render override", () => {
    const sections: GameSection[] = [
      { number: 1, title: "One", render_count: 100 },
      { number: 2, title: "Two", render_count: 100, completed: true },
      { number: 3, title: "Three", render_count: 300 },
    ];

    expect(sectionProgressPercent(2, 3, "in_progress", true, sections, 0)).toBe(40);
  });

  it("treats waiting for update as complete through the current content, including without a current section", () => {
    const sections: GameSection[] = [
      { number: 1, title: "One" },
      { number: 2, title: "Two" },
      { number: 3, title: "Three" },
    ];

    expect(sectionProgressPercent(1, 3, "waiting_for_update", false, sections, 0)).toBe(100);
    expect(sectionProgressSummary({
      player_status: "waiting_for_update",
      section_noun: "Episode",
      current_section: null,
      sections,
    })).toEqual({
      label: "Available content: 100%",
      title: "All currently available content played; section tracker has no current section across 3 Episodes",
      percent: 100,
    });
  });
});

describe("sectionProgressSummary", () => {
  it("returns completed progress even without section rows", () => {
    expect(sectionProgressSummary({
      player_status: "completed",
      current_section: null,
      sections: [],
    })).toEqual({
      label: "Completed (100%)",
      title: "Completed",
      percent: 100,
    });
  });

  it("labels in-progress games with half-credit percentages", () => {
    expect(sectionProgressSummary({
      player_status: "in_progress",
      section_noun: "Mission",
      current_section: 2,
      sections: [
        { number: 1, title: "One" },
        { number: 2, title: "Two" },
      ],
    })).toEqual({
      label: "Two: 2/2 Missions (75%)",
      title: "Two: 2 of 2 Missions",
      percent: 75,
    });
  });

  it("uses render counts for linear progress when all sections have counts", () => {
    expect(sectionProgressSummary({
      player_status: "in_progress",
      section_noun: "Episode",
      current_section: 2,
      sections: [
        { number: 1, title: "One", render_count: 100 },
        { number: 2, title: "Two", render_count: 100 },
        { number: 3, title: "Three", render_count: 300 },
      ],
    })).toEqual({
      label: "Two: 2/3 Episodes (30%)",
      title: "Two: 2 of 3 Episodes",
      percent: 30,
    });
  });

  it("uses current-render progress for linear games and ignores it for nonlinear games", () => {
    const sections = [
      { number: 1, title: "One", render_count: 100 },
      { number: 2, title: "Two", render_count: 100 },
      { number: 3, title: "Three", render_count: 300 },
    ];
    expect(sectionProgressSummary({
      player_status: "in_progress",
      current_section: 2,
      current_render: 25,
      sections,
    })?.percent).toBe(25);
    expect(sectionProgressSummary({
      section_style: "nonlinear",
      player_status: "in_progress",
      current_section: 2,
      current_render: 25,
      sections: sections.map((section, index) => ({ ...section, completed: index === 0 })),
    })?.percent).toBe(33);
  });

  it("gives full credit when the current linear section is itself marked completed", () => {
    expect(sectionProgressSummary({
      player_status: "in_progress",
      section_noun: "Mission",
      current_section: 2,
      sections: [
        { number: 1, title: "One", completed: true },
        { number: 2, title: "Two", completed: true },
        { number: 3, title: "Three" },
        { number: 4, title: "Four" },
      ],
    })).toEqual({
      label: "Two: 2/4 Missions (50%)",
      title: "Two: 2 of 4 Missions",
      percent: 50,
    });
  });

  it("shows zero progress when linear section data has no current section", () => {
    expect(sectionProgressSummary({
      player_status: "in_progress",
      section_noun: "Episode",
      current_section: null,
      sections: [{ number: 1, title: "One" }],
    })).toEqual({
      label: "0/1 Episodes (0%)",
      title: "0 of 1 Episodes completed",
      percent: 0,
    });
  });

  it("returns null when section data is missing for non-completed games", () => {
    expect(sectionProgressSummary({
      player_status: "in_progress",
      current_section: null,
      sections: [],
    })).toBeNull();
  });

  it("labels waiting games as fully available without inventing section totals", () => {
    expect(sectionProgressSummary({
      player_status: "waiting_for_update",
      current_section: 2,
      sections: [],
    })).toEqual({
      label: "Available content: 100%",
      title: "All currently available content played; latest tracked section is Chapter 2",
      percent: 100,
    });
    expect(sectionProgressSummary({
      player_status: "waiting_for_update",
      section_style: "nonlinear",
      section_noun: "Quest",
      sections: [],
    })).toEqual({
      label: "Available content: 100%",
      title: "All currently available content played; no quests are tracked",
      percent: 100,
    });
  });

  it("counts completed quests for nonlinear games instead of using current_section", () => {
    expect(sectionProgressSummary({
      player_status: "in_progress",
      section_style: "nonlinear",
      section_noun: "Quest",
      current_section: null,
      sections: [
        { number: 1, title: "One", category: "Main", completed: true },
        { number: 2, title: "Two", category: "Main", completed: false },
        { number: 1, title: "Three", category: "Side", completed: true },
      ],
    })).toEqual({
      label: "2/3 Quests (67%)",
      title: "2 of 3 Quests completed",
      percent: 67,
    });
  });

  it("shows zero progress when nonlinear section data has no completed sections", () => {
    expect(sectionProgressSummary({
      player_status: "in_progress",
      section_style: "nonlinear",
      section_noun: "Quest",
      sections: [
        { number: 1, title: "One", completed: false },
        { number: 2, title: "Two", completed: false },
      ],
    })).toEqual({
      label: "0/2 Quests (0%)",
      title: "0 of 2 Quests completed",
      percent: 0,
    });
  });

  it("shows completed-quest progress for nonlinear games that are on hold", () => {
    expect(sectionProgressSummary({
      player_status: "on_hold",
      section_style: "nonlinear",
      section_noun: "Mission",
      current_section: null,
      sections: [
        { number: 1, title: "One", completed: true },
        { number: 2, title: "Two", completed: false },
        { number: 3, title: "Three", completed: false },
        { number: 4, title: "Four", completed: false },
      ],
    })).toEqual({
      label: "1/4 Missions (25%)",
      title: "1 of 4 Missions completed",
      percent: 25,
    });
  });

  it("keeps completed nonlinear progress at 100% while retaining row-level counts", () => {
    expect(sectionProgressSummary({
      player_status: "completed",
      section_style: "nonlinear",
      section_noun: "Quest",
      sections: [
        { number: 1, title: "One", completed: false },
      ],
    })).toEqual({
      label: "0/1 Quests complete; 100% optional remaining",
      title: "Game marked completed; 0 of 1 Quests are marked complete in section data; 100% of tracked content remains optional",
      percent: 100,
    });
  });

  it("shows factual completion and the remaining optional percentage for completed nonlinear games", () => {
    const sections = Array.from({ length: 396 }, (_, index) => ({
      number: index + 1,
      title: `Quest ${index + 1}`,
      completed: index < 70,
    }));
    expect(sectionProgressSummary({ player_status: "completed", section_style: "nonlinear", section_noun: "Quest", sections })).toEqual({
      label: "70/396 Quests complete; 82% optional remaining",
      title: "Game marked completed; 70 of 396 Quests are marked complete in section data; 82% of tracked content remains optional",
      percent: 100,
    });
  });

  it("returns null for a nonlinear game with no section rows", () => {
    expect(sectionProgressSummary({
      player_status: "in_progress",
      section_style: "nonlinear",
      sections: [],
    })).toBeNull();
  });

  it("uses the configured section noun in waiting no-row progress context", () => {
    expect(sectionProgressSummary({
      player_status: "waiting_for_update",
      section_style: "nonlinear",
      section_noun: "Mission",
      sections: [],
    })).toEqual({
      label: "Available content: 100%",
      title: "All currently available content played; no missions are tracked",
      percent: 100,
    });
  });

  it("uses a generic completed label for nonlinear games without section data", () => {
    expect(sectionProgressSummary({
      player_status: "completed",
      section_style: "nonlinear",
      sections: [],
    })).toEqual({
      label: "Completed (100%)",
      title: "Completed",
      percent: 100,
    });
  });

  it("ignores is_active for nonlinear progress even with multiple active quests", () => {
    expect(sectionProgressSummary({
      player_status: "in_progress",
      section_style: "nonlinear",
      section_noun: "Quest",
      current_section: null,
      sections: [
        { number: 1, title: "One", category: "Main", completed: true, is_active: false },
        { number: 2, title: "Two", category: "Main", completed: false, is_active: true },
        { number: 1, title: "Three", category: "Side", completed: false, is_active: true },
      ],
    })).toEqual({
      label: "1/3 Quests (33%)",
      title: "1 of 3 Quests completed",
      percent: 33,
    });
  });

  it("ignores is_active for linear progress, which stays driven by current_section", () => {
    expect(sectionProgressSummary({
      player_status: "in_progress",
      section_noun: "Mission",
      current_section: 2,
      sections: [
        { number: 1, title: "One", completed: true, is_active: true },
        { number: 2, title: "Two", is_active: true },
      ],
    })).toEqual({
      label: "Two: 2/2 Missions (75%)",
      title: "Two: 2 of 2 Missions",
      percent: 75,
    });
  });

  it("shows full available progress without claiming incomplete nonlinear rows are complete", () => {
    expect(sectionProgressSummary({
      section_style: "nonlinear",
      player_status: "waiting_for_update",
      section_noun: "Quest",
      sections: [
        { number: 1, title: "One", completed: false },
        { number: 2, title: "Two", completed: true },
      ],
    })).toEqual({
      label: "Available content: 100%",
      title: "All currently available content played; 1 of 2 Quests are marked complete in section data",
      percent: 100,
    });
  });

  it("shows waiting linear progress without implying the current section is complete", () => {
    expect(sectionProgressSummary({
      player_status: "waiting_for_update",
      current_section: 1,
      section_noun: "Chapter",
      sections: [
        { number: 1, title: "Opening", completed: false },
        { number: 2, title: "Finale", completed: false },
      ],
    })).toEqual({
      label: "Available content: 100%",
      title: "All currently available content played; latest tracked section is Opening (1 of 2 Chapters)",
      percent: 100,
    });
  });
});

describe("questProgressPercent", () => {
  it("computes a direct ratio with no half-credit branch", () => {
    expect(questProgressPercent(2, 4, "in_progress")).toBe(50);
    expect(questProgressPercent(0, 4, "in_progress")).toBe(0);
  });

  it("always returns 100 for completed games", () => {
    expect(questProgressPercent(0, 4, "completed")).toBe(100);
  });

  it("returns 0 for a zero total", () => {
    expect(questProgressPercent(0, 0, "in_progress")).toBe(0);
  });
});

describe("groupSectionsByCategory", () => {
  it("groups consecutive same-category sections and preserves order", () => {
    const sections: GameSection[] = [
      { number: 1, title: "Main 1", category: "Main Story" },
      { number: 2, title: "Main 2", category: "Main Story" },
      { number: 1, title: "Rae 1", category: "Rae" },
      { number: 1, title: "Flat", category: null },
    ];

    expect(groupSectionsByCategory(sections)).toEqual([
      { category: "Main Story", sections: [sections[0], sections[1]] },
      { category: "Rae", sections: [sections[2]] },
      { category: null, sections: [sections[3]] },
    ]);
  });

  it("returns an empty array for an empty input", () => {
    expect(groupSectionsByCategory([])).toEqual([]);
  });
});

describe("buildSectionTree", () => {
  const row = (number: number, group_id: number | null, title = `Row ${number}`): GameSection => ({
    number,
    title,
    group_id,
  });
  const group = (
    id: number,
    parent_id: number | null,
    title: string,
    sort: number | null = id,
  ) => ({ id, parent_id, bundle_member_id: null, sort, title, kind: null });

  const titlesOf = (items: ReturnType<typeof buildSectionTree>): string[] =>
    items.map((item) => (item.kind === "row" ? item.section.title : `[${item.title}]`));

  it("returns flat rows in number order when there are no groups", () => {
    const tree = buildSectionTree([], [row(2, null), row(1, null)]);
    expect(titlesOf(tree)).toEqual(["Row 1", "Row 2"]);
  });

  it("nests rows under groups at any depth without a fixed level count", () => {
    const groups = [
      group(1, null, "Act I"),
      group(2, 1, "Chapter 1"),
      group(3, 2, "Deep Level"),
      group(4, 2, "Chapter 2"),
    ];
    const sections = [
      row(1, 3, "Fight A"),
      row(2, 4, "Fight B"),
      row(3, 1, "Intro"),
    ];
    const tree = buildSectionTree(groups, sections);
    expect(tree).toHaveLength(1);
    const act = tree[0];
    expect(act.kind).toBe("group");
    if (act.kind !== "group") return;
    expect(act.rows.map((r) => r.title)).toEqual(["Fight A", "Fight B", "Intro"]);
    expect(titlesOf(act.children)).toEqual(["[Chapter 1]", "Intro"]);
    const chapter1 = act.children[0];
    expect(chapter1.kind).toBe("group");
    if (chapter1.kind !== "group") return;
    expect(titlesOf(chapter1.children)).toEqual(["[Deep Level]", "[Chapter 2]"]);
  });

  it("orders siblings by their first descendant row, not by group sort", () => {
    const groups = [group(1, null, "Later act", 1), group(2, null, "Earlier act", 99)];
    const sections = [row(1, 2, "Early"), row(5, 1, "Late")];
    expect(titlesOf(buildSectionTree(groups, sections))).toEqual(["[Earlier act]", "[Later act]"]);
  });

  it("uses the supplied key for ordering (sort for nonlinear)", () => {
    const sections: GameSection[] = [
      { ...row(1, null, "Quest A"), sort: 9 },
      { ...row(1, null, "Quest B"), sort: 2 },
    ];
    const tree = buildSectionTree([], sections, (s) => s.sort ?? s.number);
    expect(titlesOf(tree)).toEqual(["Quest B", "Quest A"]);
  });

  it("drops groups with no rows", () => {
    const tree = buildSectionTree([group(1, null, "Empty")], [row(1, null)]);
    expect(titlesOf(tree)).toEqual(["Row 1"]);
  });

  it("keeps rows whose group is unknown visible as top-level rows", () => {
    const tree = buildSectionTree([group(1, null, "Act")], [row(1, 999, "Orphan")]);
    expect(titlesOf(tree)).toEqual(["Orphan"]);
  });

  it("treats a group whose parent is unknown as a root", () => {
    const tree = buildSectionTree([group(2, 404, "Lost chapter")], [row(1, 2, "Fight")]);
    expect(titlesOf(tree)).toEqual(["[Lost chapter]"]);
  });

  it("terminates on a parent cycle and keeps every row", () => {
    const groups = [group(1, 2, "A"), group(2, 1, "B")];
    const sections = [row(1, 1, "In A"), row(2, 2, "In B")];
    const tree = buildSectionTree(groups, sections);
    const flat = tree.flatMap((item) => (item.kind === "row" ? [item.section] : item.rows));
    expect(flat.map((r) => r.title).sort()).toEqual(["In A", "In B"]);
  });

  it("accepts many-to-one relation objects for group_id and parent_id", () => {
    const groups = [
      { id: 1, parent_id: null, bundle_member_id: null, sort: 1, title: "Act", kind: null },
      { id: 2, parent_id: { id: 1 }, bundle_member_id: null, sort: 1, title: "Chapter", kind: null },
    ];
    const sections = [{ number: 1, title: "Fight", group_id: { id: 2 } } as GameSection];
    const tree = buildSectionTree(groups as never, sections);
    expect(titlesOf(tree)).toEqual(["[Act]"]);
  });
});
