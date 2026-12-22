const THEME_PREFIX = 'v1/themes/';
const THEME_SUFFIX = '.json';
const PREVIEW_RE = /^v1\/previews\/([^/]+)\/([^/]+)\//;

export interface ExistingObject {
	key: string;
	etag?: string | undefined;
	lastModified?: Date | undefined;
}

/** Extract `<slug>` from `v1/themes/<slug>.json`, or null for any other key. */
export function themeSlugFromKey(key: string): string | null {
	if (!key.startsWith(THEME_PREFIX) || !key.endsWith(THEME_SUFFIX)) return null;
	const slug = key.slice(THEME_PREFIX.length, -THEME_SUFFIX.length);
	return slug && !slug.includes('/') ? slug : null;
}

/** Normalize an S3/R2 ETag by stripping surrounding quotes. */
export function normalizeEtag(etag: string | undefined): string | null {
	if (!etag) return null;
	return etag.replaceAll('"', '');
}

/**
 * Decide whether a built file needs uploading using the ETags already returned by ListObjectsV2.
 * Content-addressed preview objects are immutable: presence alone is enough to skip uploading.
 */
export function shouldUpload(
	key: string,
	existingEtags: ReadonlyMap<string, string>,
	localMd5?: string
): boolean {
	if (!existingEtags.has(key)) return true;
	if (key.includes('/previews/')) return false;
	const remote = existingEtags.get(key);
	if (!remote || !localMd5) return true;
	return remote !== localMd5;
}

/**
 * Choose R2 keys under `v1/` to delete after an upload.
 * Keeps every key in `built`, and for live themes preserves the preview SHA referenced by the
 * previously published catalog (`protectedCommits`, so A -> B -> A -> C keeps A as the "before"
 * image even though B was uploaded more recently). When no protected commit is given for a theme,
 * falls back to keeping at most 1 most-recent prior preview SHA by `lastModified`.
 */
export function selectStaleKeys(
	existing: ExistingObject[],
	built: ReadonlySet<string>,
	live: ReadonlySet<string>,
	protectedCommits: ReadonlyMap<string, string> = new Map()
): string[] {
	const priorPreviewShas = new Map<string, Map<string, number>>();
	for (const obj of existing) {
		if (built.has(obj.key)) continue;
		const match = PREVIEW_RE.exec(obj.key);
		if (!match) continue;
		const slug = match[1]!;
		const sha = match[2]!;
		if (!live.has(slug)) continue;
		const shas = priorPreviewShas.get(slug) ?? new Map<string, number>();
		const ts = obj.lastModified?.getTime() ?? 0;
		shas.set(sha, Math.max(shas.get(sha) ?? 0, ts));
		priorPreviewShas.set(slug, shas);
	}

	const keepPriorSha = new Map<string, string>();
	for (const [slug, shas] of priorPreviewShas) {
		const protectedSha = protectedCommits.get(slug);
		if (protectedSha && shas.has(protectedSha)) {
			keepPriorSha.set(slug, protectedSha);
			continue;
		}
		let bestSha = '';
		let bestTs = -1;
		for (const [sha, ts] of shas) {
			if (ts > bestTs || (ts === bestTs && sha > bestSha)) {
				bestSha = sha;
				bestTs = ts;
			}
		}
		if (bestSha) keepPriorSha.set(slug, bestSha);
	}

	return existing
		.filter((obj) => {
			if (built.has(obj.key)) return false;
			const match = PREVIEW_RE.exec(obj.key);
			if (!match) return true;
			const slug = match[1]!;
			const sha = match[2]!;
			return !(live.has(slug) && keepPriorSha.get(slug) === sha);
		})
		.map((obj) => obj.key);
}
