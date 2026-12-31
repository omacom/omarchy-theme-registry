import type { Finding, ValidationReport } from '@omarchy-themes/schema';
import type { RepoMeta } from './github.ts';
import { isSupertheme } from './pieces.ts';
import { repoOwnerAndName } from './slug.ts';
import { rejectionNote, type RejectedPreview } from './validate.ts';

/**
 * The description of a submission's pull request: what a maintainer needs to see before merging.
 * It states what was found and gives no instructions; how to review one is in the README.
 * The preview first, since no check can fully judge it, then the theme at a glance, the warnings
 * the listing would carry, and the wallpapers to compare the preview against.
 *
 * Everything from the submitted repository or the form (names, descriptions, file paths) is
 * untrusted text and goes through `text`, `code` or `rawUrl`, never straight into the Markdown.
 */
export interface PrBodyInput {
	slug: string;
	/** what Omarchy derives from the repo name; differs from `slug` when that name was taken */
	derivedSlug: string;
	name: string;
	/** canonical repository URL */
	repo: string;
	/** the commit that was validated */
	sha: string;
	submittedBy: string;
	ownerVerified: boolean;
	meta: Pick<RepoMeta, 'description' | 'stars' | 'license' | 'isFork' | 'createdAt'>;
	report: ValidationReport;
	/** a maintainer accepted the preview with `/accept-preview` */
	previewAccepted: boolean;
}

/** What the theme brings beyond colors and wallpapers, as a table row; none for most themes. */
const piecesRow = (f: ValidationReport['facts']): [string, string][] =>
	f.pieces.length ? [[isSupertheme(f) ? 'Supertheme' : 'Also brings', f.pieces.join(', ')]] : [];

/** How many wallpapers are shown; a theme can ship dozens. */
const MAX_WALLPAPERS = 12;
const STILL = /\.(jpe?g|png|webp|bmp|gif)$/;

/** Untrusted text as plain Markdown text: no formatting, no HTML, no mentions, one line. */
export function text(s: string): string {
	return s
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/[\\`*_{}[\]()<>|#~]/g, (c) => `\\${c}`)
		.replace(/@/g, '@\u200b');
}

/**
 * A validator message: our own wording and Markdown, but it can quote a file name or a palette
 * key from the repository, so HTML, links, mentions and table cells are still taken out of it.
 */
function message(s: string): string {
	const escape = (part: string) =>
		part.replace(/[[\]<>|]/g, (c) => `\\${c}`).replace(/@/g, '@\u200b');
	const parts = s.replace(/\s+/g, ' ').trim().split('`');
	// Our own code spans (a command to copy) stay as they are. An odd number of backticks is not
	// ours: nothing is a code span then, and all of it is escaped.
	if (parts.length % 2 === 0) return escape(parts.join("'"));
	return parts.map((part, i) => (i % 2 ? part.replace(/\|/g, '\\|') : escape(part))).join('`');
}

/** Untrusted text as inline code. */
export function code(s: string): string {
	return `\`${s.replace(/`/g, "'").replace(/\s+/g, ' ')}\``;
}

/** Untrusted text as an HTML attribute value. */
function attr(s: string): string {
	return s.replace(
		/[&<>"'`]/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? "'"
	);
}

/** A file of the repository at the validated commit, as an image URL. */
function rawUrl(repo: string, sha: string, path: string): string {
	const { owner, name } = repoOwnerAndName(repo);
	const encoded = path.split('/').map(encodeURIComponent).join('/');
	return `https://raw.githubusercontent.com/${owner}/${name}/${sha}/${encoded}`;
}

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export function submissionPrBody(input: PrBodyInput): string {
	const { report, meta, repo, sha } = input;
	const f = report.facts;
	const { owner, name } = repoOwnerAndName(repo);
	const lines: string[] = [];

	lines.push(
		`## ${text(input.name)}`,
		'',
		`${code(input.slug)} · [${owner}/${name}](${repo}) at [${code(sha.slice(0, 7))}](${repo}/tree/${sha}) · submitted by @${input.submittedBy}`,
		''
	);
	if (meta.description) lines.push(`> ${text(meta.description)}`, '');
	lines.push(
		input.ownerVerified
			? '✅ Submitted by the repository owner.'
			: '⚠️ **The submitter could not be verified as the repository owner.**',
		''
	);

	// ── preview ──────────────────────────────────────────────────────────
	lines.push('### Preview', '');
	if (f.preview_path) {
		lines.push(
			`<img src="${rawUrl(repo, sha, f.preview_path)}" alt="${attr(f.preview_path)}" width="900">`,
			''
		);
		if (input.previewAccepted)
			lines.push(
				'☑️ A maintainer accepted this preview with `/accept-preview`; the check that it is not just the wallpaper was skipped.',
				''
			);
	} else lines.push('_No preview._', '');

	// ── the theme at a glance ────────────────────────────────────────────
	const c = f.colors;
	const chips = (keys: string[]) =>
		keys
			.flatMap((k) => {
				const hex = c?.[k as keyof typeof c];
				return hex ? [`\`${hex}\``] : [];
			})
			.join(' ');
	const rows: [string, string][] = [
		['Mode', f.modes.join(' and ') || '?'],
		['Hue', f.hue ?? '?'],
		[
			'Colors',
			c
				? `${chips(['accent'])} accent · ${chips(['background'])} background · ${chips(['foreground'])} foreground`
				: '?'
		],
		['Terminal', chips(['red', 'yellow', 'green', 'cyan', 'blue', 'magenta']) || '?'],
		[
			'Palette',
			`${f.generation ?? '?'}, from ${f.palette_source ?? 'nothing'}${f.palette_complete ? '' : ' (some optional colors missing)'}`
		],
		...piecesRow(f),
		[
			'Wallpapers',
			`${f.backgrounds.count} · ${mb(f.backgrounds.total_bytes)}${f.backgrounds.has_video ? ' · includes video' : ''}`
		],
		[
			'Repository',
			[
				`★ ${meta.stars}`,
				meta.license ?? 'no license',
				`created ${meta.createdAt.slice(0, 10)}`,
				...(meta.isFork ? ['a fork'] : [])
			].join(' · ')
		],
		[
			'Install',
			`\`omarchy theme install ${input.slug}\`${input.slug === input.derivedSlug ? '' : ` (the name ${code(input.derivedSlug)} was taken)`}`
		]
	];
	lines.push('### Theme', '', '| | |', '|---|---|');
	for (const [k, v] of rows) lines.push(`| **${k}** | ${v} |`);
	lines.push('');

	// ── warnings ─────────────────────────────────────────────────────────
	if (report.warnings.length) {
		// one line per code: BACKGROUND_HEAVY for ten files is one thing to know
		const byCode = new Map<string, { message: string; paths: string[] }>();
		for (const w of report.warnings) {
			const entry = byCode.get(w.code) ?? { message: w.message, paths: [] };
			if (w.path) entry.paths.push(w.path);
			byCode.set(w.code, entry);
		}
		lines.push(`### ⚠️ Warnings (${byCode.size})`, '');
		for (const [codeName, w] of byCode) {
			const shown = w.paths.slice(0, 4).map(code).join(', ');
			const more = w.paths.length > 4 ? ` and ${w.paths.length - 4} more` : '';
			// A message about one file may quote it; with several files the code and the list say it.
			const what = w.paths.length > 1 ? '' : ` — ${message(w.message)}`;
			lines.push(`- **${codeName}**${shown ? ` ${shown}${more}` : ''}${what}`);
		}
		lines.push('');
	} else lines.push('### ✅ No warnings', '');

	// ── for comparison ───────────────────────────────────────────────────
	const stills = f.installed_files.filter(
		(p) => /^backgrounds\/((light|dark)\/)?[^/]+$/.test(p) && STILL.test(p)
	);
	if (stills.length) {
		const shown = stills.slice(0, MAX_WALLPAPERS);
		lines.push(
			'<details>',
			`<summary>Wallpapers (${shown.length}${stills.length > shown.length ? ` of ${stills.length}` : ''})</summary>`,
			'',
			shown
				.map((p) => `<img src="${rawUrl(repo, sha, p)}" alt="${attr(p)}" width="280">`)
				.join(' '),
			'',
			'</details>',
			''
		);
	}
	lines.push(
		'<details>',
		`<summary>Files a marketplace install checks out (${f.installed_files.length} of ${f.file_count})</summary>`,
		'',
		f.installed_files.map(code).join(', ') || '_nothing_',
		'',
		'</details>'
	);
	return lines.join('\n');
}

// ── the report on the submission issue ───────────────────────────────────

/**
 * The comment an artist gets on their submission: did it pass, what must change, what could be
 * better, and what the listing will look like. No images; those are for the maintainer's review
 * in the pull request.
 */
export interface SubmissionCommentInput {
	ok: boolean;
	/** display name from the form or the repo; null when the submission never got that far */
	name: string | null;
	slug: string | null;
	derivedSlug: string | null;
	repo: string | null;
	/** the commit that was validated, when the repository was cloned */
	sha: string | null;
	ownerVerified: boolean;
	/** problems with the submission itself: no URL, already listed, repository missing… */
	errors: Finding[];
	report: ValidationReport | null;
	previewAccepted: boolean;
	/** the maintainer's note, when the preview was rejected (`PREVIEW_REJECTED`) */
	rejectionReason?: string | null;
}

/**
 * How a rejection outlives the run that made it: the report that announces it starts with this
 * marker, and later runs read the rejected files back from the issue's comments.
 */
export const SUBMISSION_MARKER = '<!-- omarchy-themes-submission -->';
/** The note travels base64-encoded: whatever a maintainer types, the marker stays one token. */
const rejectionMarker = (blob: string, reason: string | null) =>
	`<!-- preview-rejected blob=${blob}${reason ? ` reason=${Buffer.from(reason, 'utf8').toString('base64')}` : ''} -->`;

export interface IssueComment {
	body: string;
	/** GitHub's `author_association`: OWNER, MEMBER, COLLABORATOR, CONTRIBUTOR, NONE… */
	association: string;
	/** GitHub's `user.type`: User or Bot */
	userType: string;
}

/**
 * The previews maintainers rejected on a submission, with their notes, from its comments. Only
 * the registry's own reports count: written by the bot or a maintainer, with the marker as the
 * first thing in them, so nothing a repository or its artist can get quoted in a comment passes
 * for one. A file rejected twice keeps the later note.
 */
export function rejectedPreviews(comments: IssueComment[]): RejectedPreview[] {
	const trusted = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
	const byBlob = new Map<string, string | null>();
	for (const c of comments) {
		if (c.userType !== 'Bot' && !trusted.has(c.association)) continue;
		const m = /^<!-- preview-rejected blob=([0-9a-f]{40})(?: reason=([A-Za-z0-9+/=]+))? -->/.exec(
			c.body.startsWith(SUBMISSION_MARKER)
				? c.body.slice(SUBMISSION_MARKER.length).trimStart()
				: c.body
		);
		if (m)
			byBlob.set(m[1]!, m[2] ? rejectionNote(Buffer.from(m[2], 'base64').toString('utf8')) : null);
	}
	return [...byBlob].map(([blob, reason]) => ({ blob, reason }));
}

/** More files than this under one finding are counted, not listed. */
const MAX_PATHS = 10;

/** Findings as a list, one item per kind; several files of a kind go underneath it. */
function findingList(findings: Finding[]): string[] {
	const byCode = new Map<string, Finding[]>();
	for (const f of findings) byCode.set(f.code, [...(byCode.get(f.code) ?? []), f]);
	const lines: string[] = [];
	for (const [codeName, group] of byCode) {
		if (group.length === 1) {
			const f = group[0]!;
			lines.push(`- **${codeName}**${f.path ? ` ${code(f.path)}` : ''} — ${message(f.message)}`);
			continue;
		}
		const same = group.every((f) => f.message === group[0]!.message);
		lines.push(
			`- **${codeName}** (${group.length} files)${same ? ` — ${message(group[0]!.message)}` : ''}`
		);
		for (const f of group.slice(0, MAX_PATHS))
			lines.push(
				`  - ${f.path ? code(f.path) : ''}${same ? '' : `${f.path ? ' — ' : ''}${message(f.message)}`}`
			);
		if (group.length > MAX_PATHS) lines.push(`  - …and ${group.length - MAX_PATHS} more`);
	}
	return lines;
}

const PREVIEW_GUIDE = 'https://themes.omarchy.org/guide#the-preview-screenshot';

/**
 * The comment for a preview a maintainer sent back: what is wrong, in their words, and what to do
 * next. Nothing else: the theme passed validation before, so the issue already has its full report.
 */
function rejectionComment(
	title: string,
	repo: string,
	previewPath: string,
	note: string | null,
	otherErrors: Finding[]
): string[] {
	// `rejectionNote` drops the final period. A leading `#`, `-` or `1.` would start a heading or a list.
	const reason = note
		? message(/[!?…]$/.test(note) ? note : `${note}.`)
				.replace(/^[#+*-]/, '\\$&')
				.replace(/^(\d+)([.)])/, '$1\\$2')
		: 'This preview does not show the theme in use.';
	return [
		`## ❌ ${title} needs a new preview`,
		'',
		reason,
		'',
		...(otherErrors.length ? ['### Also fix', '', ...findingList(otherErrors), ''] : []),
		'### What to do',
		'',
		`1. Take a screenshot of your whole Omarchy screen with the theme applied and a few apps open ([see an example](${PREVIEW_GUIDE})).`,
		`2. Save it as ${code(previewPath)} in [your repository](${repo}) and push.`,
		'3. Comment `/recheck` on this issue. No need to open a new one.'
	];
}

export function submissionComment(input: SubmissionCommentInput): string {
	const { report } = input;
	const title = input.name ? text(input.name) : 'This submission';
	const errors = [...input.errors, ...(report?.errors ?? [])];
	const { preview_blob: blob, preview_path: previewPath } = report?.facts ?? {};
	if (input.repo && blob && previewPath && errors.some((e) => e.code === 'PREVIEW_REJECTED')) {
		const note = rejectionNote(input.rejectionReason);
		const others = errors.filter((e) => e.code !== 'PREVIEW_REJECTED');
		return [
			rejectionMarker(blob, note),
			...rejectionComment(title, input.repo, previewPath, note, others)
		].join('\n');
	}
	const lines: string[] = [
		input.ok ? `## ✅ ${title} passed validation` : `## ❌ ${title} needs changes`,
		''
	];
	if (input.repo && input.slug) {
		const { owner, name } = repoOwnerAndName(input.repo);
		const at = input.sha
			? ` at [${code(input.sha.slice(0, 7))}](${input.repo}/tree/${input.sha})`
			: '';
		lines.push(`${code(input.slug)} · [${owner}/${name}](${input.repo})${at}`, '');
	}

	if (input.ok) {
		lines.push(
			input.ownerVerified
				? 'A pull request adds your theme to the registry. Once a maintainer merges it, the theme appears on the marketplace at the next catalog build, which runs every six hours.'
				: `You do not appear to own ${code(input.repo ?? 'the repository')} (or you are a private member of the organization that does), so a maintainer will confirm the listing with the owner before merging.`,
			''
		);
	} else {
		lines.push(
			`### Must fix (${new Set(errors.map((e) => e.code)).size})`,
			'',
			...findingList(errors),
			''
		);
		// An already listed repository needs nothing done; the finding says so itself.
		if (!errors.some((e) => e.code === 'ALREADY_LISTED'))
			lines.push(
				report
					? 'Fix these in the theme repository and push, then comment `/recheck` here to run validation again. There is no need to open a new submission.'
					: 'Correct the repository URL by editing the submission above; validation runs again by itself.',
				''
			);
		if (errors.some((e) => e.code === 'PREVIEW_IS_WALLPAPER'))
			lines.push(
				'If the preview already is a screenshot of the theme in use and was flagged by mistake, say so here and a maintainer will look at it.',
				''
			);
	}
	if (input.previewAccepted)
		lines.push(
			'☑️ A maintainer accepted the preview as it is. That holds for this file: a preview pushed later is checked again.',
			''
		);

	if (!report) return lines.join('\n').trimEnd();
	const f = report.facts;

	if (report.warnings.length) {
		lines.push(
			`### Suggestions (${new Set(report.warnings.map((w) => w.code)).size})`,
			'',
			input.ok
				? 'None of these block the listing; some are shown as notes on your theme page.'
				: 'These do not block the listing.',
			'',
			...findingList(report.warnings),
			''
		);
	}

	// ── what the listing will be ─────────────────────────────────────────
	const c = f.colors;
	const chip = (k: 'accent' | 'background' | 'foreground') => (c?.[k] ? `\`${c[k]}\` ${k}` : null);
	const colors = [chip('accent'), chip('background'), chip('foreground')].filter(Boolean);
	const taken =
		input.slug && input.derivedSlug && input.slug !== input.derivedSlug
			? ` — ${code(input.derivedSlug)} is already the name of another theme, so yours gets your username added`
			: '';
	const rows: [string, string][] = [
		...(input.slug
			? [['Install', `\`omarchy theme install ${input.slug}\`${taken}`] as [string, string]]
			: []),
		['Mode', f.modes.join(' and ') || 'not detected'],
		['Hue', f.hue ?? 'not detected'],
		['Colors', colors.length ? colors.join(' · ') : 'no palette found'],
		[
			'Palette',
			f.palette_source
				? `${f.generation ?? '?'}, from ${f.palette_source}${f.palette_complete ? '' : ' (some optional colors missing)'}`
				: 'none'
		],
		...piecesRow(f),
		[
			'Wallpapers',
			`${f.backgrounds.count} · ${mb(f.backgrounds.total_bytes)}${f.backgrounds.has_video ? ' · includes video' : ''}`
		],
		['Preview', f.preview_path ? code(f.preview_path) : 'none']
	];
	lines.push(input.ok ? '### Your listing' : '### What was found', '', '| | |', '|---|---|');
	for (const [k, v] of rows) lines.push(`| **${k}** | ${v} |`);
	lines.push(
		'',
		'<details>',
		`<summary>What <code>omarchy theme install</code> puts on a machine (${f.installed_files.length} of ${f.file_count} files)</summary>`,
		'',
		f.installed_files.map(code).join(', ') || '_nothing_',
		'',
		"Everything else stays in your repository and never reaches a user's machine.",
		'',
		'</details>'
	);
	return lines.join('\n');
}
