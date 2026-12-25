export type GameSection = {
  id?: number;
  number: number;
  sort?: number | null;
  title: string;
  render_count?: number | null;
  category?: string | null;
  completed?: boolean | null;
  is_ending?: boolean | null;
  is_active?: boolean | null;
  games_id?: number | { id?: number } | null;
  bundle_member_id?: number | { id?: number } | null;
  group_id?: number | { id?: number } | null;
};

export type SectionRowFilter = "all" | "incomplete" | "complete" | "active";

export const matchesSectionRowFilter = (
  section: Pick<GameSection, "completed" | "is_active">,
  filter: SectionRowFilter,
): boolean => {
  if (filter === "all") return true;
  if (filter === "complete") return Boolean(section.completed);
  if (filter === "active") return Boolean(section.is_active) && !section.completed;
  return !section.completed;
};

export const sectionNoun = (raw: string | null | undefined): string =>
  raw || "Chapter";

export const sectionRenderCountLabel = (
  section: GameSection,
  includeRenderCount: boolean,
): string | null => includeRenderCount
  && typeof section.render_count === "number"
  && Number.isInteger(section.render_count)
  && section.render_count >= 0
  ? `(~${section.render_count} renders)`
  : null;

export const pluralizeNoun = (noun: string): string => {
  if (/[^aeiou]y$/i.test(noun)) return `${noun.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/i.test(noun)) return `${noun}es`;
  return `${noun}s`;
};

export const orderedSections = (
  sections: GameSection[] | null | undefined,
): GameSection[] =>
  (sections ?? []).slice().sort((a, b) => a.number - b.number);

export const directGameSections = (
  sections: GameSection[] | null | undefined,
): GameSection[] =>
  orderedSections(
    (sections ?? []).filter((section) => section.bundle_member_id == null),
  );

export const hasSectionRenderCounts = (
  sections: GameSection[] | null | undefined,
): boolean => (sections ?? []).some(
  (section) => sectionRenderCountLabel(section, true) !== null,
);

// For nonlinear games, `number` is an ordinal within its category, not a
// global position -- sorting by `number` (as `directGameSections` does)
// would interleave categories that each restart at 1. Category-grouped
// display order comes from `sort` instead, which is assigned globally
// across the whole quest list at write time.
export const directGameSectionsByPosition = (
  sections: GameSection[] | null | undefined,
): GameSection[] =>
  (sections ?? [])
    .filter((section) => section.bundle_member_id == null)
    .slice()
    .sort((a, b) => (a.sort ?? a.number) - (b.sort ?? b.number));

export type SectionCategoryGroup = {
  category: string | null;
  sections: GameSection[];
};

type SectionCompletionEntry = {
  current_section?: number | null;
  current_render?: number | null;
  player_status?: string | null;
  section_style?: string | null;
};

export const isSectionComplete = (
  section: GameSection,
  entry: SectionCompletionEntry,
): boolean => {
  if (entry.section_style === "nonlinear") return Boolean(section.completed);
  if (entry.player_status === "completed") return true;
  const current = typeof entry.current_section === "number"
    ? entry.current_section
    : null;
  if (current === null) return false;
  return section.number < current
    || (section.number === current && Boolean(section.completed));
};

export const isSectionCategoryComplete = (
  sections: GameSection[],
  entry: SectionCompletionEntry,
): boolean =>
  sections.length > 0 && sections.every((section) => isSectionComplete(section, entry));

export const sectionCategoryCompletionPercent = (
  sections: GameSection[],
  entry?: SectionCompletionEntry,
): number => {
  if (sections.length === 0) return 0;
  const complete = (section: GameSection): boolean => entry
    ? isSectionComplete(section, entry)
    : Boolean(section.completed);
  const hasCounts = sections.every((section) => sectionRenderCountLabel(section, true) !== null);
  if (hasCounts) {
    const total = sections.reduce((sum, section) => sum + (section.render_count ?? 0), 0);
    if (total > 0) {
      const played = sections.reduce((sum, section) => {
        if (complete(section)) return sum + (section.render_count ?? 0);
        if (entry && entry.section_style !== "nonlinear" && section.number === entry.current_section
          && typeof entry.current_render === "number" && Number.isInteger(entry.current_render) && entry.current_render >= 0) {
          return sum + Math.min(entry.current_render, section.render_count ?? 0);
        }
        return sum;
      }, 0);
      return Math.min(100, Math.round((played / total) * 100));
    }
  }
  return Math.round((sections.filter(complete).length / sections.length) * 100);
};

export const sectionRenderProgressPercent = (section: GameSection, currentSection?: number | null, currentRender?: number | null): number | null =>
  section.number === currentSection && Number.isInteger(currentRender) && (currentRender ?? -1) >= 0
    && Number.isInteger(section.render_count) && (section.render_count ?? 0) > 0
    ? Math.min(100, Math.round(((currentRender ?? 0) / (section.render_count ?? 1)) * 100))
    : null;

export const groupSectionsByCategory = (
  sections: GameSection[],
): SectionCategoryGroup[] => {
  const groups: SectionCategoryGroup[] = [];
  for (const section of sections) {
    const category = section.category ?? null;
    const last = groups[groups.length - 1];
    if (last && last.category === category) {
      last.sections.push(section);
    } else {
      groups.push({ category, sections: [section] });
    }
  }
  return groups;
};

// A node in a nested section group (Act -> Chapter -> Mission, ...). Groups
// form an adjacency list (`parent_id`), so depth is not limited by the schema.
// Every group carries all of its descendant rows so that progress can be
// computed per level with the same helpers used for flat groups.
export type SectionTreeGroup = {
  kind: "group";
  id: number;
  title: string;
  label: string | null;
  children: SectionTreeItem[];
  rows: GameSection[];
};

export type SectionTreeItem =
  | SectionTreeGroup
  | { kind: "row"; section: GameSection };

export type SectionGroup = {
  id: number;
  parent_id?: number | { id?: number } | null;
  bundle_member_id?: number | { id?: number } | null;
  sort?: number | null;
  title: string;
  kind?: string | null;
};

const relationId = (value: number | { id?: number | null } | null | undefined): number | null => {
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && typeof value.id === "number") return value.id;
  return null;
};

// Builds the group tree for one game (or one bundle member). Callers pass only
// the groups and rows that belong to that scope. Rows keep their own number or
// sort order; each sibling is placed by the smallest key among its descendant
// rows, so display order always agrees with row order. Groups without rows are
// dropped. A row whose group is unknown, or a group whose parent is unknown or
// part of a cycle, is treated as top level, so nothing is hidden by bad data.
export const buildSectionTree = (
  groups: SectionGroup[] | null | undefined,
  sections: GameSection[] | null | undefined,
  keyOf: (section: GameSection) => number = (section) => section.number,
): SectionTreeItem[] => {
  const byId = new Map<number, SectionGroup>();
  for (const group of groups ?? []) {
    if (typeof group.id === "number") byId.set(group.id, group);
  }

  const parentOf = new Map<number, number | null>();
  for (const [id, group] of byId) {
    const parent = relationId(group.parent_id);
    parentOf.set(id, parent !== null && byId.has(parent) ? parent : null);
  }
  for (const id of byId.keys()) {
    const seen = new Set<number>([id]);
    let cursor = parentOf.get(id) ?? null;
    while (cursor !== null) {
      if (seen.has(cursor)) {
        parentOf.set(id, null);
        break;
      }
      seen.add(cursor);
      cursor = parentOf.get(cursor) ?? null;
    }
  }

  const childGroups = new Map<number | null, number[]>();
  for (const [id, parent] of parentOf) {
    const list = childGroups.get(parent) ?? [];
    list.push(id);
    childGroups.set(parent, list);
  }
  const rowsByGroup = new Map<number | null, GameSection[]>();
  for (const section of sections ?? []) {
    const groupId = relationId(section.group_id);
    const key = groupId !== null && byId.has(groupId) ? groupId : null;
    const list = rowsByGroup.get(key) ?? [];
    list.push(section);
    rowsByGroup.set(key, list);
  }

  const itemsUnder = (parent: number | null): SectionTreeItem[] => {
    const items: { item: SectionTreeItem; key: number; order: number }[] = [];
    for (const childId of childGroups.get(parent) ?? []) {
      const group = byId.get(childId);
      if (!group) continue;
      const children = itemsUnder(childId);
      const rows = children.flatMap((child) => (child.kind === "row" ? [child.section] : child.rows));
      if (rows.length === 0) continue;
      items.push({
        item: {
          kind: "group",
          id: childId,
          title: group.title,
          label: group.kind ?? null,
          children,
          rows,
        },
        key: Math.min(...rows.map(keyOf)),
        order: group.sort ?? 0,
      });
    }
    for (const section of rowsByGroup.get(parent) ?? []) {
      items.push({ item: { kind: "row", section }, key: keyOf(section), order: 0 });
    }
    return items
      .sort((a, b) => a.key - b.key || a.order - b.order)
      .map((entry) => entry.item);
  };

  return itemsUnder(null);
};

export const sectionTreeRows = (items: SectionTreeItem[]): GameSection[] =>
  items.flatMap((item) => (item.kind === "row" ? [item.section] : item.rows));

const HALF_CREDIT_STATUSES = new Set(["in_progress", "on_hold"]);
const UNFINISHED_STATUSES = new Set(["not_started", "plan_to_play", "in_progress", "on_hold", "did_not_finish"]);

// Whether the recorded progress is at the end of the final tracked section.
export const hasReachedFinalSectionEnd = (
  sections: GameSection[] | null | undefined,
  currentSection: number | null | undefined,
  currentRender: number | null | undefined,
): boolean => {
  const last = orderedSections(sections).at(-1);
  if (!last || currentSection !== last.number) return false;
  if (last.completed) return true;
  return typeof currentRender === "number" && Number.isInteger(currentRender)
    && Number.isInteger(last.render_count) && (last.render_count ?? 0) > 0
    && currentRender >= (last.render_count ?? 0);
};

export const sectionProgressPercent = (
  current: number,
  total: number,
  playerStatus?: string | null,
  currentSectionCompleted?: boolean,
  sections?: GameSection[] | null,
  currentRender?: number | null,
): number => {
  if (playerStatus === "completed") return 100;
  if (playerStatus === "waiting_for_update") return 100;
  if (total <= 0 || current <= 0) return 0;
  const halfCredit = HALF_CREDIT_STATUSES.has(playerStatus ?? "") && !currentSectionCompleted;
  const renderSections = sections ?? [];
  const hasCompleteRenderCounts = renderSections.length === total
    && renderSections.every((section) => Number.isInteger(section.render_count) && (section.render_count ?? -1) >= 0);
  const renderTotal = hasCompleteRenderCounts
    ? renderSections.reduce((sum, section) => sum + (section.render_count ?? 0), 0)
    : 0;
  const currentSection = renderSections.find((section) => section.number === current);
  const currentRenderCount = currentSection?.render_count;
  const priorRenderCount = hasCompleteRenderCounts && currentSection
    ? renderSections
      .filter((section) => section.number < current)
      .reduce((sum, section) => sum + (section.render_count ?? 0), 0)
    : 0;
  const useRenderCounts = Boolean(currentSection) && hasCompleteRenderCounts && renderTotal > 0;
  const hasCurrentRender = Boolean(currentSection)
    && !currentSectionCompleted
    && Number.isInteger(currentRender)
    && (currentRender ?? -1) >= 0
    && Number.isInteger(currentRenderCount)
    && (currentRenderCount ?? 0) > 0;
  const ratio = currentSectionCompleted
    ? useRenderCounts
      ? (priorRenderCount + (currentRenderCount ?? 0)) / renderTotal
      : current / total
    : hasCurrentRender && useRenderCounts
      ? (priorRenderCount + Math.min(currentRender!, currentRenderCount!)) / renderTotal
      : hasCurrentRender
        ? (current - 1 + Math.min(currentRender! / currentRenderCount!, 1)) / total
    : useRenderCounts
      ? (priorRenderCount + (halfCredit ? (currentRenderCount ?? 0) / 2 : (currentRenderCount ?? 0))) / renderTotal
    : halfCredit ? (current - 0.5) / total : current / total;
  // Unfinished progress never reads as 100%, whether it only rounds up to it or
  // the section-count upper bound reaches it on the final section. A position
  // past the last section is bad data and is only clamped.
  const reachedEnd = (current >= total && Boolean(currentSectionCompleted))
    || hasReachedFinalSectionEnd(sections, current, currentRender);
  const unfinished = current <= total && !reachedEnd
    && (ratio < 1 || UNFINISHED_STATUSES.has(playerStatus ?? ""));
  return Math.min(unfinished ? 99 : 100, Math.max(0, Math.round(ratio * 100)));
};

export const questProgressPercent = (
  completedCount: number,
  total: number,
  playerStatus?: string | null,
): number => {
  if (playerStatus === "completed" || playerStatus === "waiting_for_update") return 100;
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((completedCount / total) * 100)));
};

export type SectionProgressSummary = {
  label: string;
  title: string;
  percent: number;
};

export const sectionProgressSummary = (
  entry: {
    current_section?: number | null;
    section_style?: string | null;
    section_noun?: string | null;
    player_status?: string | null;
    current_render?: number | null;
    sections?: GameSection[] | null;
  },
  options?: { nested?: boolean },
): SectionProgressSummary | null => {
  const sections = options?.nested
    ? orderedSections(entry.sections)
    : directGameSections(entry.sections);

  if (entry.player_status === "waiting_for_update" && sections.length === 0) {
    const noun = sectionNoun(entry.section_noun);
    const nounPlural = pluralizeNoun(noun);
    const current = entry.section_style === "nonlinear" ? null : entry.current_section;
    const context = Number.isInteger(current)
      ? `latest tracked section is ${noun} ${current}`
      : `no ${nounPlural.toLowerCase()} are tracked`;
    return {
      label: "Available content: 100%",
      title: `All currently available content played; ${context}`,
      percent: 100,
    };
  }

  if (entry.section_style === "nonlinear") {
    const noun = sectionNoun(entry.section_noun);
    const nounPlural = pluralizeNoun(noun);
    if (sections.length === 0) {
      if (entry.player_status !== "completed") return null;
      return {
        label: "Completed (100%)",
        title: "Completed",
        percent: 100,
      };
    }
    const completedCount = sections.filter((section) => section.completed).length;
    if (entry.player_status === "waiting_for_update") {
      return {
        label: "Available content: 100%",
        title: `All currently available content played; ${completedCount} of ${sections.length} ${nounPlural} are marked complete in section data`,
        percent: 100,
      };
    }
    if (entry.player_status === "completed") {
      const optionalRemaining = Math.round(((sections.length - completedCount) / sections.length) * 100);
      return {
        label: `${completedCount}/${sections.length} ${nounPlural} complete; ${optionalRemaining}% optional remaining`,
        title: `Game marked completed; ${completedCount} of ${sections.length} ${nounPlural} are marked complete in section data; ${optionalRemaining}% of tracked content remains optional`,
        percent: 100,
      };
    }
    if (completedCount === 0) {
      return { label: `0/${sections.length} ${nounPlural} (0%)`, title: `0 of ${sections.length} ${nounPlural} completed`, percent: 0 };
    }
    const percent = questProgressPercent(completedCount, sections.length, entry.player_status);
    return {
      label: `${completedCount}/${sections.length} ${nounPlural} (${percent}%)`,
      title: `${completedCount} of ${sections.length} ${nounPlural} completed`,
      percent,
    };
  }

  const current = typeof entry.current_section === "number"
    ? entry.current_section
    : null;

  if (entry.player_status === "completed") {
    const noun = sectionNoun(entry.section_noun);
    if (current !== null && sections.length > 0) {
      const currentTitle = sections.find((section) => section.number === current)?.title
        ?? `${noun} ${current}`;
      const nounPlural = pluralizeNoun(noun);
      return {
        label: `${currentTitle}: ${current}/${sections.length} ${nounPlural} (100%)`,
        title: `${currentTitle}: ${current} of ${sections.length} ${nounPlural}`,
        percent: 100,
      };
    }
    return {
      label: "Completed (100%)",
      title: "Completed",
      percent: 100,
    };
  }

  if (sections.length === 0) return null;
  const noun = sectionNoun(entry.section_noun);
  const nounPlural = pluralizeNoun(noun);
  if (current === null) {
    if (entry.player_status === "waiting_for_update") {
      return {
        label: "Available content: 100%",
        title: `All currently available content played; section tracker has no current section across ${sections.length} ${nounPlural}`,
        percent: 100,
      };
    }
    return { label: `0/${sections.length} ${nounPlural} (0%)`, title: `0 of ${sections.length} ${nounPlural} completed`, percent: 0 };
  }

  const currentSection = sections.find((section) => section.number === current);
  const percent = sectionProgressPercent(
    current,
    sections.length,
    entry.player_status,
    currentSection?.completed ?? false,
    sections,
    entry.current_render,
  );
  const currentTitle = currentSection?.title ?? `${noun} ${current}`;
  if (entry.player_status === "waiting_for_update") {
    return {
      label: "Available content: 100%",
      title: `All currently available content played; latest tracked section is ${currentTitle} (${current} of ${sections.length} ${nounPlural})`,
      percent: 100,
    };
  }
  return {
    label: `${currentTitle}: ${current}/${sections.length} ${nounPlural} (${percent}%)`,
    title: `${currentTitle}: ${current} of ${sections.length} ${nounPlural}`,
    percent,
  };
};
