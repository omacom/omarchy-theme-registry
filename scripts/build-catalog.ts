/**
 * Build the public catalog from the registry.
 *
 *   node scripts/build-catalog.ts                # full build → dist/v1/
 *   node scripts/build-catalog.ts --only x,y     # subset (debugging)
 *   node scripts/build-catalog.ts --no-clone     # reuse .work/cache only (offline sanity check)
 *
 * For every registry entry: fetch GitHub metadata → resolve the default branch HEAD (what
 * `omarchy theme install` clones) → clone at that commit (skipped when the cache already has that SHA) →
 * validate → render previews → emit a CatalogTheme.
 *
 * A theme whose repo is at fault (missing, private, failing validation, no renderable preview)
 * is dropped from this build and listed in dist/report.json. Its themes/<slug>.json entry
 * stays, so it comes back on the first build it passes. Only a failure on the build's side
 * (GitHub API error, clone failure) keeps the entry this build last published, so an outage
 * cannot empty the catalog.
 */
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, rm, writeFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import {
	Catalog,
	CatalogManifest,
	CatalogMin,
	CatalogTheme,
	CATALOG_SCHEMA_VERSION,
	FEATURED_COLLECTION,
	OMARCHY_MIN_VERSION,
	THEME_TOML_MIN_VERSION,
	type CatalogMinTheme,
	type CatalogTheme as CatalogThemeT,
	type Finding,
	type RegistryEntry,
	type ValidationReport
} from '@omarchy-themes/schema';
import {
	GithubClient,
	cloneRepo,
	validateTheme,
	PREVIEW_REQUIRED_MESSAGE,
	previewIsWallpaper,
	previewRequired,
	repoFindings,
	settlePreviewVerdict,
	REPO_META_CODES,
	deriveTags,
	isSupertheme,
	renderDigest,
	installedChanges,
	listedCollections,
	ISSUE_COMMENT_LIMIT,
	type FileChange,
	type PreviewVerdict
} from '@omarchy-themes/validator';
import {
	CDN_BASE_URL,
	DIGEST_FULL_PATH,
	DIGEST_PATH,
	SUMMARY_PATH,
	DIST_DIR,
	SITE_URL,
	WORK_DIR,
	fetchPublishedCatalog,
	githubToken,
	loadOverrides,
	loadRegistry,
	log,
	mapLimit,
	probeImage,
	sampleImage,
	processPreview,
	readJsonOr,
	validatorVersion,
	writeJson
} from './lib.ts';
import { renderBuildSummary } from './build-summary.ts';

const args = process.argv.slice(2);
const only = args.includes('--only') ? new Set(args[args.indexOf('--only') + 1]!.split(',')) : null;
const noClone = args.includes('--no-clone');
const CONCURRENCY = Number(process.env.BUILD_CONCURRENCY ?? 6);

const CACHE_DIR = join(WORK_DIR, 'cache');
const PREVIEW_CACHE = join(WORK_DIR, 'previews');
const OUT = join(DIST_DIR, 'v1');

interface CacheRecord {
	sha: string;
	/** `validatorVersion()` the report was made with; a record from other code is rebuilt */
	validator?: string;
	report: ValidationReport;
	preview: {
		sha: string;
		width: number;
		height: number;
		placeholder: string;
	} | null;
	/** the preview file last compared with the wallpapers, and what came of it */
	previewVerdict?: PreviewVerdict;
	/** last catalog entry published for this slug; only used when the build cannot reach the repo */
	lastGood?: CatalogThemeT;
}

async function exists(p: string) {
	try {
		await access(p);
		return true;
	} catch {
		return false;
	}
}

const registry = await loadRegistry();
const overrides = await loadOverrides();
const featured = new Set(overrides.collections.find((c) => c.slug === FEATURED_COLLECTION)?.themes);
const gh = new GithubClient({ token: githubToken() });
const now = new Date().toISOString();
const VALIDATOR = await validatorVersion();
const PREVIEW_REQUIRED = previewRequired(new Date(now));

await mkdir(CACHE_DIR, { recursive: true });
await mkdir(PREVIEW_CACHE, { recursive: true });
await rm(OUT, { recursive: true, force: true });
await rm(DIGEST_PATH, { force: true });
await rm(DIGEST_FULL_PATH, { force: true });
await rm(SUMMARY_PATH, { force: true });
// What is live now, to report what this build changes. A partial (--only) build has no digest.
const published = only ? null : await fetchPublishedCatalog();
await mkdir(join(OUT, 'previews'), { recursive: true });
await mkdir(join(OUT, 'themes'), { recursive: true });

type Outcome =
	| { slug: string; status: 'ok'; theme: CatalogThemeT; warnings: number }
	| { slug: string; status: 'last-good'; theme: CatalogThemeT; errors: string[] }
	| { slug: string; status: 'excluded'; reason: string; errors: string[] }
	| { slug: string; status: 'hidden'; reason: string }
	| { slug: string; status: 'missing' };

const entries = registry.filter((e) => !only || only.has(e.slug));
// Metadata and default-branch HEAD for every theme up front, batched through GraphQL.
const snapshots = await gh.repos(
	entries.filter((e) => !overrides.hidden[e.slug]).map((e) => e.repo)
);
const allSlugs = registry.map((e) => e.slug);

async function previewUrls(slug: string, sha: string) {
	return {
		src: `${CDN_BASE_URL}/v1/previews/${slug}/${sha}/1200.webp`,
		thumb: `${CDN_BASE_URL}/v1/previews/${slug}/${sha}/480.webp`
	};
}

async function renderPreview(
	slug: string,
	sha: string,
	previewAbs: string | null
): Promise<CacheRecord['preview']> {
	if (!previewAbs) return null;
	try {
		const p = await processPreview(previewAbs);
		const dir = join(PREVIEW_CACHE, slug, sha);
		await mkdir(dir, { recursive: true });
		for (const f of p.files) await writeFile(join(dir, f.name), f.buffer);
		return { sha, width: p.width, height: p.height, placeholder: p.placeholder };
	} catch (e) {
		log(`  preview failed for ${slug}: ${(e as Error).message}`);
		return null;
	}
}

/** `CODE path: message`, as the report and the artist notices read it. */
const findingLine = (e: Finding) => `${e.code}${e.path ? ` ${e.path}` : ''}: ${e.message}`;

async function buildOne(entry: RegistryEntry): Promise<Outcome> {
	const { slug } = entry;
	const hiddenReason = overrides.hidden[slug];
	if (hiddenReason) return { slug, status: 'hidden', reason: hiddenReason };

	const cachePath = join(CACHE_DIR, `${slug}.json`);
	const cached = await readJsonOr<CacheRecord | null>(cachePath, null);

	// The build could not look at the repo, so this says nothing about the theme: keep what was
	// last published rather than let a GitHub outage empty the catalog.
	// An entry cached before a schema change no longer parses; it is skipped, not published.
	const unreachable = async (reason: string): Promise<Outcome> => {
		log(`  ${slug}: ${reason}`);
		const lastGood = CatalogTheme.safeParse(cached?.lastGood);
		if (!lastGood.success) {
			return { slug, status: 'excluded', reason: 'unreachable', errors: [reason] };
		}
		const previewDir = join(PREVIEW_CACHE, slug, lastGood.data.commit);
		if (await exists(previewDir)) {
			await cp(previewDir, join(OUT, 'previews', slug, lastGood.data.commit), { recursive: true });
		}
		return { slug, status: 'last-good', theme: lastGood.data, errors: [reason] };
	};

	const snapshot = snapshots.get(entry.repo);
	if (!snapshot || snapshot instanceof Error)
		return await unreachable(`GitHub error: ${snapshot?.message ?? 'no metadata'}`);
	const { meta } = snapshot;

	if (meta.missing) {
		// Forget the last published entry, so a later outage cannot bring the theme back.
		if (cached?.lastGood) {
			delete cached.lastGood;
			await writeJson(cachePath, cached);
		}
		return { slug, status: 'missing' };
	}

	// Validate exactly what `omarchy theme install` clones: HEAD of the default branch.
	// (Tags are ignored on purpose — they are rarely maintained and would pin stale previews.)
	const sha = snapshot.headSha;
	if (!sha) return await unreachable('could not resolve HEAD');

	let record: CacheRecord;
	const takenSlugs = allSlugs.filter((s) => s !== slug);
	const repoMeta = repoFindings(meta, entry.repo_id ?? null);
	const hasReusablePreview = Boolean(
		cached?.preview && (await exists(join(PREVIEW_CACHE, slug, sha, '1200.webp')))
	);
	const isCachedFailure = Boolean(
		cached &&
		!cached.preview &&
		(cached.report.errors.length > 0 || !cached.report.facts.preview_path)
	);
	// Same commit and same validation code: the cached report still holds (including failed/no-preview repos).
	if (
		cached &&
		cached.sha === sha &&
		cached.validator === VALIDATOR &&
		(hasReusablePreview || isCachedFailure)
	) {
		record = cached;
		// re-run the repo-level checks that depend on live metadata without re-cloning
		record.report.errors = [
			...record.report.errors.filter((e) => !REPO_META_CODES.has(e.code)),
			...repoMeta.errors
		];
		record.report.warnings = [
			...record.report.warnings.filter((w) => !REPO_META_CODES.has(w.code)),
			...repoMeta.warnings
		];
		record.report.ok = record.report.errors.length === 0;
	} else if (noClone) {
		return await unreachable('--no-clone');
	} else if (repoMeta.errors.length) {
		// Private, too large or replaced: GitHub's metadata already says so, no need to clone it.
		if (cached?.lastGood) {
			delete cached.lastGood;
			await writeJson(cachePath, cached);
		}
		const errors = repoMeta.errors.map(findingLine);
		return { slug, status: 'excluded', reason: 'validation', errors };
	} else {
		log(`  clone ${slug} @ ${sha.slice(0, 7)}`);
		let co: Awaited<ReturnType<typeof cloneRepo>>;
		try {
			co = await cloneRepo(meta.htmlUrl, { sha });
		} catch (e) {
			return await unreachable(`clone failed: ${(e as Error).message}`);
		}
		try {
			const report = await validateTheme({
				dir: co.dir,
				repoUrl: entry.repo,
				slug,
				meta,
				expectedRepoId: entry.repo_id ?? null,
				takenSlugs,
				probeImage,
				sampleImage,
				// Comparing a preview with every wallpaper is the costly part of validation: only
				// for a preview file this build has not judged before, never for all of them again.
				judgedPreview: cached?.previewVerdict?.blob ?? true
			});
			const previewVerdict = settlePreviewVerdict(report, cached?.previewVerdict);
			const previewAbs =
				report.facts.preview_path &&
				!report.errors.some((e) => e.path === report.facts.preview_path)
					? join(co.dir, report.facts.preview_path)
					: null;
			const preview = await renderPreview(slug, sha, previewAbs);
			record = {
				sha,
				validator: VALIDATOR,
				report,
				preview,
				...(previewVerdict ? { previewVerdict } : {}),
				...(cached?.lastGood ? { lastGood: cached.lastGood } : {})
			};
		} finally {
			await co.cleanup();
		}
	}

	const { report } = record;
	const f = report.facts;
	const blocking = [...report.errors];
	if (!record.preview)
		blocking.push({ code: 'PREVIEW_UNRENDERABLE', message: 'No preview could be rendered.' });
	// The maintainers' say on this particular preview file, on top of the validator's. Until
	// PREVIEW_REQUIRED_FROM a wallpaper for a preview is a note in the catalog; from then on the
	// theme is left out until it has a real one.
	const wallpaperPreview = previewIsWallpaper(report, {
		accepted: entry.accepted_preview,
		flagged: overrides.wallpaper_previews[slug]
	});
	if (wallpaperPreview && PREVIEW_REQUIRED)
		blocking.push({
			code: 'PREVIEW_IS_WALLPAPER',
			message: PREVIEW_REQUIRED_MESSAGE,
			...(f.preview_path ? { path: f.preview_path } : {})
		});

	if (blocking.length || !f.mode || !f.hue || !f.colors || !f.generation) {
		// The repo is at fault: drop it from this build and forget the last published entry.
		// The registry entry stays, so the theme returns on the first build it passes.
		delete record.lastGood;
		await writeJson(cachePath, record);
		const errors = blocking.map(findingLine);
		return { slug, status: 'excluded', reason: 'validation', errors };
	}

	const urls = await previewUrls(slug, sha);
	const findings: Finding[] = [
		...report.warnings.filter(
			(w) => !w.code.startsWith('REPO_') && w.code !== 'PREVIEW_IS_WALLPAPER'
		),
		...(wallpaperPreview
			? [
					{
						code: 'PREVIEW_IS_WALLPAPER',
						message: PREVIEW_REQUIRED_MESSAGE,
						...(f.preview_path ? { path: f.preview_path } : {})
					}
				]
			: [])
	];
	const theme = CatalogTheme.parse({
		slug,
		name: entry.name,
		repo: entry.repo,
		author: { login: meta.owner, url: `https://github.com/${meta.owner}` },
		description: meta.description,
		license: meta.license,
		mode: f.mode,
		modes: f.modes,
		hue: f.hue,
		colors: f.colors,
		generation: f.generation,
		supertheme: isSupertheme(f),
		pieces: f.pieces,
		// with a colors.toml beside it, older versions still get its colors and wallpapers
		...(f.palette_source === 'theme.toml' && !f.installed_files.includes('colors.toml')
			? { omarchy_min: THEME_TOML_MIN_VERSION }
			: {}),
		ignored_on_install: f.ignored_on_install,
		installed_files: f.installed_files,
		backgrounds: f.backgrounds,
		preview: {
			...urls,
			width: record.preview!.width,
			height: record.preview!.height,
			placeholder: record.preview!.placeholder
		},
		commit: sha,
		pushed_at: meta.pushedAt,
		stars: meta.stars,
		added_at: entry.added_at,
		tags: deriveTags({ topics: meta.topics, entryTags: entry.tags, slug }),
		featured: featured.has(slug),
		// Repository hygiene (topic, license, name, archived…) is for the artist's submission report.
		// A marketplace install only checks out theme files, so it says nothing to someone installing.
		warnings: findings.map((w) => w.code),
		findings,
		archived: meta.isArchived,
		install: `omarchy theme install ${slug}`
	} satisfies CatalogThemeT);

	record.lastGood = theme;
	await writeJson(cachePath, record);
	// copy rendered previews into dist
	await cp(join(PREVIEW_CACHE, slug, sha), join(OUT, 'previews', slug, sha), { recursive: true });
	return { slug, status: 'ok', theme, warnings: report.warnings.length };
}

log(`Building catalog for ${entries.length} themes (concurrency ${CONCURRENCY})`);
const outcomes = await mapLimit(entries, CONCURRENCY, async (e) => {
	try {
		return await buildOne(e);
	} catch (err) {
		log(`  ${e.slug}: unexpected ${(err as Error).stack ?? err}`);
		return {
			slug: e.slug,
			status: 'excluded',
			reason: 'exception',
			errors: [String(err)]
		} as Outcome;
	}
});

const themes = outcomes
	.flatMap((o) => (o.status === 'ok' || o.status === 'last-good' ? [o.theme] : []))
	.sort((a, b) => a.name.localeCompare(b.name, 'en'));

const catalog = Catalog.parse({
	schema_version: CATALOG_SCHEMA_VERSION,
	generated_at: now,
	omarchy_min: OMARCHY_MIN_VERSION,
	themes,
	collections: listedCollections(
		overrides.collections,
		themes.map((t) => t.slug)
	)
});
const min = CatalogMin.parse({
	schema_version: CATALOG_SCHEMA_VERSION,
	generated_at: now,
	omarchy_min: OMARCHY_MIN_VERSION,
	collections: catalog.collections,
	themes: themes.map((t): CatalogMinTheme => ({
		slug: t.slug,
		name: t.name,
		repo: t.repo,
		author: t.author.login,
		mode: t.mode,
		hue: t.hue,
		commit: t.commit,
		featured: t.featured,
		install: t.install,
		thumb: t.preview.thumb,
		accent: t.colors.accent!,
		background: t.colors.background!,
		...(t.colors.foreground ? { foreground: t.colors.foreground } : {}),
		stars: t.stars,
		added_at: t.added_at,
		tags: t.tags,
		has_video: t.backgrounds.has_video,
		...(t.supertheme !== undefined ? { supertheme: t.supertheme } : {}),
		...(t.omarchy_min ? { omarchy_min: t.omarchy_min } : {})
	}))
});

const catalogJson = JSON.stringify(catalog);
const catalogSha = createHash('sha256').update(catalogJson).digest('hex');
const minJson = JSON.stringify(min);
const minSha = createHash('sha256').update(minJson).digest('hex');
const manifest = CatalogManifest.parse({
	schema_version: CATALOG_SCHEMA_VERSION,
	generated_at: now,
	omarchy_min: OMARCHY_MIN_VERSION,
	theme_count: themes.length,
	files: {
		catalog: { path: 'catalog.json', sha256: catalogSha },
		catalog_min: { path: 'catalog.min.json', sha256: minSha }
	}
});
await writeFile(join(OUT, 'catalog.json'), catalogJson);
await writeFile(join(OUT, 'catalog.json.sha256'), catalogSha + '\n');
await writeFile(join(OUT, 'catalog.min.json'), minJson);
await writeFile(join(OUT, 'catalog.min.json.sha256'), minSha + '\n');
await writeFile(join(OUT, 'manifest.json'), JSON.stringify(manifest));
await mapLimit(themes, 16, (t) =>
	writeFile(join(OUT, 'themes', `${t.slug}.json`), JSON.stringify(t))
);

// Prune stale .work/cache and .work/previews entries on full builds.
if (!only) {
	const liveRegistry = new Set(allSlugs);
	const keepPreviewShas = new Map<string, Set<string>>();
	for (const file of await readdir(CACHE_DIR)) {
		if (!file.endsWith('.json')) continue;
		const slug = file.slice(0, -5);
		const p = join(CACHE_DIR, file);
		if (!liveRegistry.has(slug)) {
			await rm(p, { force: true });
			continue;
		}
		const rec = await readJsonOr<CacheRecord | null>(p, null);
		const shas = new Set<string>();
		if (rec?.sha) shas.add(rec.sha);
		if (rec?.lastGood?.commit) shas.add(rec.lastGood.commit);
		keepPreviewShas.set(slug, shas);
	}
	for (const slug of await readdir(PREVIEW_CACHE)) {
		const slugDir = join(PREVIEW_CACHE, slug);
		const keep = keepPreviewShas.get(slug);
		if (!liveRegistry.has(slug) || !keep) {
			await rm(slugDir, { recursive: true, force: true });
			continue;
		}
		for (const sha of await readdir(slugDir)) {
			if (!keep.has(sha)) await rm(join(slugDir, sha), { recursive: true, force: true });
		}
	}
}

const report = {
	generated_at: now,
	counts: Object.fromEntries(
		(['ok', 'last-good', 'excluded', 'hidden', 'missing'] as const).map((s) => [
			s,
			outcomes.filter((o) => o.status === s).length
		])
	),
	problems: outcomes.filter((o) => o.status !== 'ok' && o.status !== 'hidden'),
	hidden: Object.fromEntries(
		outcomes.flatMap((o) => (o.status === 'hidden' ? [[o.slug, o.reason]] : []))
	),
	warnings: Object.fromEntries(
		// what the catalog says, which includes a curator's flag on a theme with no other warning
		outcomes.flatMap((o) =>
			o.status === 'ok' && o.theme.warnings.length ? [[o.slug, o.theme.warnings]] : []
		)
	),
	previous_commits: Object.fromEntries((published?.themes ?? []).map((t) => [t.slug, t.commit]))
};
// For maintainers (run summary and saved run files), not published: it sits outside dist/v1/.
await writeJson(join(DIST_DIR, 'report.json'), report);
await writeFile(
	SUMMARY_PATH,
	renderBuildSummary({
		generatedAt: now,
		counts: report.counts,
		problems: report.problems,
		repos: Object.fromEntries(entries.map((e) => [e.slug, e.repo]))
	}) + '\n'
);

log(`\nCatalog: ${themes.length} themes → ${OUT}`);
log(
	`  ok ${report.counts.ok} · last-good ${report.counts['last-good']} · excluded ${report.counts.excluded} · hidden ${report.counts.hidden} · missing ${report.counts.missing}`
);
for (const p of report.problems) {
	const detail = 'errors' in p ? p.errors.slice(0, 3).join(' | ') : 'reason' in p ? p.reason : '';
	log(`  - ${p.slug} [${p.status}] ${detail}`);
}

// ── change digest ────────────────────────────────────────────────────────
// What this build changes for people installing themes, for maintainers to skim: the workflow
// puts it in the run summary and, when something changed, on the pinned "Catalog changes" issue.
if (!only) {
	const before = new Map(published?.themes.map((t) => [t.slug, t]));
	const moved = themes.filter((t) => {
		const prev = before.get(t.slug);
		return prev && prev.commit !== t.commit;
	});
	const changes: Record<string, FileChange[] | null> = {};
	await mapLimit(moved, CONCURRENCY, async (t) => {
		const prev = before.get(t.slug)!;
		const files = await gh.compare(t.repo, prev.commit, t.commit).catch(() => null);
		changes[t.slug] = files && installedChanges(files, prev, t);
	});
	const dropReasons: Record<string, string> = {};
	for (const o of outcomes) {
		// The digest is a public issue comment; the curator's reason stays in report.json.
		if (o.status === 'hidden') dropReasons[o.slug] = 'hidden by a curator';
		else if (o.status === 'missing') dropReasons[o.slug] = 'repository is missing or private';
		else if (o.status === 'excluded')
			dropReasons[o.slug] = o.errors.length ? o.errors.slice(0, 2).join('; ') : o.reason;
	}
	const input = {
		generatedAt: now,
		previous: published,
		current: themes,
		dropReasons,
		changes,
		siteUrl: SITE_URL
	};
	await writeFile(DIGEST_PATH, renderDigest(input, ISSUE_COMMENT_LIMIT).markdown + '\n');
	await writeFile(DIGEST_FULL_PATH, renderDigest(input).markdown + '\n');
	log(`\nDigest: ${DIGEST_PATH}`);
}
