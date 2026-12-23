// Search and sort logic for the filter index page (/filters/).
import { setGroupsOpen, type DisclosureGroup } from "./collapsible-groups";

export type ResultSortMode = "default" | "desc" | "asc";

/** Labels of one group, split into its sub-lists. */
export type SearchGroup = readonly (readonly string[])[];

export interface SearchSectionView {
  matched: number;
  entries: boolean[];
}

export interface SearchGroupView {
  total: number;
  matched: number;
  sections: SearchSectionView[];
}

export interface SearchView {
  active: boolean;
  total: number;
  matched: number;
  groups: SearchGroupView[];
}

const normalize = (value: string): string =>
  value
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/['\u2019]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

export const searchTerms = (query: string): string[] => normalize(query).split(" ").filter(Boolean);

export const matchesSearch = (label: string, terms: readonly string[]): boolean => {
  const haystack = normalize(label);
  return terms.every((term) => haystack.includes(term));
};

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

export function searchFilterGroups(groups: readonly SearchGroup[], query: string): SearchView {
  const terms = searchTerms(query);
  const views = groups.map((group) => {
    const sections = group.map((labels) => {
      const entries = labels.map((label) => matchesSearch(label, terms));
      return { matched: entries.filter(Boolean).length, entries };
    });
    return {
      total: sum(group.map((labels) => labels.length)),
      matched: sum(sections.map((section) => section.matched)),
      sections,
    };
  });
  return {
    active: terms.length > 0,
    total: sum(views.map((view) => view.total)),
    matched: sum(views.map((view) => view.matched)),
    groups: views,
  };
}

/** Return a sorted copy; `items` must be in default order, which also breaks ties. */
export function sortByResultCount<T>(
  items: readonly T[],
  mode: ResultSortMode,
  countOf: (item: T) => number,
): T[] {
  const sorted = [...items];
  if (mode === "default") return sorted;
  const direction = mode === "desc" ? -1 : 1;
  return sorted.sort((a, b) => direction * (countOf(a) - countOf(b)));
}

/**
 * Track which groups are open across a search. While searching, every group
 * with a match is opened and the rest are hidden; clearing the search puts the
 * groups back the way they were.
 */
export function createSearchDisclosure(groups: readonly DisclosureGroup[]) {
  let saved: boolean[] | null = null;
  return {
    apply(active: boolean, matched: readonly number[]): void {
      if (active) {
        saved ??= groups.map((group) => group.open);
        groups.forEach((group, index) => {
          group.hidden = matched[index] === 0;
          if (!group.hidden) group.open = true;
        });
        return;
      }
      groups.forEach((group, index) => {
        group.hidden = false;
        if (saved) group.open = saved[index];
      });
      saved = null;
    },
    /** Expand all / collapse all; also remembered for when the search ends. */
    setAll(open: boolean): void {
      setGroupsOpen(groups, open);
      groups.forEach((group, index) => {
        if (saved && !group.hidden) saved[index] = open;
      });
    },
  };
}
