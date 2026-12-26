import { describe, expect, it } from "vitest";

import {
  cardMatches,
  defaultCardState,
  filterCsvBySlug,
  filterOptions,
  isDescending,
  parseCardState,
  serializeCardState,
  sortCards,
  type CardData,
} from "./card-filters";

const card = (over: Partial<CardData>): CardData => ({
  slug: "a", t: "Alpha", g: [], p: null, s: null, e: [], d: [], r: [], m: [],
  y: null, a: null, u: null, pr: null, ...over,
});

const labels = {
  genre: { avn: "AVN", horror: "Horror", "visual-novel": "Visual Novel" },
  play: { completed: "Completed", waiting_for_update: "Waiting for Update" },
  status: { released: "Released" },
};

describe("cardMatches", () => {
  const game = card({ t: "Dark House", g: ["avn", "horror"], p: "completed", s: "released", r: ["S", "B"], m: ["rating:nsfw", "cover:present"] });

  it("matches the title case-insensitively and ignores surrounding spaces", () => {
    expect(cardMatches(game, { ...defaultCardState("title"), q: "  dark " })).toBe(true);
    expect(cardMatches(game, { ...defaultCardState("title"), q: "light" })).toBe(false);
  });

  it("combines dropdowns with AND and matches any value of a multi-valued field", () => {
    const state = defaultCardState("title");
    expect(cardMatches(game, { ...state, filters: { genre: "horror", tier: "B" } })).toBe(true);
    expect(cardMatches(game, { ...state, filters: { genre: "horror", tier: "A" } })).toBe(false);
    expect(cardMatches(game, { ...state, filters: { misc: "rating:nsfw", play: "completed" } })).toBe(true);
    expect(cardMatches(game, { ...state, filters: { misc: "rating:sfw" } })).toBe(false);
  });

  it("matches negative dropdown values when the selected value is absent", () => {
    const state = defaultCardState("title");
    expect(cardMatches(game, { ...state, filters: { genre: "not:avn" } })).toBe(false);
    expect(cardMatches(game, { ...state, filters: { genre: "not:mystery" } })).toBe(true);
    expect(cardMatches(game, { ...state, filters: { status: "not:released" } })).toBe(false);
    expect(cardMatches(card({ s: "abandoned" }), { ...state, filters: { status: "not:released" } })).toBe(true);
  });

  it("treats a card with no tier rating as unrated", () => {
    const state = { ...defaultCardState("title"), filters: { tier: "unrated" } };
    expect(cardMatches(card({}), state)).toBe(true);
    expect(cardMatches(game, state)).toBe(false);
  });

  it("matches the grouped play status filters", () => {
    const state = defaultCardState("title");
    const currentlyComplete = { ...state, filters: { play: "group:currently_complete" } };
    const trackedProgress = { ...state, filters: { play: "group:tracked_progress" } };

    expect(cardMatches(card({ p: "completed" }), currentlyComplete)).toBe(true);
    expect(cardMatches(card({ p: "waiting_for_update" }), currentlyComplete)).toBe(true);
    expect(cardMatches(card({ p: "in_progress" }), currentlyComplete)).toBe(false);
    expect(cardMatches(card({ p: "in_progress" }), trackedProgress)).toBe(true);
    expect(cardMatches(card({ p: "on_hold" }), trackedProgress)).toBe(true);
    expect(cardMatches(card({ p: "completed" }), trackedProgress)).toBe(false);
  });
});

describe("sortCards", () => {
  const cards = [
    card({ slug: "b", t: "beta", y: 2020, a: "2026-05-02", u: "2026-06-01", pr: 50 }),
    card({ slug: "a", t: "Alpha", y: null, a: "2026-05-02", u: "2026-07-01", p: "completed" }),
    card({ slug: "c", t: "Gamma", y: 2024, a: "2026-08-01", u: "2026-05-01" }),
  ];
  const order = (sort: Parameters<typeof sortCards>[1], reverse = false) =>
    sortCards(cards, sort, reverse).map((entry) => entry.slug);

  it("sorts titles case-insensitively with a reverse toggle", () => {
    expect(order("title")).toEqual(["a", "b", "c"]);
    expect(order("title", true)).toEqual(["c", "b", "a"]);
  });

  it("sorts release year newest first and keeps unknown years last", () => {
    expect(order("year")).toEqual(["c", "b", "a"]);
    expect(order("year", true)).toEqual(["b", "c", "a"]);
    expect(sortCards([card({ slug: "z", t: "Z" }), card({ slug: "y", t: "Y" })], "year", false)
      .map((entry) => entry.slug)).toEqual(["y", "z"]);
  });

  it("sorts dates newest first and breaks ties by title", () => {
    expect(order("added")).toEqual(["c", "a", "b"]);
    expect(order("updated")).toEqual(["a", "b", "c"]);
  });

  it("counts finished games without progress as 100 and others as 0", () => {
    expect(order("progress")).toEqual(["a", "b", "c"]);
    expect(order("progress", true)).toEqual(["c", "b", "a"]);
    const waiting = card({ slug: "w", p: "waiting_for_update" });
    expect(sortCards([cards[0], waiting], "progress", false)[0].slug).toBe("w");
  });

  it("does not mutate the input and reports the direction", () => {
    order("title", true);
    expect(cards[0].slug).toBe("b");
    expect(isDescending("title", false)).toBe(false);
    expect(isDescending("year", false)).toBe(true);
    expect(isDescending("year", true)).toBe(false);
  });
});

describe("filterOptions", () => {
  const cards = [
    card({ g: ["horror", "avn"], p: "waiting_for_update", s: "released", e: ["Unity"], d: ["steam", "unknown"] }),
    card({ g: ["mystery"], p: "completed", e: ["Daz 3D"] }),
  ];
  const options = filterOptions(cards, labels);
  const values = (key: string) => options.find((entry) => entry.key === key)!.options.map((option) => option.value);

  it("offers only the values present on the page, sorted by label", () => {
    expect(options.map((entry) => entry.key)).toEqual(
      ["genre", "play", "status", "engine", "platform", "tier", "misc"],
    );
    expect(values("genre")).toEqual([
      "avn", "horror", "mystery", "not:avn", "not:horror", "not:mystery",
    ]);
    expect(values("engine")).toEqual(["Daz 3D", "Unity", "not:Daz 3D", "not:Unity"]);
    expect(values("platform")).toEqual(["steam", "unknown", "not:steam", "not:unknown"]);
    expect(values("tier").slice(0, 9)).toEqual(["S", "A", "B", "C", "D", "E", "F", "U", "unrated"]);
    expect(values("tier").slice(9)).toEqual([
      "not:S", "not:A", "not:B", "not:C", "not:D", "not:E", "not:F", "not:U", "not:unrated",
    ]);
    expect(values("misc")).toContain("sections:yes");
    expect(values("misc")).toContain("walkthrough:no");
  });

  it("labels the empty choice with the field and prefixes chosen values", () => {
    const [genre, play] = options;
    expect(genre.anyLabel).toBe("Genre");
    expect(genre.options[0]).toEqual({ value: "avn", label: "Genre: AVN" });
    expect(genre.options[2]).toEqual({ value: "mystery", label: "Genre: mystery" });
    expect(genre.options.slice(3)).toEqual([
      { value: "not:avn", label: "Genre != AVN" },
      { value: "not:horror", label: "Genre != Horror" },
      { value: "not:mystery", label: "Genre != mystery" },
    ]);
    expect(play.anyLabel).toBe("Play status");
    expect(play.options[0].label).toBe("Play: Completed");
    expect(play.options.map((option) => option.value)).toContain("group:currently_complete");
    expect(play.options.map((option) => option.value)).not.toContain("group:tracked_progress");
  });
});

describe("URL state", () => {
  const options = filterOptions([card({ g: ["horror"] })], labels);

  it("round-trips selections, search, sort and reverse", () => {
    const state = { q: "house", sort: "year" as const, reverse: true, filters: { genre: "horror", misc: "cover:missing" } };
    const query = serializeCardState(state, "title");
    expect(query).toBe("?q=house&genre=horror&misc=cover%3Amissing&sort=year&reverse=1");
    expect(parseCardState(query, "title", options)).toEqual(state);
  });

  it("omits defaults, including a page-specific default sort", () => {
    expect(serializeCardState(defaultCardState("progress"), "progress")).toBe("");
    expect(parseCardState("", "progress", options)).toEqual(defaultCardState("progress"));
  });

  it("drops unknown values and sorts", () => {
    expect(parseCardState("?genre=nope&sort=bogus&x=1", "title", options)).toEqual(defaultCardState("title"));
  });
});

describe("filterCsvBySlug", () => {
  const csv = "title,slug,note\n\"One, \"\"quoted\"\"\",one,x\n\"Two\nlines\",two,y\nThree,three,z";

  it("keeps the header and the named rows in the requested order", () => {
    expect(filterCsvBySlug(csv, ["three", "one", "missing"])).toBe(
      "title,slug,note\nThree,three,z\n\"One, \"\"quoted\"\"\",one,x",
    );
    expect(filterCsvBySlug(csv, ["two"])).toBe("title,slug,note\n\"Two\nlines\",two,y");
    expect(filterCsvBySlug(csv, [])).toBe("title,slug,note");
  });
});
