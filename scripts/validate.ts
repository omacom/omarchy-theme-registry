/**
 * Validate one or more themes exactly the way the catalog build does.
 *
 *   node scripts/validate.ts https://github.com/owner/omarchy-x-theme   # any repo, listed or not
 *   node scripts/validate.ts x                                            # a registry slug
 *   node scripts/validate.ts --changed                                    # entries changed vs origin/master, and overrides/ (CI)
 *   node scripts/validate.ts --json                                       # machine-readable output
 *
 * Exit code 1 if any theme has errors.
 */
import { execFile } from 'node:child_process';
import { basename } from 'node:path';
import { promisify } from 'node:util';
import {
	GithubClient,
	canonicalRepoUrl,
	cloneRepo,
	deriveSlug,
	reportToMarkdown,
	previewRequired,
	validateTheme
} from '@omarchy-themes/validator';
import type { ValidationReport } from '@omarchy-themes/schema';
import { githubToken, loadOverrides, loadRegistry, log, probeImage, sampleImage } from './lib.ts';

const exec = promisify(execFile);
const args = process.argv.slice(2);
const json = args.includes('--json');
const targets = args.filter((a) => !a.startsWith('--'));

const registry = await loadRegistry();
const bySlug = new Map(registry.map((e) => [e.slug, e]));

// The build fails on overrides it cannot parse and silently ignores a slug it does not know, so
// catch both before they merge.
async function overrideProblems(): Promise<string[]> {
	let overrides;
	try {
		overrides = await loadOverrides();
	} catch (e) {
		return [`overrides/ does not parse: ${(e as Error).message}`];
	}
	const unknown = (file: string, slugs: string[]) =>
		slugs.filter((s) => !bySlug.has(s)).map((s) => `${file}: \`${s}\` is not in themes/`);
	return [
		...unknown('hidden.json', Object.keys(overrides.hidden)),
		...unknown('wallpaper-previews.json', Object.keys(overrides.wallpaper_previews)),
		...overrides.collections.flatMap((c) => [
			...unknown(`collections.json (${c.slug})`, c.themes),
			...(new Set(c.themes).size < c.themes.length
				? [`collections.json (${c.slug}): a theme is listed twice`]
				: [])
		])
	];
}

let overridesOk = true;
const repos: { repo: string; slug: string | null }[] = [];
if (args.includes('--changed')) {
	const problems = await overrideProblems();
	if (problems.length) {
		overridesOk = false;
		if (!json) console.log(`## ❌ overrides/\n\n${problems.map((p) => `- ${p}`).join('\n')}\n`);
		else log(problems.join('\n'));
	}

	const { stdout } = await exec('git', [
		'diff',
		'--name-only',
		'--diff-filter=AM',
		'origin/master...HEAD',
		'--',
		'themes/'
	]);
	for (const f of stdout.split('\n').filter(Boolean)) {
		const slug = basename(f, '.json');
		const e = bySlug.get(slug);
		if (e) repos.push({ repo: e.repo, slug });
	}
} else {
	for (const t of targets) {
		const e = bySlug.get(t);
		if (e) repos.push({ repo: e.repo, slug: e.slug });
		else {
			const canon = canonicalRepoUrl(t);
			if (!canon) throw new Error(`Not a slug or GitHub URL: ${t}`);
			const slug = deriveSlug(canon);
			repos.push({ repo: canon, slug: bySlug.has(slug) ? slug : null });
		}
	}
}
if (!repos.length) {
	log('No theme entries to validate.');
	process.exit(overridesOk ? 0 : 1);
}

const gh = new GithubClient({ token: githubToken() });
const results: { repo: string; report: ValidationReport }[] = [];

for (const { repo, slug } of repos) {
	const meta = await gh.repo(repo);
	let report: ValidationReport;
	if (meta.missing) {
		report = {
			ok: false,
			errors: [{ code: 'REPO_MISSING', message: 'Repository does not exist or is not public.' }],
			warnings: [],
			facts: {
				slug: null,
				mode: null,
				modes: [],
				hue: null,
				colors: null,
				palette_source: null,
				palette_complete: false,
				generation: null,
				pieces: [],
				ignored_on_install: [],
				backgrounds: { count: 0, has_video: false, total_bytes: 0 },
				preview_path: null,
				preview_blob: null,
				installed_files: [],
				has_readme: false,
				has_license_file: false,
				file_count: 0,
				total_bytes: 0
			}
		};
	} else {
		// A listed theme is held to the repository its entry pins, as in the catalog build.
		const entry = slug ? bySlug.get(slug) : undefined;
		const listed = entry && entry.repo.toLowerCase() === repo.toLowerCase();
		const co = await cloneRepo(repo);
		try {
			report = await validateTheme({
				dir: co.dir,
				repoUrl: repo,
				meta,
				...(listed ? { slug: entry.slug, expectedRepoId: entry.repo_id ?? null } : {}),
				...(listed && entry.accepted_preview ? { acceptedPreview: entry.accepted_preview } : {}),
				takenSlugs: registry.filter((e) => e.slug !== slug).map((e) => e.slug),
				probeImage,
				sampleImage,
				// Not listed yet: judge it as the submission form would. Listed themes are held to
				// the preview rule from PREVIEW_REQUIRED_FROM, as in the build.
				submission: !listed || previewRequired()
			});
		} finally {
			await co.cleanup();
		}
	}
	results.push({ repo, report });
	if (!json) console.log(reportToMarkdown(report, repo) + '\n');
}

if (json) console.log(JSON.stringify(results, null, 2));
process.exit(overridesOk && results.every((r) => r.report.ok) ? 0 : 1);
