import type { Collection } from '@omarchy-themes/schema';

/**
 * The curators' collections as the catalog publishes them: each names only themes that are in the
 * catalog, in the curator's order, and a collection with none left is dropped.
 */
export function listedCollections(
	collections: Collection[],
	listed: Iterable<string>
): Collection[] {
	const known = new Set(listed);
	return collections
		.map((c) => ({ ...c, themes: [...new Set(c.themes)].filter((s) => known.has(s)) }))
		.filter((c) => c.themes.length > 0);
}
