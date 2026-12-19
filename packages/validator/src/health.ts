/**
 * Telling artists when their theme is not listed, and when it is back. Pure: given what the build
 * found and what issues exist, decide what to post. `scripts/notify-artists.ts` carries it out.
 *
 * One issue per broken theme carries the conversation: the theme's submission issue when it has
 * one (reopened), otherwise a new issue. Either is labelled `theme-broken` while the theme is out
 * and closed once it is back. A new comment is posted only when the problems change.
 *
 * Someone may close that issue while the theme is still out. It keeps its label, so it stays the
 * theme's issue: nothing is posted while the problems are the same, it is reopened when they
 * change, and it is unlabelled once the theme is back. Otherwise every build would notify anew.
 */

import { PREVIEW_REQUIRED_FROM } from '@omarchy-themes/schema';

export const BROKEN_LABEL = 'theme-broken';

/** A listed theme the build left out because of its repository (not a build-side failure). */
export interface BrokenTheme {
	slug: string;
	name: string;
	repo: string;
	/** `CODE path: message` lines from the build report; empty for a missing repository */
	errors: string[];
	missing: boolean;
	/** GitHub logins to mention: the repo owner, and the submitter when someone else */
	mention: string[];
}

export interface HealthIssue {
	number: number;
	/** canonical repo URL the issue is about */
	repo: string;
	/** error codes named by the last notice on it, or null when there is none */
	lastCodes: string[] | null;
	open: boolean;
}

export interface HealthInput {
	broken: BrokenTheme[];
	/** themes listed in this build */
	listed: { slug: string; repo: string }[];
	/** issues labelled `theme-broken`, open or closed */
	issues: HealthIssue[];
	/** submission issue per repo URL, for themes that came through the form */
	submissionIssues: Map<string, number>;
	/** at most this many themes get a first notice per run; the rest wait for the next build */
	maxNew: number;
	siteUrl: string;
}

export type HealthAction =
	| { kind: 'update'; slug: string; issue: number; body: string }
	| { kind: 'reopen'; slug: string; issue: number; body: string }
	| { kind: 'open'; slug: string; title: string; body: string }
	| { kind: 'resolve'; slug: string; issue: number; body: string };

const key = (repo: string) => repo.toLowerCase();

/**
 * Problems only a maintainer can fix: the repository was replaced or never pinned, or the
 * registry's install name collides (renaming the repo does not change a listed theme's slug).
 * Artists are not asked to fix these; they show in the build report for maintainers.
 */
export const MAINTAINER_CODES: ReadonlySet<string> = new Set([
	'REPO_REPLACED',
	'REPO_UNPINNED',
	'SLUG_BUILTIN',
	'SLUG_TAKEN'
]);

/** `PREVIEW_MISSING: No preview…` or `PALETTE_INCOMPLETE colors.toml: …` → `PREVIEW_MISSING`. */
export function errorCode(line: string): string {
	return /^[A-Z][A-Z0-9_]+/.exec(line)?.[0] ?? line;
}

/**
 * The errors an artist can act on. Maintainer-only problems are left out, and so is
 * PREVIEW_UNRENDERABLE when a preview error already says why (the build adds it whenever it has
 * no preview to render).
 */
export function explainedErrors(all: string[]): string[] {
	const errors = all.filter((e) => !MAINTAINER_CODES.has(errorCode(e)));
	const codes = errors.map(errorCode);
	const explained = codes.some((c) => c !== 'PREVIEW_UNRENDERABLE' && /^(PREVIEW_|IMAGE_)/.test(c));
	return explained ? errors.filter((e) => errorCode(e) !== 'PREVIEW_UNRENDERABLE') : errors;
}

export function codesOf(theme: BrokenTheme): string[] {
	return theme.missing
		? ['REPO_MISSING']
		: [...new Set(explainedErrors(theme.errors).map(errorCode))].sort();
}

/** The marker each notice carries, so the next run can tell whether the problems changed. */
export const healthMarker = (slug: string, codes: string[]) =>
	`<!-- theme-health slug=${slug} codes=${codes.join(',')} -->`;

export function codesFromMarker(text: string): string[] | null {
	const all = [...text.matchAll(/<!-- theme-health slug=\S+ codes=(\S*) -->/g)];
	const last = all.at(-1);
	return last ? (last[1] ? last[1].split(',') : []) : null;
}

export function noticeBody(theme: BrokenTheme, codes: string[], first: boolean): string {
	const who = theme.mention.map((l) => `@${l}`).join(' ');
	const lines = [
		healthMarker(theme.slug, codes),
		first
			? `${who} **${theme.name}** (\`${theme.slug}\`) is not listed on the Omarchy theme marketplace right now: the catalog build found a problem in [the repository](${theme.repo}).`
			: `${who} The problems with **${theme.name}** (\`${theme.slug}\`) changed; it is still not listed.`,
		''
	];
	if (theme.missing)
		lines.push(`- The repository is missing or private. If it moved, reply here with the new URL.`);
	else
		for (const e of explainedErrors(theme.errors))
			lines.push(`- \`${errorCode(e)}\` ${e.slice(errorCode(e).length).replace(/^:?\s*/, '— ')}`);
	lines.push(
		'',
		'Fix this in the repository and push. The catalog is rebuilt every six hours and lists the theme again automatically once it passes, with no need to resubmit. This issue closes when it is back.'
	);
	return lines.join('\n');
}

export function planHealth(input: HealthInput): HealthAction[] {
	const actions: HealthAction[] = [];
	// One issue per repo: an open one over a closed one, then the newest.
	const byRepo = new Map<string, HealthIssue>();
	for (const i of input.issues) {
		const prev = byRepo.get(key(i.repo));
		const better = !prev || (i.open === prev.open ? i.number > prev.number : i.open);
		if (better) byRepo.set(key(i.repo), i);
	}
	let fresh = 0;

	// Themes with a submission issue first: those artists asked to be listed.
	const broken = [...input.broken].sort(
		(a, b) =>
			Number(!input.submissionIssues.has(key(a.repo))) -
				Number(!input.submissionIssues.has(key(b.repo))) || a.slug.localeCompare(b.slug)
	);
	for (const theme of broken) {
		const codes = codesOf(theme);
		// Out only for reasons a maintainer has to fix: nothing to ask of the artist.
		if (!codes.length) continue;
		const issue = byRepo.get(key(theme.repo));
		if (issue) {
			const same = issue.lastCodes !== null && issue.lastCodes.join(',') === codes.join(',');
			if (!same)
				actions.push({
					kind: issue.open ? 'update' : 'reopen',
					slug: theme.slug,
					issue: issue.number,
					body: noticeBody(theme, codes, issue.lastCodes === null)
				});
			continue;
		}
		if (fresh >= input.maxNew) continue;
		fresh++;
		const submission = input.submissionIssues.get(key(theme.repo));
		if (submission !== undefined)
			actions.push({
				kind: 'reopen',
				slug: theme.slug,
				issue: submission,
				body: noticeBody(theme, codes, true)
			});
		else
			actions.push({
				kind: 'open',
				slug: theme.slug,
				title: `Not listed: ${theme.name} (${theme.slug})`,
				body: noticeBody(theme, codes, true)
			});
	}

	const listed = new Map(input.listed.map((t) => [key(t.repo), t.slug]));
	for (const issue of byRepo.values()) {
		const slug = listed.get(key(issue.repo));
		if (slug === undefined) continue;
		actions.push({
			kind: 'resolve',
			slug,
			issue: issue.number,
			body: `${healthMarker(slug, [])}\nThe theme passes again and is back on the marketplace: ${input.siteUrl}/themes/${slug}. Thanks for fixing it.`
		});
	}
	return actions;
}

// ── preview nudges ───────────────────────────────────────────────────────

/**
 * Asking artists of listed themes for a real screenshot when the preview is just the wallpaper
 * (`PREVIEW_IS_WALLPAPER`, a warning: the theme stays listed). One issue per artist, labelled
 * `preview-nudge`, covering all of their flagged themes; never a submission issue. A theme is
 * asked about once: a theme flagged later is added to the artist's open issue, or gets a new one
 * if that was closed. The issue closes itself when none of its themes is flagged any more.
 */
export const PREVIEW_LABEL = 'preview-nudge';
export const PREVIEW_CODE = 'PREVIEW_IS_WALLPAPER';

export interface NudgeTheme {
	slug: string;
	name: string;
	repo: string;
	/** GitHub login that owns the repository: one issue per owner */
	owner: string;
	stars: number;
	/** GitHub logins to mention: the owner, and the submitter when someone else */
	mention: string[];
}

export interface NudgeIssue {
	number: number;
	owner: string;
	/** every theme the issue has asked about, from its markers */
	slugs: string[];
	open: boolean;
}

export interface NudgeInput {
	/** listed themes whose preview the build flagged */
	flagged: NudgeTheme[];
	/** slugs of every theme listed in this build, flagged or not */
	listed: string[];
	/** issues labelled `preview-nudge`, open or closed */
	issues: NudgeIssue[];
	/** at most this many artists get a new issue per run; the rest wait for the next build */
	maxNew: number;
	siteUrl: string;
}

export type NudgeAction =
	| { kind: 'open'; owner: string; slugs: string[]; title: string; body: string }
	| { kind: 'add'; owner: string; slugs: string[]; issue: number; body: string }
	| { kind: 'resolve'; owner: string; slugs: string[]; issue: number; body: string };

/** The marker each request carries: whose issue it is and which themes it has asked about. */
export const previewMarker = (owner: string, slugs: string[]) =>
	`<!-- theme-preview owner=${owner} slugs=${slugs.join(',')} -->`;

/** Owner and themes named by the markers in an issue's body and comments, or null. */
export function nudgeFromMarkers(text: string): { owner: string; slugs: string[] } | null {
	const all = [...text.matchAll(/<!-- theme-preview owner=(\S+) slugs=(\S*) -->/g)];
	if (!all.length) return null;
	const slugs = new Set(all.flatMap((m) => (m[2] ? m[2].split(',') : [])));
	return { owner: all[0]![1]!, slugs: [...slugs] };
}

/** `2027-01-08` → `8 January 2027`. */
const longDate = (iso: string) =>
	new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
		day: 'numeric',
		month: 'long',
		year: 'numeric',
		timeZone: 'UTC'
	});

/** What happens to a theme that keeps a wallpaper for a preview, and when. */
const DEADLINE = `From ${longDate(PREVIEW_REQUIRED_FROM)}, a theme whose preview is still just a wallpaper is taken off the marketplace until it has a real one; it comes back by itself once it does.`;

const HOW = (siteUrl: string, many: boolean) =>
	`Please replace ${many ? "each theme's" : 'its'} \`preview.png\` with a screenshot of the theme on your desktop: open a few apps (a terminal, an editor, the Omarchy menu), capture the whole screen, save it as \`preview.png\` at the root of the repository and push. [The guide](${siteUrl}/guide#the-preview-screenshot) has an example.`;

const themeLine = (t: NudgeTheme, siteUrl: string) =>
	`- [**${t.name}**](${siteUrl}/themes/${t.slug}) (\`${t.slug}\`) · [repository](${t.repo})`;

export function nudgeBody(themes: NudgeTheme[], siteUrl: string): string {
	const who = [...new Set(themes.flatMap((t) => t.mention))].map((l) => `@${l}`).join(' ');
	const many = themes.length > 1;
	const one = themes[0]!;
	const why =
		"Every theme on the marketplace needs a preview that shows it in use: the preview is the picture people see while browsing, here and in Omarchy's theme switcher, and a wallpaper alone does not show what the theme does to the desktop.";
	return [
		previewMarker(
			one.owner,
			themes.map((t) => t.slug)
		),
		many
			? `${who} The previews of these themes on the Omarchy theme marketplace are mostly one of their wallpapers:`
			: `${who} The preview of [**${one.name}**](${siteUrl}/themes/${one.slug}) (\`${one.slug}\`) on the Omarchy theme marketplace is mostly one of its wallpapers ([repository](${one.repo})).`,
		...(many ? ['', ...themes.map((t) => themeLine(t, siteUrl))] : []),
		'',
		why,
		'',
		HOW(siteUrl, many),
		'',
		DEADLINE,
		'',
		`The marketplace picks a new preview up within six hours, and this issue closes by itself once ${many ? 'all of them have one' : 'it has one'}. If a preview already is a screenshot of the theme in use and was picked out by mistake, reply here and a maintainer will look at it.`
	].join('\n');
}

export function planNudges(input: NudgeInput): NudgeAction[] {
	const actions: NudgeAction[] = [];
	const asked = new Set(input.issues.flatMap((i) => i.slugs));
	const openIssue = new Map<string, NudgeIssue>();
	for (const i of input.issues) if (i.open) openIssue.set(i.owner.toLowerCase(), i);

	// Themes not asked about yet, by artist; the artists with the most seen themes first.
	const byOwner = new Map<string, NudgeTheme[]>();
	for (const t of input.flagged) {
		if (asked.has(t.slug)) continue;
		const k = t.owner.toLowerCase();
		byOwner.set(k, [...(byOwner.get(k) ?? []), t]);
	}
	const top = (ts: NudgeTheme[]) => Math.max(...ts.map((t) => t.stars));
	const artists = [...byOwner.entries()].sort(
		([a, x], [b, y]) => top(y) - top(x) || a.localeCompare(b)
	);
	let fresh = 0;
	for (const [k, unsorted] of artists) {
		const themes = [...unsorted].sort((a, b) => b.stars - a.stars || a.slug.localeCompare(b.slug));
		const slugs = themes.map((t) => t.slug);
		const owner = themes[0]!.owner;
		const open = openIssue.get(k);
		if (open) {
			const many = themes.length > 1;
			actions.push({
				kind: 'add',
				owner,
				slugs,
				issue: open.number,
				body: [
					previewMarker(owner, slugs),
					`The preview of ${many ? 'these themes' : 'this theme'} is mostly a wallpaper too:`,
					'',
					...themes.map((t) => themeLine(t, input.siteUrl)),
					'',
					HOW(input.siteUrl, many),
					'',
					DEADLINE
				].join('\n')
			});
			continue;
		}
		if (fresh >= input.maxNew) continue;
		fresh++;
		actions.push({
			kind: 'open',
			owner,
			slugs,
			title:
				themes.length > 1
					? `Previews show only the wallpaper: ${themes.length} themes by ${owner}`
					: `Preview shows only the wallpaper: ${themes[0]!.name} (${slugs[0]})`,
			body: nudgeBody(themes, input.siteUrl)
		});
	}

	// Done when every theme the issue asked about is listed and no longer flagged. A theme that
	// is not listed right now keeps it open: its preview may still be the wallpaper when it returns.
	const listed = new Set(input.listed);
	const flagged = new Set(input.flagged.map((t) => t.slug));
	for (const issue of input.issues) {
		if (!issue.open || !issue.slugs.length) continue;
		if (issue.slugs.some((s) => flagged.has(s) || !listed.has(s))) continue;
		const many = issue.slugs.length > 1;
		actions.push({
			kind: 'resolve',
			owner: issue.owner,
			slugs: issue.slugs,
			issue: issue.number,
			body: `The new ${many ? 'previews are' : 'preview is'} on the marketplace: ${issue.slugs.map((s) => `${input.siteUrl}/themes/${s}`).join(', ')}. Thank you!`
		});
	}
	return actions;
}
