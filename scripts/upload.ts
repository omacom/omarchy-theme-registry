/**
 * Sync dist/v1/ to the R2 bucket (S3 API), so the bucket holds only what is live. Only changed
 * objects are uploaded; preview objects live under an immutable per-commit key so they get a
 * long cache lifetime, JSON gets a short one.
 *
 * After uploading, anything under v1/ that this build did not produce is deleted: the files of a
 * theme that left the catalog, and anything no longer published. Every submitted theme stays in
 * themes/ in this repo; only what is live is on the CDN. Previews of older commits of a listed
 * theme are kept, because the "Catalog changes" issue shows them as the "before" image.
 *
 * A build that lists far fewer themes than the bucket does is refused before anything is sent,
 * so a broken build cannot replace the live catalog or empty the bucket.
 *
 * Env: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET
 *   node scripts/upload.ts             # upload, then prune
 *   node scripts/upload.ts --dry-run   # say what would change (lists the bucket if the R2_* env is set)
 *   node scripts/upload.ts --force     # publish even though the catalog shrank sharply
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, extname } from 'node:path';
import {
	DeleteObjectsCommand,
	ListObjectsV2Command,
	PutObjectCommand,
	S3Client
} from '@aws-sdk/client-s3';
import { DIST_DIR, log, mapLimit, readJsonOr } from './lib.ts';
import {
	normalizeEtag,
	selectStaleKeys,
	shouldUpload,
	themeSlugFromKey,
	type ExistingObject
} from './upload-helpers.ts';

const dryRun = process.argv.includes('--dry-run');
const force = process.argv.includes('--force');

/**
 * A build that loses more than this share of the themes already on the bucket, and more than a
 * handful of them, is more likely broken (a GitHub outage, a bad release) than a run of artists
 * breaking their repos at once. It is refused: nothing is uploaded or deleted, and the step fails.
 */
const MAX_SHRINK = 0.1;
const MAX_SHRINK_COUNT = 5;

const R2_ENV = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'] as const;
const missingEnv = R2_ENV.filter((k) => !process.env[k]);
if (missingEnv.length && !dryRun) throw new Error(`Missing env ${missingEnv.join(', ')}`);
const bucket = process.env.R2_BUCKET ?? '';
const client = missingEnv.length
	? null
	: new S3Client({
			region: 'auto',
			maxAttempts: 5,
			endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
			credentials: {
				accessKeyId: process.env.R2_ACCESS_KEY_ID!,
				secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!
			}
		});

const CONTENT_TYPES: Record<string, string> = {
	'.json': 'application/json; charset=utf-8',
	'.webp': 'image/webp',
	'.sha256': 'text/plain; charset=utf-8'
};

async function* walk(dir: string): AsyncGenerator<string> {
	for (const e of await readdir(dir, { withFileTypes: true })) {
		const p = join(dir, e.name);
		if (e.isDirectory()) yield* walk(p);
		else yield p;
	}
}

// Only v1/ is published; dist/report.json and anything else beside it is for maintainers.
const files: string[] = [];
for await (const f of walk(join(DIST_DIR, 'v1'))) files.push(f);
const keyOf = (abs: string) => relative(DIST_DIR, abs).split('\\').join('/');

// ── what is live now ─────────────────────────────────────────────────────
const built = new Set(files.map(keyOf));
const live = new Set(
	[...built].flatMap((k) => {
		const slug = themeSlugFromKey(k);
		return slug ? [slug] : [];
	})
);

const existingObjects: ExistingObject[] = [];
const existingEtags = new Map<string, string>();
let protectedCommits = new Map<string, string>();
if (client) {
	let token: string | undefined;
	do {
		const page = await client.send(
			new ListObjectsV2Command({ Bucket: bucket, Prefix: 'v1/', ContinuationToken: token })
		);
		for (const o of page.Contents ?? []) {
			if (!o.Key) continue;
			const etag = normalizeEtag(o.ETag);
			if (etag) existingEtags.set(o.Key, etag);
			existingObjects.push({
				key: o.Key,
				...(etag ? { etag } : {}),
				...(o.LastModified ? { lastModified: o.LastModified } : {})
			});
		}
		token = page.NextContinuationToken;
	} while (token);

	const listedBefore = existingObjects.filter((o) => themeSlugFromKey(o.key) !== null).length;
	// Themes left out only for their preview are a dated rule taking effect (PREVIEW_REQUIRED_FROM),
	// which can take many off at once; they are not the accident this guards against.
	// Only those live until now count: one left out by an earlier build is not lost by this one.
	const report = await readJsonOr<{
		problems?: { slug: string; status: string; errors?: string[] }[];
		previous_commits?: Record<string, string>;
	}>(join(DIST_DIR, 'report.json'), {});
	protectedCommits = new Map(Object.entries(report.previous_commits ?? {}));
	const liveBefore = new Set(existingObjects.map((o) => o.key));
	const forPreview = (report.problems ?? []).filter(
		(p) =>
			p.status === 'excluded' &&
			p.errors?.length &&
			p.errors.every((e) => e.startsWith('PREVIEW_IS_WALLPAPER')) &&
			liveBefore.has(`v1/themes/${p.slug}.json`)
	).length;
	const lost = listedBefore - live.size - forPreview;
	if (!force && lost > MAX_SHRINK_COUNT && lost > listedBefore * MAX_SHRINK) {
		log(
			`Refusing to publish: this build lists ${live.size} themes, ${listedBefore - live.size} fewer than the ${listedBefore} live now (${forPreview} of them left out for their preview, which is expected). ` +
				'That looks like a broken build rather than artists; the live catalog is left as it is. ' +
				'Run with --force if the drop is intended.'
		);
		process.exit(1);
	}
}

// In phases, each finished before the next starts: previews, so no JSON references a missing
// image; the per-theme files; the catalogs; and manifest/hashes last, so they never describe a
// catalog that is not up yet.
const phase = (k: string) =>
	k.endsWith('.sha256') || k === 'v1/manifest.json'
		? 3
		: k.startsWith('v1/catalog')
			? 2
			: k.endsWith('.json')
				? 1
				: 0;

let uploaded = 0;
let skipped = 0;
for (const p of [0, 1, 2, 3]) {
	await mapLimit(
		files.filter((f) => phase(keyOf(f)) === p),
		8,
		async (abs) => {
			const key = keyOf(abs);
			const immutable = key.includes('/previews/');
			// Immutable content-addressed previews skip disk read, MD5 hashing, and HeadObject when present.
			if (!dryRun && immutable && !shouldUpload(key, existingEtags)) {
				skipped++;
				return;
			}
			const cacheControl = immutable
				? 'public, max-age=31536000, immutable'
				: 'public, max-age=300, stale-while-revalidate=3600';
			if (dryRun) {
				if (client && immutable && !shouldUpload(key, existingEtags)) {
					skipped++;
					return;
				}
				const { size } = await stat(abs);
				log(`would upload ${key} (${size} B, ${cacheControl})`);
			} else {
				const body = await readFile(abs);
				const md5 = createHash('md5').update(body).digest('hex');
				if (!shouldUpload(key, existingEtags, md5)) {
					skipped++;
					return;
				}
				await client!.send(
					new PutObjectCommand({
						Bucket: bucket,
						Key: key,
						Body: body,
						ContentType: CONTENT_TYPES[extname(key)] ?? 'application/octet-stream',
						CacheControl: cacheControl
					})
				);
			}
			uploaded++;
		}
	);
}
log(`${dryRun ? 'Would upload' : 'Uploaded'} ${uploaded}, unchanged ${skipped}`);

// ── prune ────────────────────────────────────────────────────────────────
if (!client) {
	log('Prune skipped: listing the bucket needs the R2_* env.');
	process.exit(0);
}

const stale = selectStaleKeys(existingObjects, built, live, protectedCommits);

if (dryRun) {
	for (const key of stale) log(`would delete ${key}`);
} else {
	for (let i = 0; i < stale.length; i += 1000) {
		const batch = stale.slice(i, i + 1000);
		const res = await client.send(
			new DeleteObjectsCommand({
				Bucket: bucket,
				Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true }
			})
		);
		if (res.Errors?.length)
			throw new Error(
				`Could not delete ${res.Errors.length} objects: ${res.Errors.slice(0, 3)
					.map((e) => `${e.Key} (${e.Message})`)
					.join(', ')}`
			);
	}
}
log(`${dryRun ? 'Would delete' : 'Deleted'} ${stale.length} objects no longer live`);
