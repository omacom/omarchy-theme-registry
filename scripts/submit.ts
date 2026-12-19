/**
 * Turn a submission (issue form or flags) into a validated `themes/<slug>.json`.
 *
 *   node scripts/submit.ts --repo https://github.com/o/omarchy-x-theme --name "X" --submitted-by login
 *   node scripts/submit.ts --issue-body-file body.md --submitted-by login --write --json
 *
 * Prints a JSON result (with --json) or the Markdown report. Never exits non-zero for a bad
 * submission — the result's `ok` says whether an entry was produced — only for crashes.
 */
import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import {
	GithubClient,
	canonicalRepoUrl,
	cloneRepo,
	assignSlug,
	deriveSlug,
	parseIssueForm,
	rejectedPreviews,
	repoFindings,
	submissionComment,
	submissionPrBody,
	validateTheme,
	type IssueComment,
	type RejectedPreview
} from '@omarchy-themes/validator';
import { RegistryEntry, type Finding, type ValidationReport } from '@omarchy-themes/schema';
import {
	REGISTRY_REPO,
	THEMES_DIR,
	githubToken,
	loadRegistry,
	probeImage,
	sampleImage,
	writeJson
} from './lib.ts';

const { values: args } = parseArgs({
	options: {
		repo: { type: 'string' },
		name: { type: 'string' },
		'submitted-by': { type: 'string' },
		'issue-body-file': { type: 'string' },
		// a maintainer looked at the preview and accepts it (`/accept-preview` on the issue)
		'accept-preview': { type: 'boolean', default: false },
		// a maintainer looked at the preview and sends the submission back (`/reject-preview`)
		'reject-preview': { type: 'boolean', default: false },
		// what they wrote after the command, shown to the submitter
		'reject-reason': { type: 'string' },
		// the submission's issue: previews rejected earlier are read from its comments
		issue: { type: 'string' },
		write: { type: 'boolean', default: false },
		json: { type: 'boolean', default: false }
	}
});

interface Result {
	ok: boolean;
	slug: string | null;
	name: string | null;
	repo: string | null;
	submitted_by: string;
	/** submitter owns the repo (user) or is a public member of the owning org */
	owner_verified: boolean;
	/** what Omarchy derives from the repo name; differs from `slug` when that name was taken */
	derived_slug: string | null;
	/** set when this repo is already in the registry */
	existing_slug: string | null;
	entry: RegistryEntry | null;
	/** path written (with --write) */
	file: string | null;
	errors: Finding[];
	report: ValidationReport | null;
	markdown: string;
	/** description for the submission's pull request, when an entry was produced */
	pr_markdown: string | null;
}

const submittedBy = args['submitted-by'];
if (!submittedBy) throw new Error('--submitted-by is required');

let repoInput = args.repo ?? null;
let name = args.name ?? null;
if (args['issue-body-file']) {
	const form = parseIssueForm(await readFile(args['issue-body-file'], 'utf8'));
	repoInput ??= form.repo;
	name ??= form.name;
}

const result: Result = {
	ok: false,
	slug: null,
	name,
	repo: null,
	submitted_by: submittedBy,
	owner_verified: false,
	derived_slug: null,
	existing_slug: null,
	entry: null,
	file: null,
	errors: [],
	report: null,
	markdown: '',
	pr_markdown: null
};

const fail = (code: string, message: string) => result.errors.push({ code, message });

/** Previews maintainers rejected on this submission before, from the issue's comments. */
async function rejectedEarlier(): Promise<RejectedPreview[]> {
	if (!args.issue) return [];
	const token = githubToken();
	const comments: IssueComment[] = [];
	for (let page = 1; ; page++) {
		const res = await fetch(
			`https://api.github.com/repos/${REGISTRY_REPO}/issues/${args.issue}/comments?per_page=100&page=${page}`,
			{
				headers: {
					accept: 'application/vnd.github+json',
					'user-agent': 'omarchy-themes-registry',
					...(token ? { authorization: `Bearer ${token}` } : {})
				}
			}
		);
		if (!res.ok) throw new Error(`GitHub issue comments: ${res.status} ${await res.text()}`);
		const batch = (await res.json()) as {
			body: string | null;
			author_association: string;
			user: { type: string } | null;
		}[];
		for (const c of batch)
			comments.push({
				body: c.body ?? '',
				association: c.author_association,
				userType: c.user?.type ?? 'User'
			});
		if (batch.length < 100) return rejectedPreviews(comments);
	}
}

const canon = repoInput ? canonicalRepoUrl(repoInput) : null;
if (!repoInput) fail('NO_REPO', 'No repository URL found in the submission.');
else if (!canon)
	fail(
		'REPO_NOT_GITHUB',
		`\`${repoInput}\` is not a GitHub repository URL (https://github.com/<owner>/<repo>).`
	);

const registry = await loadRegistry();
/** the commit that was cloned and validated, when it got that far */
let validatedSha: string | null = null;
/** previews rejected on this submission before this run */
let rejected: RejectedPreview[] = [];

if (canon) {
	result.repo = canon;
	const gh = new GithubClient({ token: githubToken() });
	const meta = await gh.repo(canon);
	if (!meta.missing && meta.movedTo) result.repo = meta.movedTo;

	const listed = registry.find((e) => e.repo.toLowerCase() === result.repo!.toLowerCase());
	if (listed) {
		result.existing_slug = listed.slug;
		fail(
			'ALREADY_LISTED',
			`This repository is already in the registry as \`${listed.slug}\`. The catalog follows its default branch, so updates need no new submission.`
		);
	} else if (meta.missing) {
		fail('REPO_MISSING', 'Repository does not exist or is not public.');
	} else if (repoFindings(meta).errors.length) {
		// Private or too large: GitHub's metadata already says so, no need to clone it first.
		for (const e of repoFindings(meta).errors) fail(e.code, e.message);
	} else {
		// Slugs waiting in another submission's open pull request are taken too; otherwise both
		// would write themes/<slug>.json and push to the same submit/<slug> branch.
		const pending = await gh.pendingSubmissions(REGISTRY_REPO);
		const repoKey = result.repo.toLowerCase();
		const takenSlugs = [
			...registry.map((e) => e.slug),
			...[...pending].filter(([, repo]) => repo.toLowerCase() !== repoKey).map(([slug]) => slug)
		];
		result.derived_slug = deriveSlug(result.repo);
		const slug = assignSlug(result.repo, meta.owner, takenSlugs);
		const co = await cloneRepo(result.repo);
		const sha = co.sha;
		validatedSha = sha;
		try {
			result.report = await validateTheme({
				dir: co.dir,
				repoUrl: result.repo,
				slug,
				meta,
				takenSlugs,
				probeImage,
				sampleImage,
				submission: true,
				...(args['accept-preview'] ? { acceptedPreview: true as const } : {}),
				...(args['reject-preview']
					? { rejectedPreview: true as const, rejectionReason: args['reject-reason'] ?? null }
					: { rejectedPreview: (rejected = await rejectedEarlier()) })
			});
		} finally {
			await co.cleanup();
		}
		result.owner_verified = await gh.controlsRepo(submittedBy, meta);
		result.slug = result.report.facts.slug ?? slug;
		// The display name comes from the repo, not from an owner suffix added to the install name.
		result.name ??= titleCase(result.derived_slug);

		if (result.report.ok) {
			const parsed = RegistryEntry.safeParse({
				slug: result.slug,
				repo: result.repo,
				repo_id: meta.id,
				name: result.name,
				submitted_by: submittedBy,
				added_at: new Date().toISOString().slice(0, 10),
				...(args['accept-preview'] && result.report.facts.preview_blob
					? { accepted_preview: result.report.facts.preview_blob }
					: {})
			});
			if (parsed.success) {
				result.entry = parsed.data;
				result.ok = true;
				result.pr_markdown = submissionPrBody({
					slug: result.slug,
					derivedSlug: result.derived_slug,
					name: result.name,
					repo: result.repo,
					sha,
					submittedBy,
					ownerVerified: result.owner_verified,
					meta,
					report: result.report,
					previewAccepted: Boolean(parsed.data.accepted_preview)
				});
				if (args.write) {
					result.file = join(THEMES_DIR, `${result.slug}.json`);
					await writeJson(result.file, result.entry);
				}
			} else {
				for (const i of parsed.error.issues)
					fail('ENTRY_INVALID', `${i.path.join('.') || 'entry'}: ${i.message}`);
			}
		}
	}
}

result.markdown = submissionComment({
	ok: result.ok,
	name: result.name,
	slug: result.slug,
	derivedSlug: result.derived_slug,
	repo: result.repo,
	sha: validatedSha,
	ownerVerified: result.owner_verified,
	errors: result.errors,
	report: result.report,
	previewAccepted: Boolean(result.entry?.accepted_preview),
	// this run's note, or the one left when the same file was rejected before
	rejectionReason: args['reject-preview']
		? (args['reject-reason'] ?? null)
		: (rejected.find((r) => r.blob === result.report?.facts.preview_blob)?.reason ?? null)
});
if (args.json) console.log(JSON.stringify(result, null, 2));
else console.log(result.markdown);

function titleCase(slug: string): string {
	return slug
		.split(/[-_.]+/)
		.filter(Boolean)
		.map((w) => w[0]!.toUpperCase() + w.slice(1))
		.join(' ');
}
