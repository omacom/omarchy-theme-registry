/**
 * Tell artists when their listed theme is left out of the catalog, and when it is back; and ask
 * artists whose preview is just the wallpaper for a screenshot, once.
 * Runs after the catalog build and upload; see `packages/validator/src/health.ts` for the rules.
 *
 *   node scripts/notify-artists.ts                # post
 *   node scripts/notify-artists.ts --dry-run      # print what it would post, change nothing
 *   node scripts/notify-artists.ts --max-new 5    # first not-listed notices per run (default 10)
 *   node scripts/notify-artists.ts --max-nudges 0 # artists asked for a real preview per run (default 10; 0 = none)
 *
 * Env: GITHUB_TOKEN (issues: write), GITHUB_REPOSITORY (default omacom/omarchy-theme-registry).
 * Reads dist/report.json and dist/v1/catalog.json from the build.
 */
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
	BROKEN_LABEL,
	PREVIEW_CODE,
	PREVIEW_LABEL,
	canonicalRepoUrl,
	codesFromMarker,
	parseIssueForm,
	nudgeFromMarkers,
	planHealth,
	planNudges,
	repoOwnerAndName,
	type BrokenTheme,
	type HealthIssue,
	type NudgeIssue,
	type NudgeTheme
} from '@omarchy-themes/validator';
import {
	DIST_DIR,
	REGISTRY_REPO as REPO,
	SITE_URL,
	githubToken,
	loadRegistry,
	log,
	readJson
} from './lib.ts';

const { values: args } = parseArgs({
	options: {
		'dry-run': { type: 'boolean', default: false },
		'max-new': { type: 'string', default: '10' },
		'max-nudges': { type: 'string', default: '10' }
	}
});
const dryRun = args['dry-run'];
const token = githubToken();
if (!token) throw new Error('GITHUB_TOKEN is required');

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
	const res = await fetch(`https://api.github.com${path}`, {
		method,
		headers: {
			accept: 'application/vnd.github+json',
			authorization: `Bearer ${token}`,
			'user-agent': 'omarchy-themes-registry',
			'x-github-api-version': '2022-11-28',
			...(body === undefined ? {} : { 'content-type': 'application/json' })
		},
		...(body === undefined ? {} : { body: JSON.stringify(body) })
	});
	if (!res.ok) throw new Error(`GitHub ${method} ${path}: ${res.status} ${await res.text()}`);
	return (res.status === 204 ? undefined : await res.json()) as T;
}

async function all<T>(path: string): Promise<T[]> {
	const out: T[] = [];
	for (let page = 1; ; page++) {
		const batch = await api<T[]>(
			'GET',
			`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`
		);
		out.push(...batch);
		if (batch.length < 100) return out;
	}
}

interface Issue {
	number: number;
	body: string | null;
	state: 'open' | 'closed';
	labels: { name: string }[];
	pull_request?: unknown;
}

// ── what the build found ─────────────────────────────────────────────────
const registry = await loadRegistry();
const bySlug = new Map(registry.map((e) => [e.slug, e]));
const report = await readJson<{
	problems: { slug: string; status: string; reason?: string; errors?: string[] }[];
	/** warning codes of the listed themes that have any */
	warnings?: Record<string, string[]>;
}>(join(DIST_DIR, 'report.json'));
const catalog = await readJson<{ themes: { slug: string; repo: string; stars: number }[] }>(
	join(DIST_DIR, 'v1', 'catalog.json')
);

/** The repo owner, and the submitter when that is someone else. */
function mentions(entry: { repo: string; submitted_by: string }): string[] {
	const owner = repoOwnerAndName(entry.repo).owner;
	const submitter = entry.submitted_by;
	const mention = [owner];
	if (submitter !== 'import' && submitter.toLowerCase() !== owner.toLowerCase())
		mention.push(submitter);
	return mention;
}

// Only failures the repository causes: not a build that could not reach GitHub, not a curator's hide.
const broken: BrokenTheme[] = report.problems.flatMap((p) => {
	const entry = bySlug.get(p.slug);
	const repoFault =
		p.status === 'missing' || (p.status === 'excluded' && p.reason === 'validation');
	if (!entry || !repoFault) return [];
	const mention = mentions(entry);
	return [
		{
			slug: p.slug,
			name: entry.name,
			repo: entry.repo,
			errors: p.errors ?? [],
			missing: p.status === 'missing',
			mention
		}
	];
});

// Listed themes whose preview is just the wallpaper.
const flagged: NudgeTheme[] = catalog.themes.flatMap((t) => {
	const entry = bySlug.get(t.slug);
	if (!entry || !report.warnings?.[t.slug]?.includes(PREVIEW_CODE)) return [];
	return [
		{
			slug: t.slug,
			name: entry.name,
			repo: entry.repo,
			owner: repoOwnerAndName(entry.repo).owner,
			stars: t.stars,
			mention: mentions(entry)
		}
	];
});

// ── what is already on GitHub ────────────────────────────────────────────
const repoOfIssue = (issue: Issue): string | null => {
	const body = issue.body ?? '';
	const form = parseIssueForm(body).repo;
	if (form) return canonicalRepoUrl(form);
	const slug = /<!-- theme-health slug=(\S+) /.exec(body)?.[1];
	return (slug && bySlug.get(slug)?.repo) || null;
};

// Closed ones too: an issue someone closed while the theme is still out is still its issue.
const issues: HealthIssue[] = [];
for (const issue of await all<Issue>(`/repos/${REPO}/issues?labels=${BROKEN_LABEL}&state=all`)) {
	if (issue.pull_request) continue;
	const repo = repoOfIssue(issue);
	if (!repo) continue;
	const comments = await all<{ body: string }>(`/repos/${REPO}/issues/${issue.number}/comments`);
	const text = [issue.body ?? '', ...comments.map((c) => c.body)].join('\n');
	issues.push({
		number: issue.number,
		repo,
		lastCodes: codesFromMarker(text),
		open: issue.state === 'open'
	});
}

// The published submission for a repo, or its latest one.
const submissionIssues = new Map<string, number>();
const submissions = (await all<Issue>(`/repos/${REPO}/issues?labels=submission&state=all`))
	.filter((i) => !i.pull_request)
	.sort((a, b) => a.number - b.number);
for (const issue of submissions) {
	const repo = repoOfIssue(issue);
	if (!repo) continue;
	const k = repo.toLowerCase();
	const published = issue.labels.some((l) => l.name === 'published');
	if (published || !submissionIssues.has(k)) submissionIssues.set(k, issue.number);
}

const actions = planHealth({
	broken,
	listed: catalog.themes,
	issues,
	submissionIssues,
	maxNew: Number(args['max-new']),
	siteUrl: SITE_URL
});

log(
	`${broken.length} themes not listed because of their repository; ${issues.length} ${BROKEN_LABEL} issues; ${actions.length} actions`
);

// Closed ones too: a theme is asked about once. Themes no longer in the registry are dropped,
// so one that was removed does not hold its artist's issue open.
const nudgeIssues: NudgeIssue[] = [];
for (const issue of await all<Issue>(`/repos/${REPO}/issues?labels=${PREVIEW_LABEL}&state=all`)) {
	if (issue.pull_request) continue;
	const comments = await all<{ body: string }>(`/repos/${REPO}/issues/${issue.number}/comments`);
	const marked = nudgeFromMarkers([issue.body ?? '', ...comments.map((c) => c.body)].join('\n'));
	if (!marked) continue;
	// Every theme it asked about has been removed since: nothing is left to ask for.
	if (issue.state === 'open' && marked.slugs.length && !marked.slugs.some((s) => bySlug.has(s))) {
		log(`preview close #${issue.number}: ${marked.slugs.join(', ')} no longer in the registry`);
		if (!dryRun) {
			await api('POST', `/repos/${REPO}/issues/${issue.number}/comments`, {
				body: `${marked.slugs.length > 1 ? 'These themes are' : 'This theme is'} no longer in the registry, so there is nothing left to do here.`
			});
			await api('PATCH', `/repos/${REPO}/issues/${issue.number}`, {
				state: 'closed',
				state_reason: 'not_planned'
			});
		}
	}
	nudgeIssues.push({
		number: issue.number,
		owner: marked.owner,
		slugs: marked.slugs.filter((slug) => bySlug.has(slug)),
		open: issue.state === 'open'
	});
}
const nudges = planNudges({
	flagged,
	listed: catalog.themes.map((t) => t.slug),
	issues: nudgeIssues,
	maxNew: Number(args['max-nudges']),
	siteUrl: SITE_URL
});
log(
	`${flagged.length} listed themes with a wallpaper for a preview; ${nudgeIssues.length} ${PREVIEW_LABEL} issues; ${nudges.length} actions`
);

// ── post ─────────────────────────────────────────────────────────────────
if (dryRun) {
	for (const a of actions) {
		const target = a.kind === 'open' ? `new issue "${a.title}"` : `#${a.issue}`;
		console.log(`\n=== ${a.kind} ${a.slug}: ${target}\n${a.body}`);
	}
	for (const a of nudges) {
		const target = a.kind === 'open' ? `new issue "${a.title}"` : `#${a.issue}`;
		console.log(`\n=== preview ${a.kind} ${a.owner} (${a.slugs.join(', ')}): ${target}\n${a.body}`);
	}
	process.exit(0);
}

if (actions.length) {
	await api('POST', `/repos/${REPO}/labels`, {
		name: BROKEN_LABEL,
		color: 'd93f0b',
		description: 'A listed theme left out of the catalog because of a problem in its repository'
	}).catch(() => {}); // already exists
}

for (const a of actions) {
	const issue = `/repos/${REPO}/issues`;
	switch (a.kind) {
		case 'open':
			await api('POST', issue, { title: a.title, body: a.body, labels: [BROKEN_LABEL] });
			break;
		case 'reopen':
			// Label first: submit.yml ignores reopened issues that carry it.
			await api('POST', `${issue}/${a.issue}/labels`, { labels: [BROKEN_LABEL] });
			await api('PATCH', `${issue}/${a.issue}`, { state: 'open' });
			await api('POST', `${issue}/${a.issue}/comments`, { body: a.body });
			break;
		case 'update':
			await api('POST', `${issue}/${a.issue}/comments`, { body: a.body });
			break;
		case 'resolve':
			await api('POST', `${issue}/${a.issue}/comments`, { body: a.body });
			await api('DELETE', `${issue}/${a.issue}/labels/${BROKEN_LABEL}`);
			await api('PATCH', `${issue}/${a.issue}`, { state: 'closed', state_reason: 'completed' });
			break;
	}
	log(`${a.kind} ${a.slug}${a.kind === 'open' ? '' : ` #${a.issue}`}`);
	// GitHub limits how fast content is created; stay well under it.
	await new Promise((r) => setTimeout(r, 2000));
}

if (nudges.some((a) => a.kind === 'open')) {
	await api('POST', `/repos/${REPO}/labels`, {
		name: PREVIEW_LABEL,
		color: 'fbca04',
		description:
			'Listed themes whose preview is just the wallpaper; the artist was asked for a screenshot'
	}).catch(() => {}); // already exists
}

for (const a of nudges) {
	const issue = `/repos/${REPO}/issues`;
	if (a.kind === 'open') {
		await api('POST', issue, { title: a.title, body: a.body, labels: [PREVIEW_LABEL] });
	} else {
		await api('POST', `${issue}/${a.issue}/comments`, { body: a.body });
		if (a.kind === 'resolve')
			await api('PATCH', `${issue}/${a.issue}`, { state: 'closed', state_reason: 'completed' });
	}
	log(
		`preview ${a.kind} ${a.owner}${a.kind === 'open' ? '' : ` #${a.issue}`}: ${a.slugs.join(', ')}`
	);
	await new Promise((r) => setTimeout(r, 2000));
}
