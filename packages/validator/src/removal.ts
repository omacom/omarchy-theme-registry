/**
 * An artist asking for their theme to be taken off the marketplace, through the "Remove a theme"
 * issue form (`.github/ISSUE_TEMPLATE/remove-theme.yml`). `scripts/remove.ts` does the asking of
 * GitHub; what is here is pure: reading the form, finding the listing it names, and the texts.
 *
 * The form's answers are untrusted text and go through `text` or `code`, never straight into
 * the Markdown.
 */
import type { Overrides, RegistryEntry } from '@omarchy-themes/schema';
import { formSections } from './issue-form.ts';
import { code, text } from './pr-body.ts';
import { canonicalRepoUrl, repoOwnerAndName } from './slug.ts';

export const REMOVAL_FORM_FIELDS = { theme: 'Theme', reason: 'Reason' } as const;
export const REMOVAL_LABEL = 'removal';

/** The reason is quoted to maintainers; nobody needs an essay in a pull request. */
const MAX_REASON = 600;

export interface RemovalForm {
	/** the theme as the requester named it: an install name, a marketplace link or a repository */
	theme: string | null;
	reason: string | null;
}

export function parseRemovalForm(body: string): RemovalForm {
	const sections = formSections(body);
	const theme = sections.get(REMOVAL_FORM_FIELDS.theme)?.split('\n')[0]?.trim();
	const reason = sections.get(REMOVAL_FORM_FIELDS.reason)?.replace(/\s+/g, ' ').trim();
	return {
		theme: theme || null,
		reason: reason
			? reason.length > MAX_REASON
				? `${reason.slice(0, MAX_REASON)}…`
				: reason
			: null
	};
}

/**
 * The listed theme a requester means. They may give its install name (`sunset-drive`), its page
 * on the marketplace (`…/themes/sunset-drive`) or its repository; a repository that was renamed
 * since is matched by the caller, by id.
 */
export function findListing<E extends Pick<RegistryEntry, 'slug' | 'repo'>>(
	input: string,
	registry: readonly E[]
): E | null {
	const named = input.trim().replace(/^`+|`+$/g, '');
	const bySlug = (slug: string) => registry.find((e) => e.slug === slug.toLowerCase()) ?? null;

	const repo = canonicalRepoUrl(named);
	if (repo) return registry.find((e) => e.repo.toLowerCase() === repo.toLowerCase()) ?? null;

	const page = /\/themes\/([^/?#\s]+)/.exec(named);
	if (page) {
		try {
			return bySlug(decodeURIComponent(page[1]!));
		} catch {
			return null;
		}
	}
	return bySlug(named);
}

/**
 * Why a request is acted on:
 * - `owner`: GitHub confirms the requester controls the theme's repository.
 * - `owner-name`: the repository is gone, so nothing can be confirmed, but the requester's login
 *   is the owner in the listing's address.
 * - `submitter`: the requester is the one who submitted the theme.
 * - `maintainer`: a maintainer said so with `/remove`.
 */
export type RemovalBasis = 'owner' | 'owner-name' | 'submitter' | 'maintainer';

/** Who is asking, set against the listing; null when nothing ties them to the theme. */
export function removalBasis(input: {
	entry: Pick<RegistryEntry, 'repo' | 'submitted_by'>;
	requestedBy: string;
	/** GitHub says the requester owns the repository (or is a public member of the owning org) */
	controlsRepo: boolean;
	/** the repository in the listing no longer exists, or is another one under the same name */
	repoGone: boolean;
	/** a maintainer commented `/remove` */
	maintainer: boolean;
}): RemovalBasis | null {
	const login = input.requestedBy.toLowerCase();
	if (input.controlsRepo) return 'owner';
	if (input.repoGone && repoOwnerAndName(input.entry.repo).owner.toLowerCase() === login)
		return 'owner-name';
	// `import` marks themes brought in before submissions existed; it is nobody's login here.
	if (input.entry.submitted_by !== 'import' && input.entry.submitted_by.toLowerCase() === login)
		return 'submitter';
	return input.maintainer ? 'maintainer' : null;
}

/**
 * The curator overrides without a theme. CI refuses an override naming a theme that is not in
 * `themes/`, so a removal takes the theme out of these too. `changed` names the files touched.
 */
export function overridesWithout(
	overrides: Overrides,
	slug: string
): { overrides: Overrides; changed: (keyof Overrides)[] } {
	const drop = (record: Record<string, string>) =>
		Object.fromEntries(Object.entries(record).filter(([s]) => s !== slug));
	const changed: (keyof Overrides)[] = [];
	if (overrides.featured.includes(slug)) changed.push('featured');
	if (slug in overrides.hidden) changed.push('hidden');
	if (slug in overrides.wallpaper_previews) changed.push('wallpaper_previews');
	if (overrides.collections.some((c) => c.themes.includes(slug))) changed.push('collections');
	return {
		overrides: {
			featured: overrides.featured.filter((s) => s !== slug),
			hidden: drop(overrides.hidden),
			wallpaper_previews: drop(overrides.wallpaper_previews),
			collections: overrides.collections.map((c) => ({
				...c,
				themes: c.themes.filter((s) => s !== slug)
			}))
		},
		changed
	};
}

export type RemovalProblem = 'NO_THEME' | 'NOT_LISTED' | 'NOT_YOURS';

export interface RemovalCommentInput {
	/** the listing, when the form named one */
	entry: Pick<RegistryEntry, 'slug' | 'repo' | 'name'> | null;
	/** what the form said, for the message when no listing matches */
	asked: string | null;
	basis: RemovalBasis | null;
	problem: RemovalProblem | null;
}

/** The report the requester gets on the issue. */
export function removalComment(input: RemovalCommentInput): string {
	const { entry } = input;
	if (input.problem === 'NO_THEME' || !entry) {
		return [
			'## ❌ No listed theme found',
			'',
			input.asked
				? `${code(input.asked)} is not a theme on the marketplace.`
				: 'The request does not name a theme.',
			'',
			"Edit the request above and give the theme's install name, its page on the marketplace or its repository address; the check runs again by itself."
		].join('\n');
	}

	const { owner, name } = repoOwnerAndName(entry.repo);
	const which = `${code(entry.slug)} · [${owner}/${name}](${entry.repo})`;
	if (!input.basis) {
		return [
			`## ⏸ ${text(entry.name)} needs a maintainer`,
			'',
			which,
			'',
			`This account does not appear to own ${code(`${owner}/${name}`)} and did not submit the theme, so nothing was changed. A maintainer will look at the request.`,
			'',
			`If the repository belongs to an organization you are a member of, make your membership public and comment \`/recheck\`. If it is yours under another account, open the request from that account.`
		].join('\n');
	}

	const because: Record<RemovalBasis, string> = {
		owner: 'You own its repository.',
		'owner-name':
			'Its repository is no longer on GitHub, and it was listed under your account name.',
		submitter: 'You submitted it.',
		maintainer: 'A maintainer approved the request.'
	};
	return [
		`## ✅ ${text(entry.name)} is set to be removed`,
		'',
		which,
		'',
		`${because[input.basis]} A pull request takes the theme out of the registry. Once a maintainer merges it, the theme leaves the marketplace at the next catalog build, which runs every six hours.`,
		'',
		'Changed your mind? Close this request before it is merged.'
	].join('\n');
}

export interface RemovalPrInput {
	entry: Pick<RegistryEntry, 'slug' | 'repo' | 'name' | 'submitted_by' | 'added_at'>;
	requestedBy: string;
	basis: RemovalBasis;
	reason: string | null;
	/** override files the theme was taken out of */
	overrides: (keyof Overrides)[];
}

const OVERRIDE_FILES: Record<keyof Overrides, string> = {
	featured: 'overrides/featured.json',
	hidden: 'overrides/hidden.json',
	wallpaper_previews: 'overrides/wallpaper-previews.json',
	collections: 'overrides/collections.json'
};

/** The description of a removal's pull request. It states what was found; see the README. */
export function removalPrBody(input: RemovalPrInput): string {
	const { entry } = input;
	const { owner, name } = repoOwnerAndName(entry.repo);
	const who = `@${input.requestedBy}`;
	const basis: Record<RemovalBasis, string> = {
		owner: `✅ ${who} owns the repository (confirmed with GitHub).`,
		'owner-name': `⚠️ The repository is no longer on GitHub, so ownership could not be confirmed. ${who} has the account name the theme was listed under.`,
		submitter: `⚠️ ${who} submitted the theme but does not appear to own the repository.`,
		maintainer: `☑️ ${who} could not be tied to the theme; a maintainer approved the request with \`/remove\`.`
	};
	const lines = [
		`Removes **${text(entry.name)}** (${code(entry.slug)}) from the registry at the request of ${who}.`,
		'',
		basis[input.basis],
		'',
		'| | |',
		'| --- | --- |',
		`| Repository | [${owner}/${name}](${entry.repo}) |`,
		`| Submitted by | ${entry.submitted_by === 'import' ? 'imported before submissions opened' : `@${entry.submitted_by}`} |`,
		`| Listed since | ${entry.added_at} |`,
		''
	];
	if (input.reason) lines.push('**Reason given**', '', `> ${text(input.reason)}`, '');
	lines.push(`Deletes \`themes/${entry.slug}.json\`.`);
	if (input.overrides.length)
		lines.push(
			`Also takes the theme out of ${input.overrides.map((k) => `\`${OVERRIDE_FILES[k]}\``).join(', ')}.`
		);
	return lines.join('\n');
}
