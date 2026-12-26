// Client-safe filtering and sorting for game card pages. This module is bundled
// into the browser, so it must not import anything that reaches Directus.
import { compareLabels } from "./list-format";

export type CardData = {
  slug: string;
  t: string; // title
  g: string[]; // genre slugs, including implied supersets
  p: string | null; // player status
  s: string | null; // game status
  e: string[]; // engine titles
  d: string[]; // download platforms
  r: string[]; // published tier ratings
  m: string[]; // "key:value" tokens for the Misc dropdown
  y: number | null; // release year
  a: string | null; // date added
  u: string | null; // date updated
  pr: number | null; // progress percent
};

export type CardLabels = {
  genre: Record<string, string>;
  play: Record<string, string>;
  status: Record<string, string>;
};

export const SORT_KEYS = ["title", "year", "added", "updated", "progress"] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export const SORT_LABELS: Record<SortKey, string> = {
  title: "Title",
  year: "Release year",
  added: "Date added",
  updated: "Date updated",
  progress: "Progress",
};

export const DIRECTION_LABELS: Record<SortKey, { ascending: string; descending: string }> = {
  title: { ascending: "A to Z", descending: "Z to A" },
  year: { ascending: "Oldest first", descending: "Newest first" },
  added: { ascending: "Oldest first", descending: "Newest first" },
  updated: { ascending: "Oldest first", descending: "Newest first" },
  progress: { ascending: "Lowest first", descending: "Highest first" },
};

const FILTER_KEYS = ["genre", "play", "status", "engine", "platform", "tier", "misc"] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];

const PLAY_STATUS_GROUPS = [
  {
    value: "group:currently_complete",
    label: "Currently Complete",
    statuses: ["completed", "waiting_for_update"],
  },
  {
    value: "group:tracked_progress",
    label: "Tracked Progress",
    statuses: ["in_progress", "on_hold"],
  },
] as const;

export type CardState = {
  q: string;
  sort: SortKey;
  reverse: boolean;
  filters: Partial<Record<FilterKey, string>>;
};

export type FilterOption = { value: string; label: string };
export type FilterDefinition = { key: FilterKey; anyLabel: string; options: FilterOption[] };

const PLATFORM_LABELS: Record<string, string> = {
  steam: "Steam",
  itch: "itch.io",
  gog: "GOG",
  epic: "Epic",
  patreon: "Patreon",
  subscribestar: "SubscribeStar",
  playstation: "PlayStation",
  xbox: "Xbox",
  unknown: "Unknown",
};

const TIER_VALUES = ["S", "A", "B", "C", "D", "E", "F", "U", "unrated"];

const MISC_OPTIONS: FilterOption[] = ([
  ["sections", "Section data", [["yes", "Yes"], ["no", "No"]]],
  ["style", "Section style", [["linear", "Linear"], ["nonlinear", "Nonlinear"]]],
  ["rating", "Content rating", [["sfw", "SFW"], ["nsfw", "NSFW"]]],
  ["reviewed", "Reviewed", [["yes", "Yes"], ["no", "No"]]],
  ["placeholder", "Placeholder art", [["yes", "Yes"], ["no", "No"]]],
  ["cover", "Cover art", [["missing", "Missing"], ["present", "Present"]]],
  ["year", "Release year", [["missing", "Missing"], ["present", "Present"]]],
  ["walkthrough", "Walkthrough", [["yes", "Yes"], ["no", "No"]]],
] as const).flatMap(([key, name, values]) =>
  values.map(([value, label]) => ({ value: `${key}:${value}`, label: `${name}: ${label}` })));

const withNegativeOptions = (options: FilterOption[]): FilterOption[] => [
  ...options,
  ...options.map(({ value, label }) => ({
    value: `not:${value}`,
    label: `${label.slice(0, label.indexOf(": "))} != ${label.slice(label.indexOf(": ") + 2)}`,
  })),
];

const DESCENDING_BY_DEFAULT: Record<SortKey, boolean> = {
  title: false,
  year: true,
  added: true,
  updated: true,
  progress: true,
};

export const isDescending = (sort: SortKey, reverse: boolean): boolean =>
  DESCENDING_BY_DEFAULT[sort] !== reverse;

export const defaultCardState = (sort: SortKey): CardState => ({
  q: "",
  sort,
  reverse: false,
  filters: {},
});

const VALUES: Record<FilterKey, (card: CardData) => (string | null)[]> = {
  genre: (card) => card.g,
  play: (card) => [card.p],
  status: (card) => [card.s],
  engine: (card) => card.e,
  platform: (card) => card.d,
  tier: (card) => (card.r.length ? card.r : ["unrated"]),
  misc: (card) => card.m,
};

export const cardMatches = (card: CardData, state: CardState): boolean => {
  const needle = state.q.trim().toLowerCase();
  if (needle && !card.t.toLowerCase().includes(needle)) return false;
  return FILTER_KEYS.every((key) => {
    const selected = state.filters[key];
    if (key === "play" && selected?.startsWith("group:")) {
      const group = PLAY_STATUS_GROUPS.find(({ value }) => value === selected);
      return Boolean(group && card.p && group.statuses.some((status) => status === card.p));
    }
    if (selected?.startsWith("not:")) return !VALUES[key](card).includes(selected.slice(4));
    return !selected || VALUES[key](card).includes(selected);
  });
};

const progressOf = (card: CardData): number =>
  card.pr ?? (card.p === "completed" || card.p === "waiting_for_update" ? 100 : 0);

const SORT_VALUE: Record<SortKey, (card: CardData) => string | number | null> = {
  title: (card) => card.t,
  year: (card) => card.y,
  added: (card) => card.a,
  updated: (card) => card.u,
  progress: progressOf,
};

export const sortCards = <T extends CardData>(cards: T[], sort: SortKey, reverse: boolean): T[] => {
  const direction = isDescending(sort, reverse) ? -1 : 1;
  const valueOf = SORT_VALUE[sort];
  return cards.slice().sort((left, right) => {
    const a = valueOf(left);
    const b = valueOf(right);
    // Unknown values stay at the end in both directions.
    if (a === null || b === null) {
      if (a === b) return compareLabels(left.t, right.t);
      return a === null ? 1 : -1;
    }
    const result = typeof a === "number" ? a - (b as number) : compareLabels(a, b as string);
    return result ? result * direction : compareLabels(left.t, right.t);
  });
};

const distinct = (values: (string | null)[]): string[] =>
  [...new Set(values.filter((value): value is string => Boolean(value)))];

export const filterOptions = (cards: CardData[], labels: CardLabels): FilterDefinition[] => {
  const present = (
    key: FilterKey,
    anyLabel: string,
    prefix: string,
    labelOf: (value: string) => string,
  ): FilterDefinition => {
    const options = distinct(cards.flatMap(VALUES[key]))
      .map((value) => ({ value, name: labelOf(value) }))
      .sort((a, b) => compareLabels(a.name, b.name))
      .map(({ value, name }) => ({ value, label: `${prefix}: ${name}` }));
    return { key, anyLabel, options: withNegativeOptions(options) };
  };

  const playValues = distinct(cards.flatMap(VALUES.play));
  const playOptions = [
    ...playValues.map((value) => ({ value, label: `Play: ${labels.play[value] ?? value}` })),
    ...PLAY_STATUS_GROUPS
      .filter(({ statuses }) => statuses.some((status) => playValues.includes(status)))
      .map(({ value, label }) => ({ value, label: `Play: ${label}` })),
  ].sort((a, b) => compareLabels(a.label, b.label));
  const negativePlayOptions = playValues
    .map((value) => ({ value: `not:${value}`, label: `Play != ${labels.play[value] ?? value}` }))
    .sort((a, b) => compareLabels(a.label, b.label));

  return [
    present("genre", "Genre", "Genre", (value) => labels.genre[value] ?? value),
    { key: "play", anyLabel: "Play status", options: [...playOptions, ...negativePlayOptions] },
    present("status", "Game status", "Game", (value) => labels.status[value] ?? value),
    present("engine", "Engine", "Engine", (value) => value),
    present("platform", "Platform", "Platform", (value) => PLATFORM_LABELS[value] ?? value),
    {
      key: "tier",
      anyLabel: "Tier",
      options: withNegativeOptions(TIER_VALUES.map((value) => ({
        value,
        label: `Tier: ${value === "unrated" ? "Unrated" : value}`,
      }))),
    },
    { key: "misc", anyLabel: "Misc", options: withNegativeOptions(MISC_OPTIONS) },
  ];
};

export const serializeCardState = (state: CardState, defaultSort: SortKey): string => {
  const params = new URLSearchParams();
  if (state.q.trim()) params.set("q", state.q.trim());
  for (const key of FILTER_KEYS) {
    const value = state.filters[key];
    if (value) params.set(key, value);
  }
  if (state.sort !== defaultSort) params.set("sort", state.sort);
  if (state.reverse) params.set("reverse", "1");
  const query = params.toString();
  return query ? `?${query}` : "";
};

export const parseCardState = (
  search: string,
  defaultSort: SortKey,
  definitions: FilterDefinition[],
): CardState => {
  const params = new URLSearchParams(search);
  const state = defaultCardState(defaultSort);
  state.q = params.get("q") ?? "";
  const sort = params.get("sort") as SortKey;
  if (SORT_KEYS.includes(sort)) state.sort = sort;
  state.reverse = params.get("reverse") === "1";
  for (const { key, options } of definitions) {
    const value = params.get(key);
    if (value && options.some((option) => option.value === value)) state.filters[key] = value;
  }
  return state;
};

// Splits CSV text into records, keeping quoted newlines inside their record.
const csvRecords = (csv: string): string[] => {
  const records: string[] = [];
  let quoted = false;
  let start = 0;
  for (let index = 0; index < csv.length; index += 1) {
    if (csv[index] === '"') quoted = !quoted;
    else if (csv[index] === "\n" && !quoted) {
      records.push(csv.slice(start, index));
      start = index + 1;
    }
  }
  records.push(csv.slice(start));
  return records;
};

// The slug is the second column of every game CSV (see lib/csv.ts).
const slugOf = (record: string): string =>
  /^(?:"(?:[^"]|"")*"|[^,]*),("(?:[^"]|"")*"|[^,]*)/.exec(record)?.[1] ?? "";

export const filterCsvBySlug = (csv: string, slugs: string[]): string => {
  const [header, ...records] = csvRecords(csv);
  const bySlug = new Map(records.map((record) => [slugOf(record), record]));
  return [
    header,
    ...slugs.map((slug) => bySlug.get(slug)).filter((record): record is string => record !== undefined),
  ].join("\n");
};
