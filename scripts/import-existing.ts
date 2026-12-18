/**
 * Import the community theme list from omarchy.org/themes (omacom/omarchy-site).
 *
 *   node scripts/import-existing.ts            # writes themes/*.json
 *   node scripts/import-existing.ts --dry-run  # validates, writes nothing
 *
 * The source is the live page, `themes/index.html`. The older `src/data/themes.json` stopped
 * being updated in November 2025 and lists fewer than half of the themes on the page.
 *
 * Existing registry entries are never overwritten. A repository already in the registry (by URL,
 * by `repo_id`, or after a GitHub rename) is left alone, and so is one whose imported entry a
 * maintainer deleted earlier (found in git history). Everything else is pinned to its `repo_id`,
 * given an install name the way a submission is (`assignSlug`: `<derived>-<owner>` when the name
 * is taken), and validated like the catalog build does; only themes that pass are written, so the
 * import lists nobody who would be dropped from the catalog on the next build.
 */
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { RegistryEntry } from '@omarchy-themes/schema';
import {
	GithubClient,
	assignSlug,
	canonicalRepoUrl,
	cloneRepo,
	isValidSlug,
	validateTheme,
	type RepoMeta
} from '@omarchy-themes/validator';
import {
	ROOT,
	THEMES_DIR,
	githubToken,
	loadRegistry,
	log,
	mapLimit,
	probeImage,
	today,
	writeJson
} from './lib.ts';

const SOURCE = 'https://raw.githubusercontent.com/omacom/omarchy-site/master/themes/index.html';

const dryRun = process.argv.includes('--dry-run');

interface SiteTheme {
	repo: string;
	name: string;
}

/** Every `<figure class="themes__theme">` on the page: its link and its caption. */
function parseThemesPage(html: string): SiteTheme[] {
	const themes: SiteTheme[] = [];
	const figures = html.matchAll(/<figure class="themes__theme">([\s\S]*?)<\/figure>/g);
	for (const [, body] of figures) {
		const cap = /<figcaption>\s*<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(body!);
		if (cap) themes.push({ repo: cap[1]!.trim(), name: decodeEntities(cap[2]!).trim() });
	}
	return themes;
}

function decodeEntities(s: string): string {
	return s
		.replace(/<[^>]+>/g, '')
		.replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
		.replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&apos;/g, "'")
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&amp;/g, '&');
}

/** Repositories whose entry was deleted from themes/ at some point: a maintainer's decision. */
async function removedRepos(): Promise<Set<string>> {
	try {
		const { stdout } = await promisify(execFile)(
			'git',
			['log', '--diff-filter=D', '-p', '--format=', '--', 'themes/'],
			{ cwd: ROOT, maxBuffer: 64 * 1024 * 1024 }
		);
		return new Set(
			[...stdout.matchAll(/^-\s*"repo":\s*"([^"]+)"/gm)].map(([, r]) => r!.toLowerCase())
		);
	} catch {
		log('No git history available; previously removed themes are not excluded');
		return new Set();
	}
}

const res = await fetch(SOURCE);
if (!res.ok) throw new Error(`Fetch ${SOURCE}: ${res.status}`);
const site = parseThemesPage(await res.text());
log(`Fetched ${site.length} themes from omarchy.org/themes`);

const registry = await loadRegistry();
const listedRepos = new Map(registry.map((e) => [e.repo.toLowerCase(), e.slug]));
const listedIds = new Map(registry.flatMap((e) => (e.repo_id ? [[e.repo_id, e.slug]] : [])));
const removed = await removedRepos();
const gh = new GithubClient({ token: githubToken() });

const skipped: string[] = [];
const taken = registry.map((e) => e.slug);
const seen = new Set<string>();
const planned: { slug: string; repo: string; name: string; meta: RepoMeta }[] = [];
let kept = 0;

// Sequential, so each install name is assigned knowing the ones before it.
for (const t of site) {
	const canon = canonicalRepoUrl(t.repo);
	if (!canon) {
		skipped.push(`${t.name}: not a GitHub repo (${t.repo})`);
		continue;
	}
	if (seen.has(canon.toLowerCase())) continue;
	seen.add(canon.toLowerCase());
	if (listedRepos.has(canon.toLowerCase())) {
		kept++;
		continue;
	}
	if (removed.has(canon.toLowerCase())) {
		skipped.push(`${t.name}: removed from the registry earlier (${canon})`);
		continue;
	}
	const meta = await gh.repo(canon);
	if (meta.missing) {
		skipped.push(`${t.name}: GitHub cannot find ${canon}`);
		continue;
	}
	const repo = meta.movedTo ?? canon;
	const already = listedIds.get(meta.id) ?? listedRepos.get(repo.toLowerCase());
	if (already) {
		kept++;
		continue;
	}
	if (removed.has(repo.toLowerCase())) {
		skipped.push(`${t.name}: removed from the registry earlier (${repo})`);
		continue;
	}
	if (seen.has(repo.toLowerCase()) && repo !== canon) continue;
	seen.add(repo.toLowerCase());
	const slug = assignSlug(repo, meta.owner, taken);
	if (!isValidSlug(slug)) {
		skipped.push(`${t.name}: repo name gives unusable install name "${slug}"`);
		continue;
	}
	taken.push(slug);
	planned.push({ slug, repo, name: t.name, meta });
}

log(`${kept} already listed, ${planned.length} to validate`);

const results = await mapLimit(planned, 6, async (p) => {
	try {
		const co = await cloneRepo(p.repo);
		try {
			const report = await validateTheme({
				dir: co.dir,
				repoUrl: p.repo,
				slug: p.slug,
				meta: p.meta,
				takenSlugs: taken.filter((s) => s !== p.slug),
				probeImage
			});
			return { ...p, errors: report.errors.map((e) => e.code) };
		} finally {
			await co.cleanup();
		}
	} catch (e) {
		return { ...p, errors: [`CLONE_FAILED (${(e as Error).message.split('\n')[0]})`] };
	}
});

let added = 0;
for (const r of results) {
	if (r.errors.length) {
		skipped.push(`${r.name}: fails validation (${[...new Set(r.errors)].join(', ')}) ${r.repo}`);
		continue;
	}
	const entry = RegistryEntry.parse({
		slug: r.slug,
		repo: r.repo,
		repo_id: r.meta.id,
		name: r.name,
		submitted_by: 'import',
		added_at: today()
	});
	if (dryRun) log(`+ ${entry.slug}  ${entry.repo}`);
	else await writeJson(join(THEMES_DIR, `${entry.slug}.json`), entry);
	added++;
}

log(
	`\n${dryRun ? 'Would add' : 'Added'} ${added}, kept ${kept} already listed, skipped ${skipped.length}`
);
for (const s of skipped) log(`  - ${s}`);
