import { directusFetchRaw } from "./directus";
import {
  pluralizeNoun,
  questProgressPercent,
  sectionNoun,
  sectionProgressPercent,
  type GameSection,
} from "./game-sections";

type DirectusRecord = Record<string, unknown>;

export type EnumFieldLabels = Partial<Record<"game_status" | "player_status" | "section_style", Record<string, string>>>;

// ─── field / enum labels ─────────────────────────────────────────────────────

// Fields skipped when building delta descriptions
export const SKIP_DELTA = new Set([
  "date_updated", "date_created", "sort", "id", "slug", "body", "updated_at",
  "engines",
  // Retired scalar version fields: version tracking lives in the Versions tab.
  "version_orion", "version_typhoon", "version_gsl",
  // Synopsis backfills must not announce bulk content updates in History or feeds.
  "synopsis", "synopsis_source",
]);

// current_section and current_render are formatted together (see fmtDelta)
// using the game's section noun and section rows, so they have no plain labels.
export const FIELD_LABEL: Record<string, string> = {
  title: "Title",
  release_year: "Year",
  player_status: "Play Status",
  game_status: "Release Status",
  family_sharing: "Family Sharing",
  section_data_status: "Section Data",
  section_style: "Section Style",
  section_noun: "Section Noun",
  cover_image: "Cover Image",
  status: "Status",
  description: "Description",
  rating: "Rating",
  published_at: "Published",
  download_url: "Download URL",
  walkthrough_url: "Walkthrough URL",
  gamestorylog_url: "GameStoryLog URL",
};

export const ENUM_LABEL: Record<string, string> = {
  not_started: "Not Started",
  plan_to_play: "Plan to Play",
  in_progress: "In Progress",
  on_hold: "On Hold",
  completed: "Completed",
  did_not_finish: "Did Not Finish",
  waiting_for_update: "Waiting for Update",
  released: "Released",
  unreleased: "Unreleased",
  abandoned: "Abandoned",
  in_development: "In Development",
  on_hiatus: "On Hiatus",
  cancelled: "Cancelled",
  draft: "Draft",
  published: "Published",
  unknown: "Unknown",
  not_applicable: "Not Applicable",
  tracked: "Tracked",
  linear: "Linear",
  nonlinear: "Nonlinear",
};

// not_started (unknown intent) and plan_to_play (intends to play) are both
// "not started yet" states. Moving a game between them is curation of the
// library, not a play event, so it stays out of History, the RSS/Discord feed
// and the Recent Updates widget (a bulk triage would otherwise flood them).
const PLANNING_STATUSES = new Set(["not_started", "plan_to_play"]);

export function isPlanningStatusChange(oldVal: unknown, newVal: unknown): boolean {
  return (
    typeof oldVal === "string" && typeof newVal === "string"
    && PLANNING_STATUSES.has(oldVal) && PLANNING_STATUSES.has(newVal)
  );
}

// ─── value formatting ─────────────────────────────────────────────────────────

export function humanVal(field: string, val: unknown, enumLabels?: EnumFieldLabels): string {
  if (val === null || val === undefined) return "—";
  if (field === "cover_image") return val ? "[image]" : "—";
  if (typeof val === "boolean") return val ? "Yes" : "No";
  if (typeof val === "string") return enumLabels?.[field as keyof EnumFieldLabels]?.[val] ?? ENUM_LABEL[val] ?? val;
  return String(val);
}

const currentProgressState = (
  record: Record<string, unknown> | null | undefined,
  sections: GameSection[] | null | undefined,
): { label: string; percent: number } | null => {
  if (record?.section_style === "nonlinear") return null;
  const current = record?.current_section;
  const total = sections?.length ?? 0;
  if (!Number.isInteger(current) || total <= 0) return null;
  const number = current as number;
  const section = sections?.find((row) => row.number === number);
  const percent = sectionProgressPercent(
    number,
    total,
    record?.player_status as string | null | undefined,
    Boolean(section?.completed),
    sections,
    record?.current_render as number | null | undefined,
  );
  const noun = sectionNoun(record?.section_noun as string | null | undefined);
  const label = record?.player_status === "waiting_for_update"
    ? `Available content: 100% (${waitingStatusContext(record, sections)})`
    : `${section?.title ?? `${noun} ${number}`} (${number}/${total}, ${percent}%)`;
  return {
    label,
    percent,
  };
};

const waitingStatusContext = (
  record: Record<string, unknown> | null | undefined,
  sections: GameSection[] | null | undefined,
): string => {
  const noun = sectionNoun(record?.section_noun as string | null | undefined);
  const nounPlural = pluralizeNoun(noun);
  if (!sections?.length) {
    const current = record?.section_style === "nonlinear" ? null : record?.current_section;
    if (Number.isInteger(current)) {
      return `latest tracked section: ${noun} ${current}`;
    }
    return `no ${nounPlural.toLowerCase()} are tracked`;
  }
  if (record?.section_style === "nonlinear") {
    const completed = (sections ?? []).filter((section) => section.completed).length;
    return `section tracker: ${completed}/${sections.length} ${nounPlural} marked complete`;
  }
  const current = record?.current_section;
  if (Number.isInteger(current)) {
    const number = current as number;
    const title = sections?.find((section) => section.number === number)?.title ?? `${noun} ${number}`;
    return `latest tracked section: ${title}, ${number}/${sections.length} ${nounPlural}`;
  }
  return `current section not recorded, ${sections.length} ${nounPlural} tracked`;
};

const currentSectionProgressLabel = (
  value: unknown,
  snapshot: Record<string, unknown> | null | undefined,
  sections: GameSection[] | null | undefined,
): string => {
  if (value === null || value === undefined) {
    return snapshot?.player_status === "waiting_for_update"
      ? `Available content: 100% (${waitingStatusContext(snapshot, sections)})`
      : humanVal("current_section", value);
  }
  const noun = sectionNoun(snapshot?.section_noun as string | null | undefined);
  const match = sections?.find((section) => section.number === value);
  const base = match?.title ?? `${noun} ${humanVal("current_section", value)}`;
  const total = sections?.length ?? 0;
  if (snapshot?.player_status === "waiting_for_update") {
    if (total <= 0) return `Available content: 100% (latest tracked section: ${base})`;
    return `Available content: 100% (latest tracked section: ${base}, ${String(value)}/${total})`;
  }
  if (total <= 0 || typeof value !== "number") return base;
  const percent = sectionProgressPercent(
    value,
    total,
    snapshot?.player_status as string | null | undefined,
    Boolean(match?.completed),
    sections,
    snapshot?.current_render as number | null | undefined,
  );
  return `${base} (${value}/${total}, ${percent}%)`;
};

// Build a Discord-markdown description from a revision delta.
// prevData is the full data snapshot from the previous revision (for "from" values).
// currentData is the full snapshot as of this revision, used to look up
// section_noun and current_render for formatting progress changes.
// sections is the game's (or bundle member's) own ordered section list, used to
// prefer a real section title over a generic "noun + number" label.
export function fmtDelta(
  delta: Record<string, unknown>,
  prev: Record<string, unknown> | null,
  currentData?: Record<string, unknown> | null,
  sections?: GameSection[] | null,
  enumLabels?: EnumFieldLabels,
): string {
  const lines: string[] = [];
  const hasCurrentSectionDelta = Object.prototype.hasOwnProperty.call(delta, "current_section");
  const oldCurrentSection = prev?.current_section ?? null;
  const newCurrentSection = delta.current_section ?? null;
  const sectionLineReportsWaitingContext = hasCurrentSectionDelta
    && prev?.section_style !== "nonlinear"
    && currentData?.section_style !== "nonlinear"
    && (!Object.is(oldCurrentSection, newCurrentSection) || oldCurrentSection !== null)
    && [
      currentSectionProgressLabel(oldCurrentSection, prev, sections),
      currentSectionProgressLabel(newCurrentSection, { ...prev, ...currentData, current_section: newCurrentSection }, sections),
    ].some((label) => label.includes("Available content: 100%"));
  for (const [f, newVal] of Object.entries(delta)) {
    if (SKIP_DELTA.has(f)) continue;
    // Special-case cover_image: just note whether it was added/updated/removed
    if (f === "cover_image") {
      const oldVal = prev?.[f] ?? null;
      if (!oldVal && newVal)       lines.push(`**Cover Image**: Added`);
      else if (oldVal && !newVal)  lines.push(`**Cover Image**: Removed`);
      else if (oldVal && newVal)   lines.push(`**Cover Image**: Updated`);
      continue;
    }
    // Special-case current_section: prefer the section's own title (e.g.
    // "The Arrival"); fall back to the game's section noun + number
    // (e.g. "Episode 1") when no matching section row exists. When the
    // game's total section count is known, append a "current/total (pct%)"
    // suffix so progress is visible without a separate delta line.
    if (f === "current_section") {
      if (prev?.section_style === "nonlinear" || currentData?.section_style === "nonlinear") continue;
      const hasPreviousSection = prev !== null && prev !== undefined
        && Object.prototype.hasOwnProperty.call(prev, f);
      const oldVal = hasPreviousSection ? prev[f] : null;
      if (hasPreviousSection) {
        if (Object.is(oldVal, newVal) && (oldVal === null || oldVal === undefined)) continue;
        const fromLabel = currentSectionProgressLabel(oldVal, prev, sections);
        const toLabel = currentSectionProgressLabel(newVal, { ...prev, ...currentData, current_section: newVal }, sections);
        if (fromLabel === toLabel) continue; // no-op write (e.g. re-saved unchanged)
        lines.push(`**Current Progress**: ${fromLabel} → ${toLabel}`);
      } else {
        lines.push(`**Current Progress**: ${currentSectionProgressLabel(newVal, currentData, sections)}`);
      }
      continue;
    }
    // current_render overrides the estimated fraction through the active
    // linear section. Announce only when the displayed whole-number percentage
    // changes; invalid, nonlinear, completed, waiting, and rounded no-ops stay
    // out of History and the shared feed.
    if (f === "current_render") {
      // A section advance already describes both snapshots in one line.
      if (Object.prototype.hasOwnProperty.call(delta, "current_section")) continue;
      if (currentData?.player_status === "completed" || currentData?.player_status === "waiting_for_update") continue;
      const before = currentProgressState(prev, sections);
      const after = currentProgressState(currentData, sections);
      if (!before || !after || before.percent === after.percent) continue;
      lines.push(`**Current Progress**: ${before.label} → ${after.label}`);
      continue;
    }
    const label  = FIELD_LABEL[f] ?? f;
    const oldVal = prev?.[f] ?? null;
    if (f === "player_status" && isPlanningStatusChange(oldVal, newVal)) continue;
    if (oldVal !== null && oldVal !== undefined) {
      const fromLabel = humanVal(f, oldVal, enumLabels);
      const toLabel   = humanVal(f, newVal, enumLabels);
      if (fromLabel === toLabel) continue; // no-op write (e.g. re-saved unchanged)
      lines.push(`**${label}**: ${fromLabel} → ${toLabel}`);
      if (f === "player_status" && newVal === "waiting_for_update"
        && !sectionLineReportsWaitingContext) {
        lines.push(`**Available Content**: 100% (${waitingStatusContext(currentData, sections)})`);
      }
    } else {
      lines.push(`**${label}**: ${humanVal(f, newVal, enumLabels)}`);
      if (f === "player_status" && newVal === "waiting_for_update"
        && !sectionLineReportsWaitingContext) {
        lines.push(`**Available Content**: 100% (${waitingStatusContext(currentData, sections)})`);
      }
    }
  }
  return lines.join("\n");
}

// Aggregate section-row counts for a game/bundle member at a point in time,
// used by fmtSectionCountDelta below.
export type SectionCountState = { total: number; completed: number };

// Describe a change to a game/bundle member's *section rows themselves*
// (count and, for nonlinear games, how many are marked completed) -- as
// opposed to fmtDelta's current_section handling above, which describes
// movement through an already-fixed linear section list. Returns "" when
// neither total nor completed count actually changed.
export function fmtSectionCountDelta(
  sectionStyle: string | null | undefined,
  noun: string,
  before: SectionCountState,
  after: SectionCountState,
): string {
  const nounPlural = pluralizeNoun(noun);
  if (sectionStyle === "nonlinear") {
    if (before.total === after.total && before.completed === after.completed) return "";
    const pctBefore = questProgressPercent(before.completed, before.total);
    const pctAfter  = questProgressPercent(after.completed, after.total);
    return `**${nounPlural}**: ${before.completed}/${before.total} (${pctBefore}%) → `
      + `${after.completed}/${after.total} (${pctAfter}%)`;
  }
  // Linear progress is driven by current_section and reported by fmtDelta;
  // section-row completion counts are progress only for nonlinear games.
  if (before.total === after.total) return "";
  return `**${nounPlural}**: ${before.total} → ${after.total}`;
}

// Build description for a newly added game (creation snapshot).
export function fmtNewGame(data: Record<string, unknown>, genres: string[], enumLabels?: EnumFieldLabels): string {
  const lines: string[] = [];
  const fields: [string, string][] = [
    ["release_year", "Year"],
    ["player_status", "Play Status"],
    ["game_status", "Release Status"],
    ["family_sharing", "Family Sharing"],
  ];
  for (const [f, label] of fields) {
    const v = data[f];
    if (v !== null && v !== undefined) lines.push(`**${label}**: ${humanVal(f, v, enumLabels)}`);
  }
  if (data.player_status === "waiting_for_update") {
    lines.push(`**Available Content**: 100% (${waitingStatusContext(data, null)})`);
  }
  if (genres.length) lines.push(`**Genres**: ${genres.join(", ")}`);
  return lines.join("\n");
}

// ─── Directus API helpers ────────────────────────────────────────────────────

export type Revision = {
  id: number;
  item: string;
  collection: string;
  data: Record<string, unknown> | null;
  /** Original sparse snapshot, retained when `data` is reconstructed. */
  sourceData?: Record<string, unknown> | null;
  delta: Record<string, unknown> | null;
  activity: { id?: number; action: string; timestamp: string } | null;
};

/** Rebuild sparse Directus revision snapshots from each item's prior snapshot and delta. */
export function reconstructRevisionSnapshots(
  revisions: Revision[],
  options: { ignoreUnanchoredTitleDeltas?: boolean } = {},
): Revision[] {
  const currentByRevision = new Map<number, Record<string, unknown>>();
  const currentByItem = new Map<string, Record<string, unknown>>();
  for (const revision of [...revisions].sort((left, right) => left.id - right.id)) {
    const item = String(revision.item);
    const previous = currentByItem.get(item) ?? {};
    const delta = { ...(revision.delta ?? {}) };
    if (options.ignoreUnanchoredTitleDeltas
      && revision.activity?.action !== "create"
      && typeof previous.title !== "string"
      && typeof revision.data?.title !== "string") {
      delete delta.title;
    }
    const current = { ...previous, ...(revision.data ?? {}), ...delta };
    currentByRevision.set(revision.id, current);
    currentByItem.set(item, current);
  }
  return revisions.map((revision) => ({
    ...revision,
    sourceData: revision.data,
    data: currentByRevision.get(revision.id) ?? revision.data,
  }));
}

export type Activity = {
  id: number;
  action: string;
  collection: string;
  item: string;
  timestamp: string;
};

// Fetch the most recent revisions for a collection (ordered by id DESC).
export async function fetchRevisions(collection: string, limit: number): Promise<Revision[]> {
  const qs = new URLSearchParams({
    "filter[collection][_eq]": collection,
    "sort": "-id",
    "limit": String(limit),
    "fields": "id,item,collection,delta,data,activity.id,activity.action,activity.timestamp",
  });
  const res = await directusFetchRaw<{ data: Revision[] }>(`/revisions?${qs.toString()}`);
  return res.data ?? [];
}

// Resolve each target revision's immediately preceding same-item snapshot from
// a collection-wide revision list, preserving the old API-query semantics
// without issuing one Directus request per feed entry.
export function previousRevisionDataMap(
  revisions: Revision[],
  targets: Revision[],
): Record<number, Record<string, unknown> | null> {
  const targetIds = new Set(targets.map((revision) => revision.id));
  const revisionsByItem = new Map<string, Revision[]>();

  for (const revision of revisions) {
    const itemRevisions = revisionsByItem.get(String(revision.item)) ?? [];
    itemRevisions.push(revision);
    revisionsByItem.set(String(revision.item), itemRevisions);
  }

  const result: Record<number, Record<string, unknown> | null> = Object.fromEntries(
    targets.map((revision) => [revision.id, null]),
  );
  for (const itemRevisions of revisionsByItem.values()) {
    itemRevisions.sort((left, right) => right.id - left.id);
    for (const [index, revision] of itemRevisions.entries()) {
      if (!targetIds.has(revision.id)) continue;
      result[revision.id] = itemRevisions[index + 1]?.data ?? null;
    }
  }
  return result;
}

// Fetch recent activities for a junction collection by one or more actions.
export async function fetchActivity(collection: string, actions: string | string[], limit: number): Promise<Activity[]> {
  const qs = new URLSearchParams({
    "filter[collection][_eq]": collection,
    "filter[action][_in]": Array.isArray(actions) ? actions.join(",") : actions,
    "sort": "-timestamp,-id",
    "limit": String(limit),
    "fields": "id,action,collection,item,timestamp",
  });
  const res = await directusFetchRaw<{ data: Activity[] }>(`/activity?${qs.toString()}`);
  return res.data ?? [];
}

// Batch-fetch items from any collection by ID, returning a map of id → item.
export async function fetchItemMap(collection: string, ids: number[], fields: string): Promise<Record<number, DirectusRecord>> {
  if (!ids.length) return {};
  const qs = new URLSearchParams({
    "filter[id][_in]": ids.join(","),
    "fields": fields,
    "limit": String(ids.length + 10),
  });
  const res = await directusFetchRaw<{ data: DirectusRecord[] }>(`/items/${collection}?${qs.toString()}`);
  return Object.fromEntries((res.data ?? []).map((x): [number, DirectusRecord] => [Number(x.id), x]));
}

// Keep large `_in` filters below proxy request-line limits while preserving a
// single id -> item map for callers.
export async function fetchItemMapBatched(
  collection: string,
  ids: number[],
  fields: string,
  batchSize = 100,
): Promise<Record<number, DirectusRecord>> {
  if (!ids.length) return {};
  const batches: number[][] = [];
  for (let index = 0; index < ids.length; index += batchSize) {
    batches.push(ids.slice(index, index + batchSize));
  }
  const results = await Promise.all(
    batches.map((batch) => fetchItemMap(collection, batch, fields)),
  );
  return Object.assign({}, ...results);
}

// Batch-fetch game_sections rows grouped by one of their foreign keys, for
// resolving current_section titles in fmtDelta. Fetches both FK fields
// regardless of which one is being grouped on: a games_id lookup also
// returns bundle-member-owned rows (every section row carries its parent
// game's games_id in addition to an optional bundle_member_id), and without
// bundle_member_id in the result, callers like directGameSections() can't
// filter those back out -- see site/src/pages/games/[slug].astro's own
// sections.bundle_member_id fetch for the query this mirrors.
async function fetchSectionsGroupedBy(
  fkField: "games_id" | "bundle_member_id",
  ids: number[],
): Promise<Record<number, GameSection[]>> {
  if (!ids.length) return {};
  const qs = new URLSearchParams({
    [`filter[${fkField}][_in]`]: ids.join(","),
    "fields": "id,number,title,completed,render_count,games_id,bundle_member_id",
    "limit": String(ids.length * 50 + 10),
  });
  const res = await directusFetchRaw<{ data: Record<string, unknown>[] }>(`/items/game_sections?${qs.toString()}`);
  const map: Record<number, GameSection[]> = {};
  for (const row of res.data ?? []) {
    const key = Number(row[fkField]);
    if (!key) continue;
    (map[key] ??= []).push({
      id: row.id as number,
      number: row.number as number,
      title: row.title as string,
      completed: row.completed as boolean | null | undefined,
      render_count: row.render_count as number | null | undefined,
      bundle_member_id: row.bundle_member_id as number | null | undefined,
    });
  }
  return map;
}

// Fetch each game's own (non-bundle-member) sections, keyed by game id.
export const fetchGameSectionsByGameIds = (gameIds: number[]): Promise<Record<number, GameSection[]>> =>
  fetchSectionsGroupedBy("games_id", gameIds);

// Fetch each included game's sections, keyed by game_bundle_members id.
export const fetchGameSectionsByBundleMemberIds = (memberIds: number[]): Promise<Record<number, GameSection[]>> =>
  fetchSectionsGroupedBy("bundle_member_id", memberIds);

// Fetch all current section rows in one collection-wide request. Revision
// snapshots omit parent FKs, so callers need live rows to resolve ownership;
// avoiding a giant `_in` query also prevents request-line limits at library scale.
export async function fetchAllGameSections(): Promise<GameSection[]> {
  const qs = new URLSearchParams({
    fields: "id,number,title,completed,render_count,games_id,bundle_member_id",
    limit: "-1",
  });
  const res = await directusFetchRaw<{ data: Record<string, unknown>[] }>(`/items/game_sections?${qs.toString()}`);
  return (res.data ?? []).map((row) => ({
    id: row.id as number,
    number: row.number as number,
    title: row.title as string,
    completed: row.completed as boolean | null | undefined,
    render_count: row.render_count as number | null | undefined,
    games_id: row.games_id as GameSection["games_id"],
    bundle_member_id: row.bundle_member_id as GameSection["bundle_member_id"],
  }));
}

type GenreJoinRow = { id?: number; games_id?: number; genres_id?: { name?: string } | null };

// Fetch current genre names for a game (for new-game entries).
export async function fetchGameGenres(gameId: number): Promise<string[]> {
  const qs = new URLSearchParams({
    "filter[games_id][_eq]": String(gameId),
    "fields": "genres_id.name",
    "limit": "50",
  });
  const res = await directusFetchRaw<{ data: GenreJoinRow[] }>(`/items/games_genres?${qs.toString()}`);
  return (res.data ?? [])
    .map((r) => r.genres_id?.name)
    .filter((name): name is string => Boolean(name));
}

// Batch variant of fetchGameGenres: fetch every games_genres row once and
// group genre names by games_id, for callers building per-game data for
// many games at once (e.g. games/[slug].astro's getStaticPaths) instead of
// issuing one filtered request per game.
export async function fetchAllGameGenreLinks(): Promise<Record<number, { id: number; name: string }[]>> {
  const qs = new URLSearchParams({
    "fields": "id,games_id,genres_id.name",
    "limit": "-1",
  });
  const res = await directusFetchRaw<{ data: (GenreJoinRow & { games_id?: number })[] }>(`/items/games_genres?${qs.toString()}`);
  const map: Record<number, { id: number; name: string }[]> = {};
  for (const row of res.data ?? []) {
    const gameId = Number(row.games_id);
    const id = Number(row.id);
    const name = row.genres_id?.name;
    if (!gameId || !id || !name) continue;
    (map[gameId] ??= []).push({ id, name });
  }
  return map;
}
