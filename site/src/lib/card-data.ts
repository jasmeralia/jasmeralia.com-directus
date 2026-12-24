// Build-time derivation of the values each game card exposes to the filter bar.
import type { CardData } from "./card-filters";
import { downloadLinks, getUrlPlatform, walkthroughLinks, type GameLink } from "./download-link";
import { coverImage } from "./game-art";
import { bundleProgressSummary, effectiveSectionStyle, sectionDataIndicator } from "./game-bundles";
import { sectionProgressSummary } from "./game-sections";
import { expandGenreSlugs } from "./genre-supersets";
import { isGameNsfw } from "./nsfw";

const FILTER_PLATFORMS = new Set([
  "steam", "itch", "gog", "epic", "patreon", "subscribestar", "playstation", "xbox",
]);

type CardGame = Omit<Parameters<typeof isGameNsfw>[0], "genres">
  & Parameters<typeof coverImage>[0]
  & Parameters<typeof bundleProgressSummary>[0]
  & Parameters<typeof sectionProgressSummary>[0]
  & Parameters<typeof effectiveSectionStyle>[0]
  & {
    id?: number;
    slug?: string;
    title?: string;
    release_year?: number | null;
    player_status?: string | null;
    game_status?: string | null;
    date_created?: string | null;
    date_updated?: string | null;
    cover_is_placeholder?: boolean | null;
    genres?: { genres_id?: { slug?: string | null; nsfw?: boolean | null } | null }[] | null;
    engines?: { engines_id?: { title?: string | null } | null }[] | null;
    links?: GameLink[] | null;
  };

const toSeconds = (value: string | null | undefined): string | null =>
  value ? value.slice(0, 19) : null;

const platformOf = (url: string): string => {
  const platform = getUrlPlatform(url);
  return platform && FILTER_PLATFORMS.has(platform) ? platform : "unknown";
};

export const buildCardData = (
  game: CardGame,
  { reviewed = false, ratings = [] }: { reviewed?: boolean; ratings?: string[] },
): CardData => {
  const style = effectiveSectionStyle(game);
  const progress = bundleProgressSummary(game) ?? sectionProgressSummary(game);
  const yesNo = (value: unknown) => (value ? "yes" : "no");

  return {
    slug: game.slug ?? "",
    t: game.title ?? "",
    g: expandGenreSlugs(
      (game.genres ?? []).map((entry) => entry?.genres_id?.slug).filter((slug): slug is string => Boolean(slug)),
    ),
    p: game.player_status || null,
    s: game.game_status || null,
    e: (game.engines ?? []).map((entry) => entry?.engines_id?.title).filter((title): title is string => Boolean(title)),
    d: [...new Set(downloadLinks(game.links).map((link) => platformOf(link.url)))].sort(),
    r: ratings,
    m: [
      `sections:${yesNo(sectionDataIndicator(game))}`,
      ...(style ? [`style:${style}`] : []),
      `rating:${isGameNsfw(game) ? "nsfw" : "sfw"}`,
      `reviewed:${yesNo(reviewed)}`,
      `placeholder:${yesNo(game.cover_is_placeholder)}`,
      `cover:${coverImage(game) ? "present" : "missing"}`,
      `year:${game.release_year ? "present" : "missing"}`,
      `walkthrough:${yesNo(walkthroughLinks(game.links).length)}`,
    ],
    y: game.release_year || null,
    a: toSeconds(game.date_created),
    u: toSeconds(game.date_updated ?? game.date_created),
    pr: progress?.percent ?? null,
  };
};
