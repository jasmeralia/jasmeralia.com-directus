import { describe, expect, it } from "vitest";

import bundleMembersFixture from "../test/fixtures/bundle-members.json";
import {
  bundleProgressSummary,
  effectiveSectionStyle,
  gameHasRenderCounts,
  isLinearSectionDataPresentWithoutCurrentSection,
  isLinearCurrentlyCompleteBeforeLastSection,
  hasBundleMembers,
  shouldShowParentWaitingProgress,
  isSectionDataPresentNoProgress,
  orderedBundleMembers,
  sectionDataIndicator,
  sectionDataState,
  type GameBundleMember,
} from "./game-bundles";

const bundleMembers = bundleMembersFixture as GameBundleMember[];

const member = (
  id: number,
  overrides: Partial<GameBundleMember> = {},
): GameBundleMember => ({
  id,
  slug: `member-${id}`,
  title: `Member ${id}`,
  ...overrides,
});

describe("gameHasRenderCounts", () => {
  it("detects valid render counts on direct game sections", () => {
    expect(gameHasRenderCounts({ sections: [{ number: 1, title: "One", render_count: 0 }] })).toBe(true);
  });

  it("returns false when direct sections have no valid render counts", () => {
    expect(gameHasRenderCounts(null)).toBe(false);
    expect(gameHasRenderCounts({ sections: [
      { number: 1, title: "No count" },
      { number: 2, title: "Null count", render_count: null },
      { number: 3, title: "Negative count", render_count: -1 },
      { number: 4, title: "Fractional count", render_count: 1.5 },
    ] })).toBe(false);
  });

  it("detects render counts on omnibus member sections", () => {
    expect(gameHasRenderCounts({ bundle_members: [
      member(1, { sections: null }),
      member(2, { sections: [{ number: 1, title: "Episode 1", render_count: 42 }] }),
    ] })).toBe(true);
  });

  it("checks omnibus members instead of parent sections", () => {
    expect(gameHasRenderCounts({
      sections: [{ number: 1, title: "Parent section", render_count: 42 }],
      bundle_members: [member(1, { sections: [] })],
    })).toBe(false);
  });
});

describe("bundle member helpers", () => {
  it("orders members by sort then title without mutating the source", () => {
    const unsorted = [
      member(1, { title: "Zebra" }),
      member(2, { title: "beta", sort: 1 }),
      member(3, { title: "Alpha", sort: 1 }),
    ];

    expect(orderedBundleMembers(unsorted).map(({ title }) => title)).toEqual([
      "Alpha",
      "beta",
      "Zebra",
    ]);
    expect(unsorted.map(({ id }) => id)).toEqual([1, 2, 3]);
    expect(orderedBundleMembers(null)).toEqual([]);
  });

  it("uses title order when member sort positions are equal", () => {
    const equalSort = [
      member(1, { title: "zulu", sort: 4 }),
      member(2, { title: "Alpha", sort: 4 }),
    ];

    expect(orderedBundleMembers(equalSort).map(({ title }) => title)).toEqual([
      "Alpha",
      "zulu",
    ]);
  });

  it("detects whether a game has bundle members", () => {
    expect(hasBundleMembers({ bundle_members: bundleMembers })).toBe(true);
    expect(hasBundleMembers({ bundle_members: [] })).toBe(false);
    expect(hasBundleMembers(undefined)).toBe(false);
  });

  it("shows parent waiting progress only when the game has no bundle members", () => {
    expect(shouldShowParentWaitingProgress("waiting_for_update", [])).toBe(true);
    expect(shouldShowParentWaitingProgress("waiting_for_update", bundleMembers)).toBe(false);
    expect(shouldShowParentWaitingProgress("in_progress", [])).toBe(false);
  });
});

describe("sectionDataState", () => {
  it("handles ordinary games with present or missing direct sections", () => {
    expect(sectionDataState({ sections: [{ number: 1, title: "Chapter 1" }] })).toBe(
      "present",
    );
    expect(sectionDataState({ sections: [] })).toBe("missing");
    expect(sectionDataState(null)).toBe("missing");
  });

  it("handles every bundle section-data combination", () => {
    expect(sectionDataState({ bundle_members: [
      member(1, { section_data_status: "unknown" }),
      member(2, { section_data_status: null }),
    ] })).toBe("missing");
    expect(sectionDataState({ bundle_members: [
      member(1, { section_data_status: "tracked" }),
      member(2, { section_data_status: "unknown" }),
    ] })).toBe("partial");
    expect(sectionDataState({ bundle_members: [
      member(1, { section_data_status: "not_applicable" }),
      member(2, { section_data_status: "not_applicable" }),
    ] })).toBe("not_applicable");
    expect(sectionDataState({ bundle_members: [
      member(1, { section_data_status: "tracked" }),
      member(2, { section_data_status: "not_applicable" }),
    ] })).toBe("present");
  });
});

describe("effectiveSectionStyle", () => {
  it("hides the default linear style until section data backs it up", () => {
    expect(effectiveSectionStyle({ section_style: "linear", sections: [] })).toBeNull();
    expect(effectiveSectionStyle({ section_style: null, sections: [{ number: 1, title: "Chapter 1" }] })).toBeNull();
    expect(effectiveSectionStyle(null)).toBeNull();
  });

  it("shows an explicitly nonlinear game even when its section data is missing", () => {
    expect(effectiveSectionStyle({ section_style: "nonlinear", sections: [] })).toBe("nonlinear");
  });

  it("surfaces the declared style once section data is present", () => {
    expect(effectiveSectionStyle({
      section_style: "linear",
      sections: [{ number: 1, title: "Chapter 1" }],
    })).toBe("linear");
    expect(effectiveSectionStyle({
      section_style: "nonlinear",
      bundle_members: [member(1, { section_data_status: "tracked" })],
    })).toBe("nonlinear");
  });
});

describe("isLinearSectionDataPresentWithoutCurrentSection", () => {
  it("matches linear games with direct section rows and no current section", () => {
    expect(isLinearSectionDataPresentWithoutCurrentSection({
      section_style: "linear",
      sections: [{ number: 1, title: "Chapter 1" }],
      current_section: null,
    })).toBe(true);
  });

  it("excludes progress, missing data, nonlinear games, and bundle parents", () => {
    expect(isLinearSectionDataPresentWithoutCurrentSection({
      section_style: "linear", sections: [{ number: 1, title: "Chapter 1" }], current_section: 1,
    })).toBe(false);
    expect(isLinearSectionDataPresentWithoutCurrentSection({ section_style: "linear", sections: [] })).toBe(false);
    expect(isLinearSectionDataPresentWithoutCurrentSection({
      section_style: "nonlinear", sections: [{ number: 1, title: "Quest 1" }],
    })).toBe(false);
    expect(isLinearSectionDataPresentWithoutCurrentSection({
      section_style: "linear",
      bundle_members: [{ id: 1, slug: "member", title: "Member", section_data_status: "tracked" }],
    })).toBe(false);
  });
});

describe("isLinearCurrentlyCompleteBeforeLastSection", () => {
  it("matches linear entries whose recorded position precedes the highest direct section number", () => {
    expect(isLinearCurrentlyCompleteBeforeLastSection({
      section_style: "linear",
      current_section: 2,
      sections: [
        { number: 1, title: "Chapter 1" },
        { number: 2, title: "Chapter 2 Part 1" },
        { number: 3, title: "Chapter 2 Part 2" },
      ],
    })).toBe(true);
  });

  it("excludes last-row positions, missing progress, nonlinear games, and bundle parents", () => {
    expect(isLinearCurrentlyCompleteBeforeLastSection({
      section_style: "linear", current_section: 3, sections: [{ number: 3, title: "Last" }],
    })).toBe(false);
    expect(isLinearCurrentlyCompleteBeforeLastSection({
      section_style: "linear", current_section: null, sections: [{ number: 3, title: "Last" }],
    })).toBe(false);
    expect(isLinearCurrentlyCompleteBeforeLastSection({
      section_style: "nonlinear", current_section: 1, sections: [{ number: 3, title: "Quest" }],
    })).toBe(false);
    expect(isLinearCurrentlyCompleteBeforeLastSection({
      section_style: "linear", current_section: 1,
      bundle_members: [member(1)], sections: [{ number: 3, title: "Member section" }],
    })).toBe(false);
  });
});

describe("bundleProgressSummary", () => {
  it("returns null when no members exist", () => {
    expect(bundleProgressSummary({ bundle_members: [] })).toBeNull();
    expect(bundleProgressSummary(undefined)).toBeNull();
  });

  it("describes one active member using its custom section noun", () => {
    expect(bundleProgressSummary({ bundle_members: bundleMembers })).toEqual({
      label: "First Story: Mission 2/2",
      title: "First Story: Mission 2 of 2",
      percent: 75,
    });
  });

  it("clamps single-member progress percentages", () => {
    const sections = [
      { number: 1, title: "One" },
      { number: 2, title: "Two" },
    ];
    expect(bundleProgressSummary({ bundle_members: [member(1, {
      player_status: "in_progress",
      current_section: 5,
      sections,
    })] })?.percent).toBe(100);
    expect(bundleProgressSummary({ bundle_members: [member(1, {
      player_status: "in_progress",
      current_section: -1,
      sections,
    })] })?.percent).toBe(0);
  });

  it("treats on-hold members as active for section progress", () => {
    expect(bundleProgressSummary({ bundle_members: [member(1, {
      player_status: "on_hold",
      section_noun: "Act",
      current_section: 2,
      sections: [
        { number: 1, title: "Act 1" },
        { number: 2, title: "Act 2" },
        { number: 3, title: "Act 3" },
        { number: 4, title: "Act 4" },
      ],
    })] })).toEqual({
      label: "Member 1: Act 2/4",
      title: "Member 1: Act 2 of 4",
      percent: 38,
    });
  });

  it("weights an active bundle member's progress by complete render counts", () => {
    expect(bundleProgressSummary({ bundle_members: [member(1, {
      player_status: "in_progress",
      section_noun: "Episode",
      current_section: 2,
      sections: [
        { number: 1, title: "Episode 1", render_count: 100 },
        { number: 2, title: "Episode 2", render_count: 100 },
        { number: 3, title: "Episode 3", render_count: 300 },
      ],
    })] })?.percent).toBe(30);
  });

  it("gives full credit when a member's current section is itself marked completed", () => {
    expect(bundleProgressSummary({ bundle_members: [member(1, {
      player_status: "on_hold",
      section_noun: "Act",
      current_section: 2,
      sections: [
        { number: 1, title: "Act 1", completed: true },
        { number: 2, title: "Act 2", completed: true },
        { number: 3, title: "Act 3" },
        { number: 4, title: "Act 4" },
      ],
    })] })).toEqual({
      label: "Member 1: Act 2/4",
      title: "Member 1: Act 2 of 4",
      percent: 50,
    });
  });

  it("handles one active member without trackable progress", () => {
    expect(bundleProgressSummary({ bundle_members: [member(1, {
      title: "Active",
      player_status: "in_progress",
    })] })).toEqual({
      label: "Active: In Progress",
      title: "Active: In Progress",
      percent: null,
    });
  });

  it("summarizes multiple active members", () => {
    expect(bundleProgressSummary({ bundle_members: [
      member(1, { player_status: "in_progress" }),
      member(2, { player_status: "in_progress" }),
    ] })).toEqual({
      label: "2 included games in progress",
      title: "2 included games in progress",
      percent: null,
    });
  });

  it("summarizes completed members when none are active", () => {
    expect(bundleProgressSummary({ bundle_members: [
      member(1, { player_status: "completed" }),
      member(2, { player_status: "completed" }),
      member(3, { player_status: "not_started" }),
    ] })).toEqual({
      label: "2 of 3 included games completed",
      title: "2 of 3 included games completed",
      percent: 67,
    });
  });

  it("does not round an unfinished member away into 100 percent", () => {
    const finished = Array.from({ length: 99 }, (_, index) => member(index + 2, { player_status: "waiting_for_update" }));

    expect(bundleProgressSummary({ bundle_members: [
      member(1, {
        player_status: "in_progress",
        current_section: 1,
        current_render: 50,
        sections: [{ number: 1, title: "One", render_count: 100 }],
      }),
      ...finished,
    ] })?.percent).toBe(99);
  });

  it("uses consistent up-to-date totals for waiting and mixed bundles", () => {
    expect(bundleProgressSummary({ bundle_members: [
      member(1, { player_status: "waiting_for_update" }),
      member(2, { player_status: "waiting_for_update" }),
    ] })).toEqual({
      label: "2 of 2 included games up to date (100%)",
      title: "2 of 2 included games up to date (100%)",
      percent: 100,
    });
    expect(bundleProgressSummary({ bundle_members: [
      member(1, {
        player_status: "in_progress",
        current_section: 1,
        section_noun: "Episode",
        current_render: 50,
        sections: [
          { number: 1, title: "Episode 1", render_count: 100 },
          { number: 2, title: "Episode 2", render_count: 100 },
        ],
      }),
      member(2, { player_status: "waiting_for_update" }),
      member(3, { player_status: "completed" }),
    ] })).toEqual({
      label: "2 of 3 included games up to date; 1 in progress (Member 1: Episode 1: 1/2 Episodes (25%))",
      title: "2 of 3 included games up to date; 1 in progress (Member 1: Episode 1: 1/2 Episodes (25%))",
      percent: 75,
    });
    expect(bundleProgressSummary({ bundle_members: [
      member(1, { player_status: "completed" }),
      member(2, { player_status: "completed" }),
    ] })).toEqual({
      label: "2 of 2 included games completed",
      title: "2 of 2 included games completed",
      percent: 100,
    });
    expect(bundleProgressSummary({ bundle_members: [
      member(1, { player_status: "completed" }),
      member(2, { player_status: "in_progress" }),
    ] })).toEqual({
      label: "Member 2: In Progress",
      title: "Member 2: In Progress",
      percent: null,
    });
  });

  it("uses up-to-date totals for mixed multi-member bundles", () => {
    expect(bundleProgressSummary({ bundle_members: [
      member(1, { player_status: "waiting_for_update" }),
      member(2, { player_status: "not_started" }),
    ] })).toEqual({
      label: "1 of 2 included games up to date",
      title: "1 of 2 included games up to date",
      percent: 50,
    });
    expect(bundleProgressSummary({ bundle_members: [
      member(1, { player_status: "waiting_for_update" }),
      member(2, { player_status: "waiting_for_update" }),
      member(3, { player_status: "not_started" }),
    ] })).toEqual({
      label: "2 of 3 included games up to date",
      title: "2 of 3 included games up to date",
      percent: 67,
    });
  });

  it("shows a waiting member's available-content progress without calling rows complete", () => {
    expect(bundleProgressSummary({ bundle_members: [member(1, {
      title: "Waiting Story",
      player_status: "waiting_for_update",
      section_noun: "Quest",
      current_section: 2,
      sections: [
        { number: 1, title: "One", completed: false },
        { number: 2, title: "Two", completed: true },
      ],
    })] })).toEqual({
      label: "Waiting Story: Available content: 100%",
      title: "Waiting Story: All currently available content played; latest tracked section is Two (2 of 2 Quests)",
      percent: 100,
    });
  });

  it("summarizes a waiting member with no section rows without a zero denominator", () => {
    expect(bundleProgressSummary({ bundle_members: [member(1, {
      title: "Untracked Waiting Story",
      player_status: "waiting_for_update",
    })] })).toEqual({
      label: "Untracked Waiting Story: Available content: 100%",
      title: "Untracked Waiting Story: All currently available content played; no chapters are tracked",
      percent: 100,
    });
  });

  it("includes tracked active-member progress when another member is waiting", () => {
    const summary = bundleProgressSummary({ bundle_members: [
      member(1, {
        title: "Active Story",
        player_status: "in_progress",
        section_noun: "Episode",
        current_section: 1,
        current_render: 0,
        sections: [
          { number: 1, title: "Episode 1", render_count: 100 },
          { number: 2, title: "Episode 2", render_count: 100 },
        ],
      }),
      member(2, { player_status: "waiting_for_update" }),
    ] });
    expect(summary?.label).toContain("Active Story: Episode 1: 1/2 Episodes (0%)");
    expect(summary?.percent).toBe(50);
  });
});

describe("sectionDataIndicator", () => {
  it("flags a game that has sections, even with no current_section", () => {
    expect(
      sectionDataIndicator({
        sections: [
          { number: 1, title: "Prologue" },
          { number: 2, title: "Act I" },
        ],
        section_noun: "Act",
      }),
    ).toEqual({ partial: false, title: "2 Acts tracked" });
    expect(
      sectionDataIndicator({ sections: [{ number: 1, title: "Chapter 1" }] }),
    ).toEqual({ partial: false, title: "1 Chapter tracked" });
  });

  it("shows nothing when there is no section data", () => {
    expect(sectionDataIndicator({ sections: [] })).toBeNull();
    expect(sectionDataIndicator(null)).toBeNull();
    expect(
      sectionDataIndicator({
        bundle_members: [member(1, { section_data_status: "not_applicable" })],
      }),
    ).toBeNull();
    expect(
      sectionDataIndicator({
        bundle_members: [member(1, { section_data_status: "unknown" })],
      }),
    ).toBeNull();
  });

  it("describes omnibus games and marks partial coverage", () => {
    expect(
      sectionDataIndicator({
        bundle_members: [
          member(1, { section_data_status: "tracked" }),
          member(2, { section_data_status: "not_applicable" }),
        ],
      }),
    ).toEqual({ partial: false, title: "Section data tracked for included games" });
    expect(
      sectionDataIndicator({
        bundle_members: [
          member(1, { section_data_status: "tracked" }),
          member(2, { section_data_status: "unknown" }),
        ],
      }),
    ).toEqual({ partial: true, title: "Section data tracked for some included games" });
  });
});

describe("isSectionDataPresentNoProgress", () => {
  const sections = [
    { number: 1, title: "One" },
    { number: 2, title: "Two", completed: false },
  ];

  it("linear games need a current_section", () => {
    expect(isSectionDataPresentNoProgress({ section_style: "linear", sections })).toBe(true);
    expect(isSectionDataPresentNoProgress({ section_style: "linear", sections, current_section: null })).toBe(true);
    expect(isSectionDataPresentNoProgress({ sections })).toBe(true);
    expect(isSectionDataPresentNoProgress({ section_style: "linear", sections, current_section: 1 })).toBe(false);
  });

  it("nonlinear games need at least one completed section", () => {
    expect(isSectionDataPresentNoProgress({ section_style: "nonlinear", sections })).toBe(true);
    expect(
      isSectionDataPresentNoProgress({
        section_style: "nonlinear",
        sections: [...sections, { number: 3, title: "Three", completed: true }],
      }),
    ).toBe(false);
    // a stray current_section does not count as progress for a quest pool
    expect(
      isSectionDataPresentNoProgress({ section_style: "nonlinear", sections, current_section: 2 }),
    ).toBe(true);
  });

  it("is false without section data", () => {
    expect(isSectionDataPresentNoProgress({ sections: [] })).toBe(false);
    expect(isSectionDataPresentNoProgress(null)).toBe(false);
    expect(
      isSectionDataPresentNoProgress({ bundle_members: [member(1, { section_data_status: "unknown" })] }),
    ).toBe(false);
  });

  it("omnibus games look at their tracked included games", () => {
    expect(
      isSectionDataPresentNoProgress({
        bundle_members: [
          member(1, { section_data_status: "tracked" }),
          member(2, { section_data_status: "tracked", current_section: null }),
          member(3, { section_data_status: "not_applicable", current_section: 4 }),
        ],
      }),
    ).toBe(true);
    expect(
      isSectionDataPresentNoProgress({
        bundle_members: [
          member(1, { section_data_status: "tracked", current_section: 2 }),
          member(2, { section_data_status: "tracked" }),
        ],
      }),
    ).toBe(false);
  });
});
