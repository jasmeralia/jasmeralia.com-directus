import { downloadLinks, getUrlLinkMeta, getUrlPlatform, type GameLink, type UrlPlatform } from "./download-link";
import { isFranchiseGameCompleted } from "./franchise-progress";

export const CATALOG_PLAYER_STATUSES = [
  "not_started",
  "plan_to_play",
  "in_progress",
  "on_hold",
  "waiting_for_update",
  "did_not_finish",
  "completed",
] as const;

export const CATALOG_PLATFORM_ORDER: (UrlPlatform | "other")[] = [
  "steam",
  "itch",
  "gog",
  "epic",
  "playstation",
  "xbox",
  "patreon",
  "subscribestar",
  "f95zone",
  "ign",
  "scribd",
  "gamerant",
  "neoseeker",
  "trueachievements",
  "stealthoptional",
  "other",
];

export type CatalogPlatform = {
  key: string;
  label: string;
  icon: string | null;
};

export type CatalogGame = {
  id?: number | null;
  player_status?: string | null;
  genres?: { genres_id?: { slug?: string | null } | null }[] | null;
  links?: GameLink[] | null;
};

export type CatalogSummary = {
  total: number;
  statuses: Record<string, number>;
  completed: number;
  percent: number | null;
  platforms: CatalogPlatform[];
};

const platformDetails = (game: CatalogGame): CatalogPlatform[] => {
  const unique = new Map<string, CatalogPlatform>();
  for (const link of downloadLinks(game.links)) {
    const key = getUrlPlatform(link.url) ?? "other";
    if (unique.has(key)) continue;
    const meta = getUrlLinkMeta(link.url);
    unique.set(key, {
      key,
      label: key === "other" ? "Other/direct" : meta.label,
      icon: meta.icon,
    });
  }
  return [...unique.values()];
};

export const summarizeCatalogGames = (
  games: readonly CatalogGame[],
): CatalogSummary => {
  const statuses: Record<string, number> = Object.fromEntries([
    ...CATALOG_PLAYER_STATUSES,
    "not_set",
  ].map((status) => [status, 0]));
  const platformMap = new Map<string, CatalogPlatform>();
  let completed = 0;

  for (const game of games) {
    const status = CATALOG_PLAYER_STATUSES.includes(game.player_status as typeof CATALOG_PLAYER_STATUSES[number])
      ? game.player_status as string
      : "not_set";
    statuses[status] += 1;
    if (isFranchiseGameCompleted(game)) completed += 1;
    for (const platform of platformDetails(game)) {
      if (!platformMap.has(platform.key)) platformMap.set(platform.key, platform);
    }
  }

  const platforms = [...platformMap.values()].sort((left, right) =>
    CATALOG_PLATFORM_ORDER.indexOf(left.key as typeof CATALOG_PLATFORM_ORDER[number]) -
      CATALOG_PLATFORM_ORDER.indexOf(right.key as typeof CATALOG_PLATFORM_ORDER[number]),
  );
  const total = games.length;
  return {
    total,
    statuses,
    completed,
    percent: total > 0 ? Math.round((completed / total) * 100) : null,
    platforms,
  };
};

export const mergeCatalogPlatforms = (
  summaries: readonly CatalogSummary[],
): CatalogPlatform[] => {
  const platforms = new Map<string, CatalogPlatform>();
  for (const summary of summaries) {
    for (const platform of summary.platforms) {
      if (!platforms.has(platform.key)) platforms.set(platform.key, platform);
    }
  }
  return [...platforms.values()].sort((left, right) =>
    CATALOG_PLATFORM_ORDER.indexOf(left.key as typeof CATALOG_PLATFORM_ORDER[number]) -
      CATALOG_PLATFORM_ORDER.indexOf(right.key as typeof CATALOG_PLATFORM_ORDER[number]),
  );
};
