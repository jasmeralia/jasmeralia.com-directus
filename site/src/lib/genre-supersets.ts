export const GENRE_SUPERSETS: Record<string, string[]> = {
  "visual-novel": ["avn"],
  "rpg": ["arpg", "crpg", "jrpg"],
};

/** Return each explicitly tagged genre plus every superset it implies. */
export const expandGenreSlugs = (slugs: string[]): string[] => {
  const expanded = new Set(slugs);
  let changed = true;

  while (changed) {
    changed = false;
    for (const [superset, subsets] of Object.entries(GENRE_SUPERSETS)) {
      if (expanded.has(superset) || !subsets.some((slug) => expanded.has(slug))) continue;
      expanded.add(superset);
      changed = true;
    }
  }

  return Array.from(expanded);
};

/** Check genre membership, including inherited membership in configured supersets. */
export const hasGenreMembership = (slugs: string[], targetGenre: string): boolean =>
  expandGenreSlugs(slugs).includes(targetGenre);

export const normalizeGenreSlugs = (slugs: string[]): string[] => {
  const unique = Array.from(new Set(slugs));
  const filtered = new Set(unique);

  for (const [superset, subsets] of Object.entries(GENRE_SUPERSETS)) {
    if (!unique.includes(superset)) continue;
    if (unique.some((slug) => subsets.includes(slug))) {
      filtered.delete(superset);
    }
  }

  return Array.from(filtered);
};

export const shouldExcludeSuperset = (targetGenre: string, slugs: string[]): boolean => {
  const subsets = GENRE_SUPERSETS[targetGenre];
  if (!subsets) return false;
  return slugs.some((slug) => subsets.includes(slug));
};

/**
 * A superset genre with no game of its own in a filter combination only repeats
 * games tagged with its subsets, so that combination is not listed or built.
 */
export const isRedundantSupersetGenre = (genre: string, distinctCount: number): boolean =>
  distinctCount === 0 && Object.prototype.hasOwnProperty.call(GENRE_SUPERSETS, genre);

type GenreTagged = {
  genres?: Array<{ genres_id?: { slug?: string | null } | null } | null> | null;
};

export interface GenreCombo {
  prefix: string;
  genre: string;
  /** Games whose own (most specific) genres include this one. */
  count: number;
  /** All games in the genre, including inherited superset membership. */
  totalCount: number;
}

/** Count games for every `prefix` + genre pair, such as an engine or a status crossed with genre. */
export const genreCombos = <G extends GenreTagged>(
  games: readonly G[],
  prefixesOf: (game: G) => readonly string[],
): GenreCombo[] => {
  const combos = new Map<string, GenreCombo>();
  for (const game of games) {
    const slugs = (game.genres ?? [])
      .map((entry) => entry?.genres_id?.slug)
      .filter((slug): slug is string => Boolean(slug));
    const own = new Set(slugs.length ? normalizeGenreSlugs(slugs) : ["unknown"]);
    const all = slugs.length ? expandGenreSlugs(slugs) : ["unknown"];
    for (const prefix of prefixesOf(game)) {
      for (const genre of all) {
        const key = `${prefix}::${genre}`;
        const combo = combos.get(key) ?? { prefix, genre, count: 0, totalCount: 0 };
        if (own.has(genre)) combo.count += 1;
        combo.totalCount += 1;
        combos.set(key, combo);
      }
    }
  }
  return Array.from(combos.values());
};
