// "Tier List: <list> - Missing + Genre: <genre>" filters, shared by the filter
// pages and their counts on the filter index.
import { hasGenreMembership } from "./genre-supersets";

type TierList = { title?: string | null; status?: string | null };

type TierGame = {
  id?: number | null;
  genres?: Array<{ genres_id?: { slug?: string | null } | null } | null> | null;
};

/** A name and its singular forms, so "AVN" matches the "AVNs" tier list. */
const keyVariants = (value: string | null | undefined): string[] => {
  const base = String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (!base) return [];
  const variants = [base];
  if (base.endsWith("s") && base.length > 1) variants.push(base.slice(0, -1));
  if (base.endsWith("es") && base.length > 2) variants.push(base.slice(0, -2));
  return variants;
};

/** The tier lists named after a genre, published ones first. */
export const matchingTierLists = <T extends TierList>(
  genreName: string | null | undefined,
  tierLists: readonly T[],
): T[] => {
  const genreKeys = new Set(keyVariants(genreName));
  const rank = (tierList: T) => (tierList.status === "published" ? 0 : 1);
  return tierLists
    .filter((tierList) => keyVariants(tierList.title).some((key) => genreKeys.has(key)))
    .sort((a, b) => rank(a) - rank(b));
};

/** Games of a genre that are on none of its tier lists, optionally narrowed further. */
export const gamesMissingFromTierLists = <G extends TierGame>(
  games: readonly G[],
  genreSlug: string,
  inTierGameIds: ReadonlySet<number>,
  include: (game: G) => boolean = () => true,
): G[] =>
  games.filter((game) =>
    hasGenreMembership(
      (game.genres ?? [])
        .map((entry) => entry?.genres_id?.slug)
        .filter((slug): slug is string => Boolean(slug)),
      genreSlug,
    )
    && !(typeof game.id === "number" && inTierGameIds.has(game.id))
    && include(game));

export const tierGapLabel = (tierListTitle: string, genreName: string, condition?: string): string =>
  `Tier List: ${tierListTitle} - Missing + Genre: ${genreName}${condition ? ` + ${condition}` : ""}`;
