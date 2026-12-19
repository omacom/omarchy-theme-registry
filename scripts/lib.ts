import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { Overrides, RegistryEntry, type RegistryEntry as Entry } from '@omarchy-themes/schema';
import type { DigestTheme, ImageSample } from '@omarchy-themes/validator';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const THEMES_DIR = join(ROOT, 'themes');
export const OVERRIDES_DIR = join(ROOT, 'overrides');
export const DIST_DIR = join(ROOT, 'dist');
export const WORK_DIR = join(ROOT, '.work');

export const CDN_BASE_URL = (process.env.CDN_BASE_URL ?? 'https://cdn.themes.omarchy.org').replace(
	/\/$/,
	''
);

/** This repository on GitHub: where submissions, their pull requests and notices live. */
export const REGISTRY_REPO = process.env.GITHUB_REPOSITORY ?? 'omacom/omarchy-theme-registry';

/** The marketplace site, for links in the build digest. */
export const SITE_URL = (process.env.SITE_URL ?? 'https://themes.omarchy.org').replace(/\/$/, '');

/** Where the build writes its change digest: capped for the pinned issue, and in full. */
export const DIGEST_PATH = join(WORK_DIR, 'digest.md');
export const DIGEST_FULL_PATH = join(WORK_DIR, 'digest-full.md');

/**
 * The catalog live on the CDN before this build, read loosely: only the fields the digest needs,
 * so an older catalog shape still compares. Null when it cannot be fetched or read.
 */
export async function fetchPublishedCatalog(): Promise<{
	generated_at: string;
	themes: DigestTheme[];
} | null> {
	try {
		const res = await fetch(`${CDN_BASE_URL}/v1/catalog.json`, {
			signal: AbortSignal.timeout(20_000)
		});
		if (!res.ok) return null;
		const j = (await res.json()) as { generated_at?: unknown; themes?: unknown };
		if (typeof j.generated_at !== 'string' || !Array.isArray(j.themes)) return null;
		const themes = (j.themes as Partial<DigestTheme>[]).filter(
			(t): t is DigestTheme =>
				typeof t.slug === 'string' &&
				typeof t.commit === 'string' &&
				typeof t.preview?.thumb === 'string' &&
				typeof t.author?.login === 'string' &&
				Array.isArray(t.installed_files)
		);
		return { generated_at: j.generated_at, themes };
	} catch {
		return null;
	}
}

/**
 * The code a validation report depends on: the validator modules `validateTheme` runs and the
 * schema with its mirrored Omarchy constants. The build keeps a cached report only while this is
 * unchanged, so a rule change (or a fixed false positive) reaches every theme on the next build,
 * not only those whose artist happens to push.
 */
const VALIDATION_SOURCES = [
	'packages/validator/src/validate.ts',
	'packages/validator/src/inspect.ts',
	'packages/validator/src/palette.ts',
	'packages/validator/src/preview-match.ts',
	'packages/validator/src/slug.ts',
	'packages/schema/src/constants.ts',
	'packages/schema/src/index.ts'
];

export async function validatorVersion(): Promise<string> {
	const hash = createHash('sha256');
	for (const f of VALIDATION_SOURCES) hash.update(f).update(await readFile(join(ROOT, f)));
	return hash.digest('hex').slice(0, 16);
}

export function githubToken(): string | undefined {
	return process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
}

export async function readJson<T>(path: string): Promise<T> {
	return JSON.parse(await readFile(path, 'utf8')) as T;
}

export async function readJsonOr<T>(path: string, fallback: T): Promise<T> {
	try {
		return await readJson<T>(path);
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
		throw e;
	}
}

export async function writeJson(path: string, value: unknown, pretty = true): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, pretty ? JSON.stringify(value, null, '\t') + '\n' : JSON.stringify(value));
}

/** Load and validate every `themes/<slug>.json`. Throws on any invalid file so CI fails loudly. */
export async function loadRegistry(): Promise<Entry[]> {
	const files = (await readdir(THEMES_DIR)).filter((f) => f.endsWith('.json')).sort();
	const entries: Entry[] = [];
	const problems: string[] = [];
	const seenRepos = new Map<string, string>();
	for (const file of files) {
		const raw = await readJson<unknown>(join(THEMES_DIR, file));
		const parsed = RegistryEntry.safeParse(raw);
		if (!parsed.success) {
			problems.push(
				`${file}: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`
			);
			continue;
		}
		const entry = parsed.data;
		if (`${entry.slug}.json` !== file)
			problems.push(`${file}: slug "${entry.slug}" does not match filename`);
		const repoKey = entry.repo.toLowerCase();
		const dup = seenRepos.get(repoKey);
		if (dup) problems.push(`${file}: repo already listed by ${dup}.json`);
		seenRepos.set(repoKey, entry.slug);
		entries.push(entry);
	}
	if (problems.length) throw new Error(`Registry problems:\n- ${problems.join('\n- ')}`);
	return entries;
}

export async function loadOverrides(): Promise<Overrides> {
	const featured = await readJsonOr<string[]>(join(OVERRIDES_DIR, 'featured.json'), []);
	const hidden = await readJsonOr<Record<string, string>>(join(OVERRIDES_DIR, 'hidden.json'), {});
	const wallpaper_previews = await readJsonOr<Record<string, string>>(
		join(OVERRIDES_DIR, 'wallpaper-previews.json'),
		{}
	);
	const collections = await readJsonOr<unknown[]>(join(OVERRIDES_DIR, 'collections.json'), []);
	return Overrides.parse({ featured, hidden, wallpaper_previews, collections });
}

export async function probeImage(
	absPath: string
): Promise<{ width: number; height: number } | null> {
	try {
		const m = await sharp(absPath, { limitInputPixels: false }).metadata();
		if (!m.width || !m.height) return null;
		return { width: m.width, height: m.height };
	} catch {
		return null;
	}
}

/** `ValidateOptions.sampleImage`: the image fitted inside `size`×`size`, as raw RGB. */
export async function sampleImage(absPath: string, size: number): Promise<ImageSample | null> {
	try {
		// No pixel limit of our own: wallpapers over LIMITS.imagePixels are listed today, and one
		// of those is as likely to be the preview as any other.
		const { data, info } = await sharp(absPath)
			.rotate()
			.resize(size, size, { fit: 'inside' })
			.flatten({ background: '#000000' })
			.toColourspace('srgb')
			.raw()
			.toBuffer({ resolveWithObject: true });
		if (info.channels !== 3) return null;
		return { width: info.width, height: info.height, data: new Uint8Array(data) };
	} catch {
		return null;
	}
}

export interface ProcessedPreview {
	files: { name: string; buffer: Buffer }[];
	width: number;
	height: number;
	placeholder: string;
}

/** 1200×675 and 480×270 WebP covers plus a dominant colour. */
export async function processPreview(input: string | Buffer): Promise<ProcessedPreview> {
	const base = sharp(input, { limitInputPixels: 40_000_000 }).rotate();
	const { dominant } = await base.clone().stats();
	const placeholder =
		'#' + [dominant.r, dominant.g, dominant.b].map((n) => n.toString(16).padStart(2, '0')).join('');
	const make = (w: number, h: number) =>
		base
			.clone()
			.resize(w, h, { fit: 'cover', position: 'centre', withoutEnlargement: false })
			.webp({ quality: 80, effort: 5 })
			.toBuffer();
	const [full, thumb] = await Promise.all([make(1200, 675), make(480, 270)]);
	return {
		files: [
			{ name: '1200.webp', buffer: full },
			{ name: '480.webp', buffer: thumb }
		],
		width: 1200,
		height: 675,
		placeholder
	};
}

/** Run `fn` over `items` with at most `limit` in flight. Preserves order of results. */
export async function mapLimit<T, R>(
	items: T[],
	limit: number,
	fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let next = 0;
	async function worker() {
		while (next < items.length) {
			const i = next++;
			results[i] = await fn(items[i]!, i);
		}
	}
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
	return results;
}

export function today(): string {
	return new Date().toISOString().slice(0, 10);
}

export function log(...args: unknown[]): void {
	console.error(...args);
}
