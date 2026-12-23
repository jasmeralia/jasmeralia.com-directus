import { describe, expect, it } from "vitest";
import {
  createSearchDisclosure,
  matchesSearch,
  searchFilterGroups,
  searchTerms,
  sortByResultCount,
} from "./filter-index";

describe("searchTerms", () => {
  it("lowercases and splits on whitespace and punctuation", () => {
    expect(searchTerms("  Harem + Completed: itch.io ")).toEqual(["harem", "completed", "itch", "io"]);
  });

  it("ignores apostrophes and diacritics", () => {
    expect(searchTerms("Ren'py Pok\u00e9mon")).toEqual(["renpy", "pokemon"]);
  });

  it("returns no terms for blank or punctuation-only input", () => {
    expect(searchTerms("   ")).toEqual([]);
    expect(searchTerms(" + : ")).toEqual([]);
  });
});

describe("matchesSearch", () => {
  it("requires every term, in any order", () => {
    expect(matchesSearch("Ren'py + Released", searchTerms("released renpy"))).toBe(true);
    expect(matchesSearch("Ren'py + Released", searchTerms("renpy abandoned"))).toBe(false);
  });

  it("matches partial words as the user types", () => {
    expect(matchesSearch("AVN + Genre: Harem", searchTerms("har"))).toBe(true);
  });

  it("keeps non-Latin labels searchable", () => {
    expect(matchesSearch("\u30b2\u30fc\u30e0 + Released", searchTerms("\u30b2\u30fc"))).toBe(true);
  });

  it("matches everything when there are no terms", () => {
    expect(matchesSearch("Anything", [])).toBe(true);
  });
});

describe("searchFilterGroups", () => {
  const groups = [
    [["SFW", "NSFW"], ["NSFW + Completed"]],
    [["Ren'py + Released"]],
    [],
  ];

  it("reports per-entry, per-section, per-group and total matches", () => {
    const view = searchFilterGroups(groups, "nsfw");
    expect(view.active).toBe(true);
    expect(view.total).toBe(4);
    expect(view.matched).toBe(2);
    expect(view.groups[0]).toEqual({
      total: 3,
      matched: 2,
      sections: [
        { matched: 1, entries: [false, true] },
        { matched: 1, entries: [true] },
      ],
    });
    expect(view.groups[1].matched).toBe(0);
    expect(view.groups[2]).toEqual({ total: 0, matched: 0, sections: [] });
  });

  it("is inactive and matches everything for a blank query", () => {
    const view = searchFilterGroups(groups, "  ");
    expect(view.active).toBe(false);
    expect(view.matched).toBe(4);
  });
});

describe("sortByResultCount", () => {
  const items = [
    { name: "a", count: 2 },
    { name: "b", count: 9 },
    { name: "c", count: 2 },
    { name: "d", count: 1 },
  ];
  const names = (mode: "default" | "desc" | "asc") =>
    sortByResultCount(items, mode, (item) => item.count).map((item) => item.name);

  it("keeps the given order by default", () => {
    expect(names("default")).toEqual(["a", "b", "c", "d"]);
  });

  it("sorts largest or smallest first, keeping the default order for ties", () => {
    expect(names("desc")).toEqual(["b", "a", "c", "d"]);
    expect(names("asc")).toEqual(["d", "a", "c", "b"]);
  });

  it("does not mutate the input", () => {
    names("desc");
    expect(items.map((item) => item.name)).toEqual(["a", "b", "c", "d"]);
  });
});

describe("createSearchDisclosure", () => {
  const makeGroups = () => [
    { open: false, hidden: false },
    { open: true, hidden: false },
    { open: false, hidden: false },
  ];

  it("opens matching groups and hides empty ones while searching", () => {
    const groups = makeGroups();
    createSearchDisclosure(groups).apply(true, [2, 0, 1]);
    expect(groups).toEqual([
      { open: true, hidden: false },
      { open: true, hidden: true },
      { open: true, hidden: false },
    ]);
  });

  it("restores the pre-search state after several keystrokes", () => {
    const groups = makeGroups();
    const disclosure = createSearchDisclosure(groups);
    disclosure.apply(true, [2, 0, 1]);
    disclosure.apply(true, [1, 0, 0]);
    disclosure.apply(false, [0, 0, 0]);
    expect(groups).toEqual(makeGroups());
  });

  it("reopens a manually collapsed group that still matches the next query", () => {
    const groups = makeGroups();
    const disclosure = createSearchDisclosure(groups);
    disclosure.apply(true, [1, 0, 0]);
    groups[0].open = false;
    disclosure.apply(true, [1, 0, 0]);
    expect(groups[0].open).toBe(true);
  });

  it("leaves manual state alone when clearing without an active search", () => {
    const groups = makeGroups();
    createSearchDisclosure(groups).apply(false, [0, 0, 0]);
    expect(groups).toEqual(makeGroups());
  });

  it("applies expand and collapse all to every group when not searching", () => {
    const groups = makeGroups();
    createSearchDisclosure(groups).setAll(true);
    expect(groups.map((group) => group.open)).toEqual([true, true, true]);
  });

  it("keeps a bulk action on visible groups after the search is cleared", () => {
    const groups = makeGroups();
    const disclosure = createSearchDisclosure(groups);
    disclosure.apply(true, [2, 0, 1]);
    disclosure.setAll(false);
    expect(groups[0].open).toBe(false);
    disclosure.apply(false, [0, 0, 0]);
    // The hidden group keeps its earlier state.
    expect(groups.map((group) => group.open)).toEqual([false, true, false]);
  });
});
