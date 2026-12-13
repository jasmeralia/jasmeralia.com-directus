import { directusFetchRaw, siteBaseUrl, type DirectusFile, type Game } from "./directus";
import { artFields, coverImage } from "./game-art";
import { directGameSections, type GameSection } from "./game-sections";
import { isGameNsfw, isTierBoardEntryNsfw, isTierListNsfw } from "./nsfw";
import {
  SKIP_DELTA,
  fetchActivity,
  fetchAllGameSections,
  fetchAllGameGenreLinks,
  fetchItemMap,
  fetchItemMapBatched,
  fetchRevisions,
  fmtDelta,
  fmtNewGame,
  previousRevisionDataMap,
  reconstructRevisionSnapshots,
  type Activity,
  type Revision,
} from "./changelog";
import {
  describeGenreAdded,
  describeLinkEvent,
  describeMemberEvent,
  describeReviewEvent,
  isCreateRevision,
  partitionGameGenres,
  bundleDelta,
} from "./game-events";
import {
  buildRowTimelinesByParent,
  describeSectionRun,
  groupSectionRuns,
  relationId,
  resolveRowParents,
  type SectionParent,
} from "./section-events";
import { describeMusicListEvent, describeMusicTrackRun, groupMusicTrackRuns } from "./music-events";

type DirectusRecord = Record<string, unknown>;

// ─── config ──────────────────────────────────────────────────────────────────

const siteBase = siteBaseUrl();

// How many recent revisions/activities to pull per collection
const LIMIT_GAMES       = 100;
const LIMIT_REVIEWS     = 50;
const LIMIT_TIER_LISTS  = 50;
const LIMIT_JUNCTIONS   = 300; // tier_list_games activities
const LIMIT_LINKS       = 400; // games_links activities (create + update)
const LIMIT_GENRES      = 300;
const LIMIT_BUNDLE_MEMBERS = 200;
// Keep the public feed compact while surfacing the latest game and content events.
const LIMIT_FEED_ENTRIES = 50;

// Game-related feed entries (direct game revisions, included-game revisions,
// download/walkthrough links, section-count changes) landing within this
// window of the first entry in a burst are merged into one feed item, so a
// flurry of edits to the same game reads as one Discord notification instead
// of several near-simultaneous ones. The window is anchored to the first
// entry in each burst, not a sliding per-gap window.
const GAME_CONSOLIDATION_WINDOW_MS = 30 * 60 * 1000;

const SKIP_FEED_DELTA = new Set([
  "gsl_average_playtime_minutes",
  "gsl_tags",
]);

const feedDelta = (delta: Record<string, unknown> | null): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(delta ?? {}).filter(
      ([field]) => !SKIP_DELTA.has(field) && !SKIP_FEED_DELTA.has(field),
    ),
  );

// ─── XML helpers ─────────────────────────────────────────────────────────────

const xmlEscape = (v: string) =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
   .replace(/"/g, "&quot;").replace(/'/g, "&apos;");

const asDate = (v: unknown): Date | null => {
  if (!v) return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};

const requireDate = (value: unknown, context: string): Date => {
  const date = asDate(value);
  if (!date) throw new Error(`Missing required timestamp for RSS GUID: ${context}`);
  return date;
};

const requireGuidPart = (value: unknown, context: string): string => {
  const part = value === null || value === undefined ? "" : String(value).trim();
  if (!part || part === "undefined") throw new Error(`Missing required RSS GUID value: ${context}`);
  return part;
};

const guidTimestamp = (date: Date, context: string): string => {
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid RSS GUID timestamp: ${context}`);
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
};

const rssGuid = (
  type: "game" | "review" | "tier-list",
  stableKey: unknown,
  event: string,
  date: Date,
  context: string,
): string => {
  const key = requireGuidPart(stableKey, `${context} stable key`);
  const eventKey = requireGuidPart(event, `${context} event`);
  return `${type}:${key}:${eventKey}:${guidTimestamp(date, context)}`;
};

const GUID_RE = /^(game|review|tier-list):[^:]+:[^:]+:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

const validateFeedEntries = (entries: Entry[]): void => {
  const seen = new Set<string>();
  for (const entry of entries) {
    if (entry.guid.includes("undefined")) {
      throw new Error(`Invalid RSS GUID contains undefined: ${entry.guid}`);
    }
    if (!GUID_RE.test(entry.guid)) {
      throw new Error(`Invalid RSS GUID format: ${entry.guid}`);
    }
    if (seen.has(entry.guid)) {
      throw new Error(`Duplicate RSS GUID: ${entry.guid}`);
    }
    seen.add(entry.guid);
    if (entry.guid.startsWith("tier-list:") && entry.imageUrl) {
      throw new Error(`Tier-list RSS item must not have an enclosure: ${entry.guid}`);
    }
  }
};

const imageMimeType = (url: string): string => {
  const l = url.toLowerCase();
  if (l.endsWith(".png"))  return "image/png";
  if (l.endsWith(".webp")) return "image/webp";
  if (l.endsWith(".gif"))  return "image/gif";
  if (l.endsWith(".avif")) return "image/avif";
  return "image/jpeg";
};

const mediaUrl = (file: unknown): string | null => {
  if (!file) return null;
  const id   = typeof file === "string" ? file : (file as DirectusFile)?.id;
  const disk = typeof file === "string" ? null  : ((file as DirectusFile)?.filename_disk ?? null);
  if (!id) return null;
  return `${siteBase}/media/${disk || id}`;
};

const itemXml = (e: {
  title: string; link: string; description: string;
  pubDate: Date; imageUrl?: string; guid: string;
}) => {
  const t = xmlEscape(e.title), l = xmlEscape(e.link);
  const d = xmlEscape(e.description), g = xmlEscape(e.guid);
  const img  = e.imageUrl ? xmlEscape(e.imageUrl) : "";
  const mime = img ? xmlEscape(imageMimeType(e.imageUrl!)) : "";
  return [
    "<item>",
    `<title>${t}</title>`,
    `<link>${l}</link>`,
    `<guid isPermaLink="false">${g}</guid>`,
    `<description>${d}</description>`,
    img ? `<enclosure url="${img}" type="${mime}" />` : "",
    `<pubDate>${e.pubDate.toUTCString()}</pubDate>`,
    "</item>",
  ].join("");
};

function synopsisEvent(rev: Revision, previousData: Record<string, unknown> | null): "added" | "updated" | null {
  if (!("synopsis" in (rev.delta ?? {}))) return null;
  const before = previousData?.synopsis;
  const after = rev.data?.synopsis;
  if (typeof after !== "string" || !after.trim()) return null;
  if (before === null || before === undefined) return "added";
  return before === after ? null : "updated";
}

function gameGuidEvent(rev: Revision, synopsisChange: "added" | "updated" | null): string {
  if (rev.activity?.action === "create") return "created";
  if (synopsisChange && Object.keys(feedDelta(rev.delta)).length === 0) {
    return `synopsis_${synopsisChange}`;
  }
  const changedFields = Object.keys(rev.delta ?? {}).filter(
    (field) => !SKIP_DELTA.has(field),
  );
  if (changedFields.length === 1 && changedFields[0] === "player_status") return "play_status";
  if (changedFields.length === 1 && changedFields[0] === "game_status") return "release_status";
  return "updated";
}

const fetchCreateActivity = (collection: string, limit: number) =>
  fetchActivity(collection, "create", limit);

function knownPlayerStatuses(revisions: Revision[]): Map<number, { previous: unknown; current: unknown }> {
  const latestByItem = new Map<string, unknown>();
  const result = new Map<number, { previous: unknown; current: unknown }>();
  for (const revision of [...revisions].sort((left, right) => left.id - right.id)) {
    const key = String(revision.item);
    const previous = latestByItem.get(key);
    const data = revision.data ?? {};
    const delta = revision.delta ?? {};
    const current = Object.prototype.hasOwnProperty.call(data, "player_status")
      ? data.player_status
      : Object.prototype.hasOwnProperty.call(delta, "player_status")
        ? delta.player_status
        : previous;
    result.set(revision.id, { previous, current });
    if (current !== undefined) latestByItem.set(key, current);
  }
  return result;
}

function isSilentCurrentRenderNoOp(
  delta: Record<string, unknown>,
  previous: Record<string, unknown> | null,
  current: Record<string, unknown> | null,
  sections: GameSection[] | null,
): boolean {
  const visibleDelta = Object.fromEntries(Object.entries(delta).filter(([field, value]) =>
    !previous || !Object.prototype.hasOwnProperty.call(previous, field) || previous[field] !== value,
  ));
  const fields = Object.keys(visibleDelta);
  return fields.length > 0
    && fields.every((field) => field === "current_render" || field === "current_section")
    && !fmtDelta(visibleDelta, previous, current, sections).trim();
}

// ─── entry types ─────────────────────────────────────────────────────────────

export type FeedEntry = {
  title: string;
  link: string;
  description: string;
  pubDate: Date;
  imageUrl?: string;
  guid: string;
  nsfw: boolean;
  completed: boolean;
};

export type UpdateTag = "added" | "updated" | "synopsis-added" | "synopsis-updated" | "tier-added" | "tier-updated" | "review";

export type SourceEntry = FeedEntry & {
  widget?: { tag: UpdateTag; subject: string };
  gameTitle?: string;
  parentGameTitle?: string;
  subjectTitle?: string;
  subjectId?: string;
  subjectSlug?: string;
  added?: boolean;
  currentCompleted?: boolean;
  completionSubject?: string;
  recovered?: boolean;
  activityOrder?: number;
  revisionOrder?: number;
};

type Entry = SourceEntry;

const eventOrder = (entry: Entry): number => entry.activityOrder ?? entry.revisionOrder ?? Number.MIN_SAFE_INTEGER;

function gameFeedNsfw(
  gameItem: DirectusRecord | null,
  data: Record<string, unknown>,
  unknownIsNsfw = false,
): boolean {
  const hasKnownRating = (record: Record<string, unknown>): boolean => {
    const genres = record.genres;
    return typeof record.nsfw === "boolean"
      && Array.isArray(genres)
      && genres.every((genre) => typeof (genre as { genres_id?: { nsfw?: unknown } } | null)?.genres_id?.nsfw === "boolean");
  };
  if (gameItem && isGameNsfw(gameItem)) return true;
  if (isGameNsfw(data)) return true;
  if (gameItem && hasKnownRating(gameItem)) return false;
  if (hasKnownRating(data)) return false;
  return unknownIsNsfw;
}

// ─── entry builders ───────────────────────────────────────────────────────────

function buildGameEntry(
  rev: Revision,
  prevData: Record<string, unknown> | null,
  genres: string[],
  gameItem: DirectusRecord | null,
  sections: GameSection[] | null,
  knownStatuses: { previous: unknown; current: unknown },
): Entry | null {
  const data = { ...(prevData ?? {}), ...(rev.data ?? {}), ...(rev.delta ?? {}) };
  const isCreate = isCreateRevision(rev, false);
  const unanchoredTitleDelta = !isCreate
    && Object.prototype.hasOwnProperty.call(rev.delta ?? {}, "title")
    && typeof prevData?.title !== "string"
    && typeof rev.sourceData?.title !== "string";
  const knownTitle = unanchoredTitleDelta
    ? prevData?.title ?? gameItem?.title
    : rev.data?.title ?? prevData?.title ?? gameItem?.title;
  if (typeof knownTitle !== "string" || !knownTitle) return null;
  data.title = knownTitle;
  const eventDelta = feedDelta(rev.delta);
  if (unanchoredTitleDelta) delete eventDelta.title;
  const date = requireDate(rev.activity?.timestamp, `game revision ${rev.id}`);
  const previousSnapshot = prevData ? { ...prevData } : null;
  if (knownStatuses.current !== undefined) data.player_status = knownStatuses.current;
  if (previousSnapshot && knownStatuses.previous !== undefined) {
    previousSnapshot.player_status = knownStatuses.previous;
  }

  // Keep feed creation limited to explicit create revisions so old games are not re-announced.
  const slug     = requireGuidPart(gameItem?.slug ?? data.slug ?? rev.item, `game revision ${rev.id} slug`);
  const link     = `${siteBase}/games/${slug}/index.html`;
  const imgUrl   = mediaUrl(coverImage(gameItem) ?? data.cover_image) ?? undefined;

  if (isCreate) {
    return {
      title: `Game Added: ${data.title}`,
      gameTitle: String(data.title),
      parentGameTitle: String(data.title),
      subjectTitle: String(data.title),
      subjectId: `game:${rev.item}`,
      subjectSlug: slug,
      added: true,
      widget: { tag: "added", subject: String(data.title) },
      link,
      description: fmtNewGame(data, genres),
      pubDate: date,
      imageUrl: imgUrl,
      guid: rssGuid("game", slug, "created", date, `game revision ${rev.id}`),
      nsfw: gameFeedNsfw(gameItem, data, rev.sourceData === null),
      completed: false,
      activityOrder: rev.activity?.id,
      revisionOrder: rev.id,
    };
  }

  const synopsisChange = synopsisEvent(rev, previousSnapshot);
  const descParts = [fmtDelta(eventDelta, previousSnapshot, data, sections)];
  if (synopsisChange) descParts.push(`**Synopsis**: ${synopsisChange === "added" ? "Added" : "Updated"}`);
  const desc = descParts.filter(Boolean).join("\n");
  if (!desc.trim()) return null; // only skipped fields changed (e.g. just date_updated)

  const synopsisWidgetTag = synopsisChange ? `synopsis-${synopsisChange}` as const : null;
  return {
    title: synopsisChange && Object.keys(eventDelta).length === 0
      ? `Synopsis ${synopsisChange === "added" ? "Added" : "Updated"}: ${data.title}`
      : `Game Updated: ${data.title}`,
    gameTitle: String(data.title),
    parentGameTitle: String(data.title),
    subjectTitle: String(data.title),
    subjectId: `game:${rev.item}`,
    subjectSlug: slug,
    widget: { tag: synopsisWidgetTag ?? "updated", subject: String(data.title) },
    link,
    description: desc,
    pubDate: date,
    imageUrl: imgUrl,
    guid: rssGuid("game", slug, gameGuidEvent(rev, synopsisChange), date, `game revision ${rev.id}`),
    nsfw: gameFeedNsfw(gameItem, data, rev.sourceData === null),
    completed: typeof knownStatuses.previous === "string"
      && knownStatuses.previous !== "completed"
      && rev.delta?.player_status === "completed"
      && knownStatuses.current === "completed",
    currentCompleted: knownStatuses.current === "completed",
    completionSubject: `game:${rev.item}`,
    recovered: rev.sourceData === null,
    activityOrder: rev.activity?.id,
    revisionOrder: rev.id,
  };
}

function buildReviewEntry(
  rev: Revision,
  previousData: Record<string, unknown> | null,
  reviewItem: DirectusRecord | null, // live-fetched with game expanded
): Entry | null {
  const data = rev.data;
  const date = requireDate(rev.activity?.timestamp, `review revision ${rev.id}`);
  if (!data?.title) return null;
  const slug   = requireGuidPart(reviewItem?.slug ?? data.slug ?? rev.item, `review revision ${rev.id} slug`);
  const link   = `${siteBase}/reviews/${slug}/index.html`;
  const reviewGame = reviewItem?.game as DirectusRecord | undefined;
  const imgUrl = mediaUrl(coverImage(reviewGame)) ?? undefined;
  const reviewGameTitle = reviewGame?.title ? String(reviewGame.title) : undefined;
  const event = describeReviewEvent({
    revision: rev,
    previousData,
    includeGame: true,
    gameTitle: reviewGameTitle,
  });
  if (!event) return null;

  if (event.type === "review_published") {
    return {
      title: `${event.title}: ${event.subject}`,
      widget: { tag: "review", subject: String(event.subject) },
      link,
      description: event.body,
      pubDate: date,
      imageUrl: imgUrl,
      guid: rssGuid("review", slug, "published", date, `review revision ${rev.id}`),
      nsfw: isGameNsfw(reviewGame ?? {}),
      completed: false,
      activityOrder: rev.activity?.id,
      revisionOrder: rev.id,
    };
  }

  return {
    title: `${event.title}: ${event.subject}`,
    link,
    description: event.body,
    pubDate: date,
    imageUrl: imgUrl,
    guid: rssGuid("review", slug, "updated", date, `review revision ${rev.id}`),
    nsfw: isGameNsfw(reviewGame ?? {}),
    completed: false,
    activityOrder: rev.activity?.id,
    revisionOrder: rev.id,
  };
}

function buildTierListEntry(rev: Revision, tierListItem: DirectusRecord | null): Entry | null {
  const data = rev.data;
  const date = requireDate(rev.activity?.timestamp, `tier list revision ${rev.id}`);
  if (!data?.title) return null;

  const isCreate    = rev.activity?.action === "create";
  const isPublished = rev.delta?.status === "published";
  const slug        = requireGuidPart(data.slug ?? rev.item, `tier list revision ${rev.id} slug`);
  const link        = `${siteBase}/tiers/${slug}/index.html`;

  if (isCreate || isPublished) {
    const lines = [`**Title**: ${data.title}`];
    if (data.description) lines.push(`**Description**: ${data.description}`);
    return {
      title: `Tier List Published: ${data.title}`,
      widget: { tag: "tier-added", subject: String(data.title) },
      link,
      description: lines.join("\n"),
      pubDate: date,
      guid: rssGuid("tier-list", slug, "published", date, `tier list revision ${rev.id}`),
      nsfw: isTierListNsfw(tierListItem ?? data),
      completed: false,
      activityOrder: rev.activity?.id,
      revisionOrder: rev.id,
    };
  }

  const desc = fmtDelta(rev.delta ?? {}, null);
  if (!desc.trim()) return null;

  return {
    title: `Tier List Updated: ${data.title}`,
    link,
    description: desc,
    pubDate: date,
    guid: rssGuid("tier-list", slug, "updated", date, `tier list revision ${rev.id}`),
    nsfw: isTierListNsfw(tierListItem ?? data),
    completed: false,
    activityOrder: rev.activity?.id,
    revisionOrder: rev.id,
  };
}

// Build one or more entries for a batch of tier_list_games additions to the same
// tier list within the same minute. Batching avoids flooding Discord when a tier
// list is first populated with many games at once.
function buildTierListGameEntries(
  batch: Activity[],
  tlgMap: Record<number, DirectusRecord>, // id → {game_id, tier_list_id, rating}
  gameMap: Record<number, DirectusRecord>,
  tierListMap: Record<number, DirectusRecord>,
): Entry[] {
  const resolved = batch
    .map((act) => {
      const tlg      = tlgMap[Number(act.item)];
      const game     = gameMap[Number(tlg?.game_id)];
      const tierList = tierListMap[Number(tlg?.tier_list_id)];
      if (!tlg || !game || !tierList) return null;
      return { act, game, tierList, rating: tlg.rating as string };
    })
    .filter(Boolean) as { act: Activity; game: DirectusRecord; tierList: DirectusRecord; rating: string }[];

  if (!resolved.length) return [];

  const date     = requireDate(resolved[0].act.timestamp, `tier list game activity ${resolved[0].act.id}`);
  const tierList = resolved[0].tierList;
  const tierSlug = requireGuidPart(tierList?.slug ?? tierList?.id, `tier list game activity ${resolved[0].act.id} tier list slug`);
  const link     = `${siteBase}/tiers/${tierSlug}/index.html`;

  if (resolved.length === 1) {
    const { game, rating } = resolved[0];
    return [{
      title: `Game Added to Tier List: ${game.title}`,
      widget: { tag: "tier-updated", subject: String(tierList.title) },
      link,
      description: `**${game.title}** added to **${tierList.title}** -- tier **${rating}**`,
      pubDate: date,
      guid: rssGuid("tier-list", tierSlug, "game_added", date, `tier list game activity ${resolved[0].act.id}`),
      nsfw: isTierBoardEntryNsfw(game, tierList),
      completed: false,
      activityOrder: resolved[0].act.id,
    }];
  }

  // Multiple games added at once
  const lines = resolved.map(({ game, rating }) => `**${rating}**: ${game.title}`);
  return [{
    title: `Games Added to Tier List: ${tierList.title}`,
    widget: { tag: "tier-updated", subject: String(tierList.title) },
    link,
    description: lines.join("\n"),
    pubDate: date,
    guid: rssGuid("tier-list", tierSlug, "games_added", date, `tier list game activity batch ${tierList.id}`),
    nsfw: isTierListNsfw(tierList) || resolved.some(({ game }) => isGameNsfw(game)),
    completed: false,
    activityOrder: Math.max(...resolved.map(({ act }) => act.id)),
  }];
}

function buildGameLinkEntry(
  act: Activity,
  glinkItem: DirectusRecord | null,
  gameItem: DirectusRecord | null,
  revision: Revision | null,
  previousData: Record<string, unknown> | null,
): Entry | null {
  if (!glinkItem || !gameItem) return null;
  const date = requireDate(act.timestamp, `games_link activity ${act.id}`);
  const slug = requireGuidPart(gameItem.slug, `games_link activity ${act.id} game slug`);
  const link = `${siteBase}/games/${slug}/index.html`;
  const imgUrl = mediaUrl(coverImage(gameItem)) ?? undefined;
  const kind: string = String(glinkItem.kind ?? "download");
  const event = describeLinkEvent({
    action: act.action,
    link: glinkItem as { url?: string; kind?: string },
    revision,
    previousData,
  });
  if (!event) return null;
  return {
    title: `${event.title}: ${gameItem.title}`,
    gameTitle: String(gameItem.title),
    parentGameTitle: String(gameItem.title),
    widget: { tag: "updated", subject: String(gameItem.title) },
    subjectTitle: String(gameItem.title),
    subjectId: `game:${gameItem.id}`,
    subjectSlug: String(gameItem.slug),
    link,
    description: event.body,
    pubDate: date,
    imageUrl: imgUrl,
    guid: rssGuid("game", slug, `link_${act.action}_${kind}_${act.id}`, date, `games_link activity ${act.id}`),
    nsfw: isGameNsfw(gameItem),
    completed: false,
    activityOrder: act.id,
    revisionOrder: revision?.id,
  };
}

// ─── cross-type consolidation ───────────────────────────────────────────────

function mergeGameSession(session: Entry[]): Entry {
  const last = session[session.length - 1];
  const addedEntry = session.find((entry) => entry.added);
  const parentGameTitle = session.find((entry) => entry.parentGameTitle)?.parentGameTitle
    ?? session.find((entry) => entry.gameTitle)?.gameTitle
    ?? "Untitled";
  const subjects = new Set(session.map((entry) => entry.subjectId ?? entry.subjectTitle ?? entry.gameTitle ?? parentGameTitle));
  const mixedSubjects = subjects.size > 1;
  const gameTitle = mixedSubjects ? parentGameTitle : last.gameTitle ?? parentGameTitle;
  const title = addedEntry ? `Game Added: ${addedEntry.gameTitle ?? gameTitle}` : `Game Updated: ${gameTitle}`;
  const subjectNameIds = new Map<string, Set<string>>();
  for (const entry of session) {
    const kind = entry.subjectId?.startsWith("member:") ? "included game" : "parent game";
    const key = `${kind}:${entry.subjectTitle ?? entry.gameTitle ?? gameTitle}`;
    const ids = subjectNameIds.get(key) ?? new Set<string>();
    if (entry.subjectId) ids.add(entry.subjectId);
    subjectNameIds.set(key, ids);
  }
  const subjectLabel = (entry: Entry): string => {
    const kind = entry.subjectId?.startsWith("member:") ? "Included game" : "Parent game";
    const name = entry.subjectTitle ?? entry.gameTitle ?? gameTitle;
    const key = `${kind.toLowerCase()}:${name}`;
    const suffix = (subjectNameIds.get(key)?.size ?? 0) > 1 ? entry.subjectSlug : undefined;
    return `${kind}: ${name}${suffix ? ` (${suffix})` : ""}`;
  };
  const description = session
    .map((entry) => mixedSubjects
      ? `**${subjectLabel(entry)}**: ${entry.description}`
      : entry.description)
    .filter((text) => text.trim().length > 0)
    .join("\n\n");
  const imageUrl = session.map((entry) => entry.imageUrl).find(Boolean);
  const addedWidgetEntry = session.find((entry) => entry.widget?.tag === "added");
  const synopsisWidgetEntry = [...session].reverse().find((entry) =>
    entry.widget?.tag === "synopsis-added" || entry.widget?.tag === "synopsis-updated",
  );
  const widgetEntry = addedWidgetEntry ?? synopsisWidgetEntry ?? [...session].reverse().find((entry) => entry.widget);
  const slug = requireGuidPart(last.guid.split(":")[1], "consolidated session slug");
  const anchorMs = session[0].pubDate.getTime();
  const latestCompletionBySubject = new Map<string, boolean>();
  for (const entry of session) {
    if (entry.completionSubject && entry.currentCompleted !== undefined) {
      latestCompletionBySubject.set(entry.completionSubject, entry.currentCompleted);
    }
  }
  const completedSubjects = new Set(session
    .filter((entry) => entry.completed && entry.completionSubject)
    .map((entry) => entry.completionSubject!));
  return {
    title,
    gameTitle,
    added: Boolean(addedEntry),
    ...(widgetEntry?.widget
      ? { widget: {
        tag: addedEntry ? "added" : synopsisWidgetEntry?.widget?.tag ?? "updated",
        subject: mixedSubjects
          ? parentGameTitle
          : addedWidgetEntry?.widget?.subject ?? widgetEntry.widget.subject,
      } as const }
      : {}),
    link: last.link,
    description,
    pubDate: last.pubDate,
    imageUrl,
    guid: session.some((entry) => entry.recovered)
      ? legacyGameSessionGuid(session.filter((entry) => !entry.recovered), last)
      : rssGuid("game", slug, `consolidated_${anchorMs}`, last.pubDate, "consolidated session"),
    activityOrder: Math.max(...session.map((entry) => entry.activityOrder ?? Number.MIN_SAFE_INTEGER)),
    revisionOrder: Math.max(...session.map((entry) => entry.revisionOrder ?? Number.MIN_SAFE_INTEGER)),
    nsfw: session.some((entry) => entry.nsfw),
    // Track each direct game/member independently. A later edit to another
    // subject cannot erase a completion, while a revert for that subject can.
    completed: [...completedSubjects].some((subject) => latestCompletionBySubject.get(subject) === true),
  };
}

function legacyGameSessionGuid(legacyEntries: Entry[], fallback: Entry): string {
  if (legacyEntries.length === 1) return legacyEntries[0].guid;
  if (legacyEntries.length > 1) {
    const ordered = [...legacyEntries].sort((a, b) => a.pubDate.getTime() - b.pubDate.getTime()
      || eventOrder(a) - eventOrder(b)
      || a.guid.localeCompare(b.guid));
    const anchorMs = ordered[0].pubDate.getTime();
    return rssGuid(
      "game",
      requireGuidPart(fallback.guid.split(":")[1], "consolidated session slug"),
      `consolidated_${anchorMs}`,
      ordered.at(-1)!.pubDate,
      "legacy consolidated session",
    );
  }
  return fallback.guid;
}

// Merge same-game entries emitted within GAME_CONSOLIDATION_WINDOW_MS of each
// other into one feed item. Only "game:"-guid entries participate (direct
// games, included/bundle-member games, download/walkthrough links, and
// section-count changes all resolve to the same game page); reviews and tier
// lists pass through untouched.
function consolidateGameEntries(entries: Entry[]): Entry[] {
  const byGame = new Map<string, Entry[]>();
  const others: Entry[] = [];
  for (const entry of entries) {
    const [type, key] = entry.guid.split(":");
    if (type !== "game") {
      others.push(entry);
      continue;
    }
    const groupKey = `${type}:${key}`;
    const group = byGame.get(groupKey) ?? [];
    group.push(entry);
    byGame.set(groupKey, group);
  }

  const merged: Entry[] = [];
  for (const group of byGame.values()) {
    group.sort((a, b) => a.pubDate.getTime() - b.pubDate.getTime()
      || eventOrder(a) - eventOrder(b)
      || a.guid.localeCompare(b.guid));
    let session: Entry[] = [];
    let anchor = 0;
    const flush = () => {
      if (!session.length) return;
      merged.push(session.length === 1 ? session[0] : mergeGameSession(session));
      session = [];
    };
    for (const entry of group) {
      if (session.length && entry.pubDate.getTime() - anchor > GAME_CONSOLIDATION_WINDOW_MS) {
        flush();
      }
      if (!session.length) anchor = entry.pubDate.getTime();
      session.push(entry);
    }
    flush();
  }
  return [...others, ...merged];
}

function buildBundleMemberEntry(
  rev: Revision,
  previousData: Record<string, unknown> | null,
  memberItem: DirectusRecord | null,
  gameItem: DirectusRecord | null,
  sections: GameSection[] | null,
  knownStatuses: { previous: unknown; current: unknown },
): Entry | null {
  if (!gameItem) return null;
  // Keep feed creation limited to explicit create revisions so old members are not presented as new.
  const isCreate = isCreateRevision(rev, false);
  // Live member data supplies stable display metadata (title/parent), while
  // event values and progress must come from the revision's point-in-time snapshot.
  const previousSnapshot = previousData ? { ...previousData } : null;
  if (previousSnapshot && knownStatuses.previous !== undefined) {
    previousSnapshot.player_status = knownStatuses.previous;
  }
  const data = {
    ...(previousSnapshot ?? {}),
    ...(rev.data ?? {}),
    ...(rev.delta ?? {}),
  };
  if (knownStatuses.current !== undefined) data.player_status = knownStatuses.current;
  const memberDelta = bundleDelta(rev.delta ?? null);
  const unanchoredTitleDelta = !isCreate
    && Object.prototype.hasOwnProperty.call(memberDelta, "title")
    && typeof previousSnapshot?.title !== "string"
    && typeof rev.sourceData?.title !== "string";
  if (unanchoredTitleDelta) delete memberDelta.title;
  const normalizedRevision = { ...rev, data, delta: memberDelta };
  const displayData = memberItem ?? data;
  const memberId = Number(rev.item);
  const knownTitle = unanchoredTitleDelta
    ? memberItem?.title ?? previousSnapshot?.title
    : memberItem?.title ?? rev.data?.title ?? previousSnapshot?.title;
  if (typeof knownTitle !== "string" || !knownTitle) return null;
  data.title = knownTitle;
  const title = knownTitle;
  const date = requireDate(
    rev.activity?.timestamp,
    `game_bundle_members revision ${rev.id}`,
  );
  const gameSlug = requireGuidPart(
    gameItem.slug,
    `game_bundle_members revision ${rev.id} parent slug`,
  );
  const action = rev.activity?.action;
  const isDelete = action === "delete";
  const activityId = rev.activity?.id ?? rev.id;
  const eventKey = isCreate
    ? `member_created_${memberId}_${rev.id}`
    : isDelete
      ? `member_removed_${memberId}_${activityId}`
      : `member_updated_${memberId}_${rev.id}`;
  const actionLabel = isCreate ? "Added" : isDelete ? "Removed" : "Updated";
  const event = describeMemberEvent({
    revision: normalizedRevision,
    previousData: previousSnapshot,
    sections,
    isCreate,
    isDelete,
  });
  if (!event) return null;
  return {
    title: `Included Game ${actionLabel} - ${title}`,
    gameTitle: title,
    parentGameTitle: String(gameItem.title),
    subjectTitle: title,
    subjectId: `member:${memberId}`,
    subjectSlug: typeof displayData.slug === "string" ? displayData.slug : undefined,
    widget: {
      tag: isCreate ? "added" : "updated",
      subject: `${gameItem.title}: ${title}`,
    },
    link: `${siteBase}/games/${gameSlug}/index.html`,
    description: event.body,
    pubDate: date,
    imageUrl: mediaUrl(coverImage(gameItem)) ?? undefined,
    guid: rssGuid(
      "game",
      gameSlug,
      eventKey,
      date,
      `game_bundle_members revision ${rev.id}`,
    ),
    nsfw: gameFeedNsfw(gameItem, {}, rev.sourceData === null),
    completed: !isDelete
      && typeof knownStatuses.previous === "string"
      && knownStatuses.previous !== "completed"
      && rev.delta?.player_status === "completed"
      && knownStatuses.current === "completed",
    currentCompleted: !isDelete && knownStatuses.current === "completed",
    completionSubject: `member:${memberId}`,
    recovered: rev.sourceData === null,
    activityOrder: rev.activity?.id,
    revisionOrder: rev.id,
  };
}

// ─── main handler ─────────────────────────────────────────────────────────────

export async function buildSourceEntries(): Promise<SourceEntry[]> {
  // 1. Fetch all revision/activity streams + move log in parallel
  const [
    allGameRevs,
    reviewRevs,
    tierListRevs,
    allBundleMemberRevs,
    tlgActs,
    glinkActs,
    allSectionRevs,
    allMusicListRevs,
    allMusicTrackRevs,
    allLinkRevs,
    genreActs,
    allGenreLinks,
    allLiveSections,
  ] = await Promise.all([
    fetchRevisions("games",       -1),
    fetchRevisions("reviews",     LIMIT_REVIEWS),
    fetchRevisions("tier_lists",  LIMIT_TIER_LISTS),
    fetchRevisions("game_bundle_members", -1),
    fetchCreateActivity("tier_list_games", LIMIT_JUNCTIONS),
    fetchActivity("games_links", ["create", "update"], LIMIT_LINKS),
    fetchRevisions("game_sections", -1),
    fetchRevisions("games_music_lists", -1),
    fetchRevisions("games_tracks", -1),
    fetchRevisions("games_links", -1),
    fetchCreateActivity("games_genres", LIMIT_GENRES),
    fetchAllGameGenreLinks(),
    fetchAllGameSections(),
  ]);
  const gameRevisions = reconstructRevisionSnapshots(allGameRevs, { ignoreUnanchoredTitleDeltas: true });
  const memberRevisions = reconstructRevisionSnapshots(allBundleMemberRevs, { ignoreUnanchoredTitleDeltas: true });
  // Keep the existing 100-revision window unchanged for ordinary game events,
  // while allowing a separate recent window for Steam synopsis announcements.
  // This preserves already-published legacy GUIDs during bulk synopsis writes.
  // Keep allGameRevs intact for previous-value lookup, including skipped snapshots.
  const synopsisRevs = gameRevisions.filter((revision) =>
    "synopsis" in (revision.delta ?? {}) && revision.data?.synopsis_source === "steam",
  ).slice(0, LIMIT_FEED_ENTRIES);
  const standardGameRevs = gameRevisions.filter((revision) => {
    const delta = revision.delta ?? {};
    const synopsisOnly = ("synopsis" in delta || "synopsis_source" in delta)
      && Object.keys(feedDelta(delta)).length === 0;
    return isCreateRevision(revision, false) || !synopsisOnly;
  });
  const bundleMemberRevs = memberRevisions;
  const gamePrevMap = previousRevisionDataMap(
    gameRevisions,
    gameRevisions.filter((revision) => revision.activity?.action === "update"),
  );
  const bundleMemberPrevMap = previousRevisionDataMap(
    memberRevisions,
    memberRevisions.filter((revision) => revision.activity?.action === "update"),
  );

  const gameSectionsMap: Record<number, GameSection[]> = {};
  const bundleMemberSectionsMap: Record<number, GameSection[]> = {};
  const liveSectionParents = new Map<number, SectionParent>();
  const liveSectionMemberIds = new Set<number>();
  for (const row of allLiveSections) {
    const gameId = relationId(row.games_id);
    const memberId = relationId(row.bundle_member_id);
    if (gameId) (gameSectionsMap[gameId] ??= []).push(row);
    if (memberId) {
      liveSectionMemberIds.add(memberId);
      (bundleMemberSectionsMap[memberId] ??= []).push(row);
      if (row.id !== undefined) liveSectionParents.set(row.id, { kind: "bundle_member", id: memberId });
    } else if (gameId && row.id !== undefined) {
      liveSectionParents.set(row.id, { kind: "game", id: gameId });
    }
  }

  // Silent progress-only writes remain in the reconstructed streams for sparse
  // snapshot lookup, but don't consume the visible event windows.
  const standardWindowCandidates = standardGameRevs.filter((revision) => {
    if (isCreateRevision(revision, false)) return true;
    const gameId = Number(revision.item);
    return !isSilentCurrentRenderNoOp(
      feedDelta(revision.delta), gamePrevMap[revision.id] ?? null, revision.data ?? null,
      directGameSections(gameSectionsMap[gameId]),
    );
  }).sort((left, right) => right.id - left.id).slice(0, LIMIT_GAMES);
  const selectedStandardIds = new Set(standardWindowCandidates.map(({ id }) => id));
  const gameRevs = [...standardWindowCandidates, ...synopsisRevs.filter(({ id }) => !selectedStandardIds.has(id))]
    .sort((left, right) => right.id - left.id);
  const bundleMemberWindowCandidates = bundleMemberRevs.filter((revision) =>
    isCreateRevision(revision, false) || !isSilentCurrentRenderNoOp(
      bundleDelta(revision.delta ?? null),
      bundleDelta(bundleMemberPrevMap[revision.id] ?? null),
      revision.data ?? null,
      bundleMemberSectionsMap[Number(revision.item)] ?? null,
    )
  ).sort((left, right) => right.id - left.id).slice(0, LIMIT_BUNDLE_MEMBERS);

  // Revisions may carry parent relations; use those where present to seed the
  // batch lookups, then fill gaps from live section rows after fetching them.
  const revisionSectionRowParents = resolveRowParents(allSectionRevs);
  const revisionSectionRuns = groupSectionRuns(allSectionRevs, revisionSectionRowParents);
  const sectionGameIds = new Set<number>(
    revisionSectionRuns.filter((run) => run.parent.kind === "game").map((run) => run.parent.id),
  );
  const sectionBundleMemberIds = new Set<number>(
    revisionSectionRuns.filter((run) => run.parent.kind === "bundle_member").map((run) => run.parent.id),
  );

  // 2. Resolve IDs needed for batch lookups

  // tier_list_games: fetch the actual records (for additions)
  const tlgItemIds   = tlgActs.map((a) => Number(a.item));
  const glinkItemIds = glinkActs.map((a) => Number(a.item));
  const reviewItemIds = reviewRevs.map((r) => Number(r.item));
  const gameRevisionIds = gameRevs.map((r) => Number(r.item));
  const bundleMemberItemIds = Array.from(new Set([
    ...bundleMemberWindowCandidates.map((r) => Number(r.item)),
    ...sectionBundleMemberIds,
  ]));
  const tierListRevisionIds = tierListRevs.map((revision) => Number(revision.item));
  const musicListIds = new Set<number>([
    ...allMusicListRevs.map((revision) => Number(revision.item)),
    ...allMusicTrackRevs.map((revision) => relationId(revision.data?.games_music_lists_id) ?? -1),
  ].filter((id) => id > 0));
  const genreLinksById = new Map<number, { gameId: number; id: number; name: string }>();
  for (const [gameIdText, links] of Object.entries(allGenreLinks)) {
    for (const genreLink of links) {
      genreLinksById.set(genreLink.id, { gameId: Number(gameIdText), ...genreLink });
    }
  }
  const genrePartitions = new Map<number, ReturnType<typeof partitionGameGenres>>();
  const genrePartitionForGame = (gameId: number) => {
    const cached = genrePartitions.get(gameId);
    if (cached) return cached;
    const itemRevisions = gameRevisions.filter((revision) => Number(revision.item) === gameId);
    const firstRevision = itemRevisions.reduce<Revision | null>(
      (smallest, revision) => !smallest || revision.id < smallest.id ? revision : smallest,
      null,
    );
    const createdAtValue = firstRevision?.activity?.timestamp;
    const activities = genreActs.filter((activity) =>
      genreLinksById.get(Number(activity.item))?.gameId === gameId,
    );
    const partition = partitionGameGenres({
      genreLinks: allGenreLinks[gameId] ?? [],
      activities,
      createdAt: createdAtValue ? asDate(createdAtValue) : null,
    });
    genrePartitions.set(gameId, partition);
    return partition;
  };

  const [tlgItemMap, glinkItemMap, reviewItemMap, bundleMemberItemMap, musicListItemMap] = await Promise.all([
    fetchItemMap("tier_list_games", tlgItemIds, "id,game_id,tier_list_id,rating"),
    fetchItemMap("games_links",     glinkItemIds, "id,games_id,url,kind"),
    fetchItemMap("reviews", reviewItemIds,
      `id,title,slug,status,rating,published_at,game.id,game.title,${artFields("game.").join(",")},game.nsfw,game.genres.genres_id.nsfw`),
    fetchItemMapBatched(
      "game_bundle_members",
      bundleMemberItemIds,
      "id,games_id,slug,title,player_status,section_data_status,section_noun,current_section",
    ),
    fetchItemMap("games_music_lists", Array.from(musicListIds), "id,games_id,title,sort,description,url"),
  ]);

  // Directus revision snapshots omit parent foreign keys. Resolve ownership
  // from a collection-wide live-row fetch, independent of game/member revision
  // windows, and collect the full section lists needed for before/after counts.
  const missingSectionMemberIds = Array.from(liveSectionMemberIds)
    .filter((memberId) => !bundleMemberItemMap[memberId]);
  if (missingSectionMemberIds.length) {
    Object.assign(bundleMemberItemMap, await fetchItemMapBatched(
      "game_bundle_members",
      missingSectionMemberIds,
      "id,games_id,slug,title,player_status,section_data_status,section_noun,current_section",
    ));
  }
  const sectionParentGameIds = new Set<number>();
  for (const parent of liveSectionParents.values()) {
    const gameId = parent.kind === "game"
      ? parent.id
      : relationId(bundleMemberItemMap[parent.id]?.games_id);
    if (gameId) sectionParentGameIds.add(gameId);
  }

  // Collect game IDs and tier_list IDs from tier additions
  const tierListIdsForAdd = new Set<number>(tierListRevisionIds);
  const gameIdsForTiers   = new Set<number>();
  for (const tlg of Object.values(tlgItemMap)) {
    if (tlg.tier_list_id) tierListIdsForAdd.add(Number(tlg.tier_list_id));
    if (tlg.game_id)      gameIdsForTiers.add(Number(tlg.game_id));
  }

  // Collect game IDs referenced by games_links activities
  const gameIdsForLinks = new Set<number>();
  for (const glink of Object.values(glinkItemMap)) {
    if (glink.games_id) gameIdsForLinks.add(Number(glink.games_id));
  }
  const gameIdsForGenres = new Set<number>();
  for (const activity of genreActs) {
    const genreLink = genreLinksById.get(Number(activity.item));
    if (genreLink) gameIdsForGenres.add(genreLink.gameId);
  }
  const gameIdsForMusic = new Set<number>();
  for (const revision of allMusicListRevs) {
    const gameId = relationId(musicListItemMap[Number(revision.item)]?.games_id ?? revision.data?.games_id);
    if (gameId) gameIdsForMusic.add(gameId);
  }
  for (const list of Object.values(musicListItemMap)) {
    const gameId = relationId(list.games_id);
    if (gameId) gameIdsForMusic.add(gameId);
  }
  const gameIdsForBundleMembers = new Set<number>();
  for (const rev of bundleMemberWindowCandidates) {
    const liveItem = bundleMemberItemMap[Number(rev.item)];
    const gameId = relationId(liveItem?.games_id ?? rev.data?.games_id);
    if (gameId) gameIdsForBundleMembers.add(gameId);
  }
  for (const memberId of new Set([...sectionBundleMemberIds, ...liveSectionMemberIds])) {
    const gameId = relationId(bundleMemberItemMap[memberId]?.games_id);
    if (gameId) gameIdsForBundleMembers.add(gameId);
  }

  // 3. Batch-fetch support data
  const allGameIds = new Set([
    ...gameIdsForTiers,
    ...gameIdsForLinks,
    ...gameIdsForGenres,
    ...gameIdsForMusic,
    ...gameIdsForBundleMembers,
    ...gameRevisionIds,
    ...sectionGameIds,
    ...sectionParentGameIds,
  ]);
  const [tierListMap, gameMap] = await Promise.all([
    fetchItemMap("tier_lists", Array.from(tierListIdsForAdd), "id,title,slug,nsfw"),
    fetchItemMapBatched("games", Array.from(allGameIds),
      `id,title,slug,${artFields().join(",")},nsfw,genres.genres_id.nsfw,section_style,section_noun`),
  ]);
  const sectionRowParents = resolveRowParents(allSectionRevs, liveSectionParents);
  const sectionRuns = groupSectionRuns(allSectionRevs, sectionRowParents);
  const sectionTimelinesByParent = buildRowTimelinesByParent(allSectionRevs, sectionRowParents);

  // 4. Process game revisions. Previous snapshots come from the collection-wide
  // revision lists above instead of one Directus request per update.
  const createGameRevs = gameRevs.filter((r) => r.activity?.action === "create");
  const newGameIds     = createGameRevs.map((r) => Number(r.item));
  const gameStatusMap = knownPlayerStatuses(gameRevisions);
  const newGameGenreMap: Record<number, string[]> = Object.fromEntries(
    newGameIds.map((id) => [id, genrePartitionForGame(id).initial]),
  );
  const bundleMemberStatusMap = knownPlayerStatuses(memberRevisions);
  // Previous review snapshots come from the fetched window, so the oldest
  // review revision in it has none and shows only the new value.
  const reviewPrevMap = previousRevisionDataMap(reviewRevs, reviewRevs);
  const linkRevisionByActivity = new Map(
    allLinkRevs.filter((revision) => revision.activity?.id !== undefined)
      .map((revision) => [revision.activity!.id!, revision]),
  );
  const activityLinkRevisions = glinkActs
    .map((activity) => linkRevisionByActivity.get(activity.id))
    .filter((revision): revision is Revision => Boolean(revision));
  const linkPrevMap = previousRevisionDataMap(allLinkRevs, activityLinkRevisions);
  const musicListPrevMap = previousRevisionDataMap(allMusicListRevs, allMusicListRevs);
  const musicListGames = new Map<number, number>();
  const musicListTitles = new Map<number, string>();
  for (const revision of allMusicListRevs) {
    const listId = Number(revision.item);
    const gameId = relationId(musicListItemMap[listId]?.games_id ?? revision.data?.games_id);
    if (listId && gameId && !musicListGames.has(listId)) musicListGames.set(listId, gameId);
    if (listId && typeof revision.data?.title === "string" && !musicListTitles.has(listId)) {
      musicListTitles.set(listId, revision.data.title);
    }
  }
  for (const [listIdText, list] of Object.entries(musicListItemMap)) {
    const gameId = relationId(list.games_id);
    if (gameId) musicListGames.set(Number(listIdText), gameId);
    if (typeof list.title === "string") musicListTitles.set(Number(listIdText), list.title);
  }

  // 5. Build all feed entries
  const entries: Entry[] = [];

  // Games
  for (const rev of gameRevs) {
    const prevData = gamePrevMap[rev.id] ?? null;
    const genres   = newGameGenreMap[Number(rev.item)] ?? [];
    const liveItem = gameMap[Number(rev.item)] ?? null;
    const sections = directGameSections(gameSectionsMap[Number(rev.item)]);
    const entry = buildGameEntry(rev, prevData, genres, liveItem, sections,
      gameStatusMap.get(rev.id) ?? { previous: undefined, current: undefined });
    if (entry) entries.push(entry);
  }

  // Included games
  for (const rev of bundleMemberWindowCandidates) {
    const liveItem = bundleMemberItemMap[Number(rev.item)] ?? null;
    const gameId = relationId(liveItem?.games_id ?? rev.data?.games_id);
    const gameItem = gameId ? gameMap[gameId] ?? null : null;
    const sections = bundleMemberSectionsMap[Number(rev.item)] ?? null;
    const entry = buildBundleMemberEntry(
      rev,
      bundleMemberPrevMap[rev.id] ?? null,
      liveItem,
      gameItem,
      sections,
      bundleMemberStatusMap.get(rev.id) ?? { previous: undefined, current: undefined },
    );
    if (entry) entries.push(entry);
  }

  // Section count/completion changes (chapters/missions/quests added, or
  // nonlinear completion progress), batched into per-parent runs above.
  for (const run of sectionRuns) {
    const liveRows = run.parent.kind === "game"
      ? directGameSections(gameSectionsMap[run.parent.id])
      : (bundleMemberSectionsMap[run.parent.id] ?? []);
    const metaRecord = run.parent.kind === "game"
      ? gameMap[run.parent.id] ?? null
      : bundleMemberItemMap[run.parent.id] ?? null;
    if (!metaRecord) continue;
    const gameItem = run.parent.kind === "game"
      ? gameMap[run.parent.id] ?? null
      : gameMap[relationId(metaRecord?.games_id) ?? -1] ?? null;
    if (!gameItem) continue;
    const described = describeSectionRun(run, {
      liveRows,
      timelinesByParent: sectionTimelinesByParent,
      style: run.parent.kind === "game" ? metaRecord.section_style as string | null : "linear",
      noun: metaRecord.section_noun as string | null | undefined,
    });
    if (!described) continue;
    const date = requireDate(described.at, `game_sections run ${run.key}`);
    const slug = requireGuidPart(gameItem.slug, `game_sections run ${run.key} slug`);
    const title = String(metaRecord.title ?? gameItem.title ?? "Untitled");
    entries.push({
      title: `${described.event.title}: ${title}`,
      gameTitle: title,
      parentGameTitle: String(gameItem.title ?? "Untitled"),
      subjectTitle: title,
      subjectId: `${run.parent.kind === "game" ? "game" : "member"}:${run.parent.id}`,
      subjectSlug: String(metaRecord.slug ?? gameItem.slug),
      widget: { tag: "updated", subject: title },
      link: `${siteBase}/games/${slug}/index.html`,
      description: described.event.body,
      pubDate: date,
      imageUrl: mediaUrl(coverImage(gameItem)) ?? undefined,
      guid: rssGuid("game", slug, `sections_${run.key}`, date, `game_sections run ${run.key}`),
      nsfw: isGameNsfw(gameItem),
      completed: false,
      activityOrder: Math.max(...run.revisions.map((revision) => revision.activity?.id ?? Number.MIN_SAFE_INTEGER)),
      revisionOrder: Math.max(...run.revisions.map((revision) => revision.id)),
    });
  }

  // Reviews
  for (const rev of reviewRevs) {
    const liveItem = reviewItemMap[Number(rev.item)] ?? null;
    const entry    = buildReviewEntry(rev, reviewPrevMap[rev.id], liveItem);
    if (entry) entries.push(entry);
  }

  // Tier lists
  for (const rev of tierListRevs) {
    const entry = buildTierListEntry(rev, tierListMap[Number(rev.item)] ?? null);
    if (entry) entries.push(entry);
  }

  // Games link additions (download/walkthrough URLs added to games_links)
  for (const act of glinkActs) {
    const glink    = glinkItemMap[Number(act.item)];
    const gameItem = glink ? gameMap[Number(glink.games_id)] : null;
    const revision = linkRevisionByActivity.get(act.id) ?? null;
    const entry    = buildGameLinkEntry(
      act,
      glink ?? null,
      gameItem ?? null,
      revision,
      revision ? linkPrevMap[revision.id] ?? null : null,
    );
    if (entry) entries.push(entry);
  }

  // Music list and track changes are feed-only. Track text and adult scene
  // metadata never enter the event body; only per-run counts are exposed.
  for (const revision of allMusicListRevs) {
    const listId = Number(revision.item);
    const gameId = musicListGames.get(listId);
    const gameItem = gameId ? gameMap[gameId] : null;
    if (!gameItem) continue;
    const event = describeMusicListEvent({ revision, previousData: musicListPrevMap[revision.id] ?? null });
    if (!event) continue;
    const date = requireDate(revision.activity?.timestamp, `games_music_lists revision ${revision.id}`);
    const slug = requireGuidPart(gameItem.slug, `games_music_lists revision ${revision.id} game slug`);
    entries.push({
      title: `${event.title}: ${gameItem.title} - ${event.subject}`,
      gameTitle: String(gameItem.title ?? "Untitled"),
      parentGameTitle: String(gameItem.title ?? "Untitled"),
      subjectTitle: String(gameItem.title ?? "Untitled"),
      subjectId: `game:${gameId}`,
      subjectSlug: String(gameItem.slug),
      link: `${siteBase}/games/${slug}/index.html`,
      description: event.body,
      pubDate: date,
      imageUrl: mediaUrl(coverImage(gameItem)) ?? undefined,
      guid: rssGuid("game", slug, `music_list_${revision.id}`, date, `games_music_lists revision ${revision.id}`),
      nsfw: isGameNsfw(gameItem),
      completed: false,
      activityOrder: revision.activity?.id,
      revisionOrder: revision.id,
    });
  }
  const musicTrackRuns = groupMusicTrackRuns(allMusicTrackRevs);
  for (const run of musicTrackRuns) {
    const gameId = musicListGames.get(run.listId);
    const gameItem = gameId ? gameMap[gameId] : null;
    const list = musicListItemMap[run.listId];
    const listName = String(list?.title ?? musicListTitles.get(run.listId) ?? "Untitled");
    if (!gameItem) continue;
    const described = describeMusicTrackRun(run, listName);
    if (!described) continue;
    const date = requireDate(described.at, `games_tracks run ${run.key}`);
    const slug = requireGuidPart(gameItem.slug, `games_tracks run ${run.key} game slug`);
    entries.push({
      title: `${described.event.title}: ${gameItem.title} - ${listName}`,
      gameTitle: String(gameItem.title ?? "Untitled"),
      parentGameTitle: String(gameItem.title ?? "Untitled"),
      subjectTitle: String(gameItem.title ?? "Untitled"),
      subjectId: `game:${gameId}`,
      subjectSlug: String(gameItem.slug),
      link: `${siteBase}/games/${slug}/index.html`,
      description: described.event.body,
      pubDate: date,
      imageUrl: mediaUrl(coverImage(gameItem)) ?? undefined,
      guid: rssGuid("game", slug, `music_tracks_${gameId}_${run.listId}_${run.key.split("_").at(-1)}`, date, `games_tracks run ${run.key}`),
      nsfw: isGameNsfw(gameItem),
      completed: false,
      activityOrder: Math.max(...run.revisions.map((revision) => revision.activity?.id ?? Number.MIN_SAFE_INTEGER)),
      revisionOrder: Math.max(...run.revisions.map((revision) => revision.id)),
    });
  }

  // Genre additions are derived from junction-row create activities and the
  // current games_genres rows, since Directus stores no revision data there.
  for (const activity of genreActs) {
    const genreLink = genreLinksById.get(Number(activity.item));
    if (!genreLink) continue;
    const gameItem = gameMap[genreLink.gameId];
    if (!gameItem) continue;
    const partition = genrePartitionForGame(genreLink.gameId);
    const added = partition.added.find((genre) => genre.activityId === activity.id);
    if (!added) continue;
    const date = requireDate(activity.timestamp, `games_genres activity ${activity.id}`);
    const slug = requireGuidPart(gameItem.slug, `games_genres activity ${activity.id} game slug`);
    const event = describeGenreAdded(added.name);
    entries.push({
      title: `${event.title}: ${gameItem.title}`,
      gameTitle: String(gameItem.title),
      parentGameTitle: String(gameItem.title),
      subjectTitle: String(gameItem.title),
      subjectId: `game:${gameItem.id}`,
      subjectSlug: String(gameItem.slug),
      widget: { tag: "updated", subject: String(gameItem.title) },
      link: `${siteBase}/games/${slug}/index.html`,
      description: event.body,
      pubDate: date,
      imageUrl: mediaUrl(coverImage(gameItem)) ?? undefined,
      guid: rssGuid("game", slug, `genre_added_${activity.id}`, date, `games_genres activity ${activity.id}`),
      nsfw: isGameNsfw(gameItem),
      completed: false,
      activityOrder: activity.id,
    });
  }

  // Tier list game additions -- batch by tier_list + minute to avoid flood
  const tlgBuckets = new Map<string, Activity[]>();
  for (const act of tlgActs) {
    const tlg  = tlgItemMap[Number(act.item)];
    const tlId = tlg?.tier_list_id ?? "?";
    const bucket = `${tlId}_${act.timestamp.slice(0, 16)}`; // group by tier_list + minute
    if (!tlgBuckets.has(bucket)) tlgBuckets.set(bucket, []);
    tlgBuckets.get(bucket)!.push(act);
  }
  for (const batch of tlgBuckets.values()) {
    const batchEntries = buildTierListGameEntries(batch, tlgItemMap, gameMap, tierListMap);
    entries.push(...batchEntries);
  }

  // 6. Consolidate bursts of same-game activity, sort, dedupe guids, limit
  const consolidated = consolidateGameEntries(entries);
  consolidated.sort((a, b) => b.pubDate.getTime() - a.pubDate.getTime()
    || eventOrder(b) - eventOrder(a)
    || a.guid.localeCompare(b.guid));
  const seen  = new Set<string>();
  const top   = consolidated.filter((e) => {
    if (seen.has(e.guid)) return false;
    seen.add(e.guid);
    return true;
  }).slice(0, LIMIT_FEED_ENTRIES);
  validateFeedEntries(top);

  return top;
}

export async function buildFeedEntries(): Promise<FeedEntry[]> {
  const entries = await buildSourceEntries();
  return toFeedEntries(entries);
}

export async function buildCompletedFeedEntries(): Promise<FeedEntry[]> {
  const gameFields = [
    "id", "title", "slug", "player_status", "date_created", "date_updated", "release_year", "nsfw",
    ...artFields(), "genres.genres_id.nsfw",
  ].join(",");
  const [games, members] = await Promise.all([
    fetchCurrentCompletedItems("games", gameFields),
    fetchCurrentCompletedItems("game_bundle_members", "id,games_id,title,player_status,date_created,date_updated"),
  ]);
  const parentIds = [...new Set(members.flatMap((member) => {
    const id = relationId(member.games_id);
    return id ? [id] : [];
  }))];
  const parents = await fetchItemMapBatched(
    "games",
    parentIds,
    ["id,title,slug,nsfw", ...artFields(), "genres.genres_id.nsfw"].join(","),
  );

  const gameEntries = games.flatMap((game): FeedEntry[] => {
    if (game.player_status !== "completed" || typeof game.title !== "string" || !game.title
      || typeof game.slug !== "string" || !game.slug) return [];
    const imageUrl = mediaUrl(coverImage(game)) ?? undefined;
    const description = typeof game.release_year === "number"
      ? `**Release Year**: ${game.release_year}\n\nCurrently marked completed.`
      : "Currently marked completed.";
    return [{
      title: `Game Completed: ${game.title}`,
      link: `${siteBase}/games/${game.slug}/index.html`,
      description,
      pubDate: currentItemDate(game),
      ...(imageUrl ? { imageUrl } : {}),
      guid: rssGuid("game", game.slug, "currently_completed", new Date(0), `completed game ${game.id}`),
      nsfw: isGameNsfw(game as unknown as Game),
      completed: true,
    }];
  });
  const memberEntries = members.flatMap((member): FeedEntry[] => {
    const parentId = relationId(member.games_id);
    const parent = parentId ? parents[parentId] : null;
    if (member.player_status !== "completed" || !parent || typeof member.title !== "string" || !member.title) return [];
    const parentSlug = typeof parent.slug === "string" ? parent.slug : "";
    if (!parentSlug) return [];
    const imageUrl = mediaUrl(coverImage(parent)) ?? undefined;
    const memberKey = `${parentSlug}-member-${member.id}`;
    return [{
      title: `Included Game Completed: ${member.title}`,
      link: `${siteBase}/games/${parentSlug}/index.html`,
      description: `Included game in ${String(parent.title ?? "Untitled")}; currently marked completed.`,
      pubDate: currentItemDate(member),
      ...(imageUrl ? { imageUrl } : {}),
      guid: rssGuid("game", memberKey, "currently_completed", new Date(0), `completed bundle member ${member.id}`),
      nsfw: isGameNsfw(parent as unknown as Game),
      completed: true,
    }];
  });
  return [...gameEntries, ...memberEntries].sort((left, right) => right.pubDate.getTime() - left.pubDate.getTime()
    || left.title.localeCompare(right.title)).slice(0, LIMIT_FEED_ENTRIES);
}

async function fetchCurrentCompletedItems(collection: string, fields: string): Promise<DirectusRecord[]> {
  const qs = new URLSearchParams({
    "filter[player_status][_eq]": "completed",
    "sort": "-date_updated,-id",
    "fields": fields,
    "limit": "-1",
  });
  const result = await directusFetchRaw<{ data?: DirectusRecord[] }>(`/items/${collection}?${qs.toString()}`);
  return result.data ?? [];
}

function currentItemDate(item: DirectusRecord): Date {
  return asDate(item.date_updated) ?? asDate(item.date_created) ?? new Date(0);
}

function toFeedEntries(entries: SourceEntry[]): FeedEntry[] {
  return entries.map(({ title, link, description, pubDate, imageUrl, guid, nsfw, completed }) => ({
    title,
    link,
    description,
    pubDate,
    ...(imageUrl ? { imageUrl } : {}),
    guid,
    nsfw,
    completed,
  }));
}

export function renderFeedXml(
  entries: FeedEntry[],
  options: { title: string; description: string },
): string {
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    "<channel>",
    `<title>${xmlEscape(options.title)}</title>`,
    `<link>${xmlEscape(siteBase)}</link>`,
    `<description>${xmlEscape(options.description)}</description>`,
    ...entries.map(itemXml),
    "</channel>",
    "</rss>",
  ].join("");

  return xml;
}
