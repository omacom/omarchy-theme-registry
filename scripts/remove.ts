/**
 * Turn a removal request (issue form or flags) into the change that takes a theme out of the
 * registry: `themes/<slug>.json` deleted, and the theme taken out of `overrides/`.
 *
 *   node scripts/remove.ts --theme sunset-drive --requested-by login
 *   node scripts/remove.ts --issue-body-file body.md --requested-by login --write --json
 *
 * The request is acted on when the requester owns the theme's repository or submitted the theme,
 * or when a maintainer says so (`--maintainer`, from `/remove` on the issue). Prints a JSON result
 * (with --json) or the report for the issue. Never exits non-zero for a request it turns down:
 * the result's `ok` says whether the theme is to be removed. Only for crashes.
 */
import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { readFile, rm, writeFile } from 'node:fs/promises';
import * as prettier from 'prettier';
import {
	GithubClient,
	canonicalRepoUrl,
	findListing,
	overridesWithout,
	parseRemovalForm,
	removalBasis,
	removalComment,
	removalPrBody,
	type RemovalBasis,
	type RemovalProblem
} from '@omarchy-themes/validator';
import { OVERRIDES_DIR, THEMES_DIR, githubToken, loadOverrides, loadRegistry } from './lib.ts';

const { values: args } = parseArgs({
	options: {
		theme: { type: 'string' },
		reason: { type: 'string' },
		'requested-by': { type: 'string' },
		'issue-body-file': { type: 'string' },
		// a maintainer approved a request the check could not tie to the theme (`/remove`)
		maintainer: { type: 'boolean', default: false },
		write: { type: 'boolean', default: false },
		json: { type: 'boolean', default: false }
	}
});

const requestedBy = args['requested-by'];
if (!requestedBy) throw new Error('--requested-by is required');

let asked = args.theme ?? null;
let reason = args.reason ?? null;
if (args['issue-body-file']) {
	const form = parseRemovalForm(await readFile(args['issue-body-file'], 'utf8'));
	asked ??= form.theme;
	reason ??= form.reason;
}

const registry = await loadRegistry();
const gh = new GithubClient({ token: githubToken() });

let entry = asked ? findListing(asked, registry) : null;
// A repository address that is not in the registry may be a listed one under its new name.
if (!entry && asked && canonicalRepoUrl(asked)) {
	const meta = await gh.repo(canonicalRepoUrl(asked)!);
	if (!meta.missing) entry = registry.find((e) => e.repo_id === meta.id) ?? null;
}

let basis: RemovalBasis | null = null;
let problem: RemovalProblem | null = entry ? null : asked ? 'NOT_LISTED' : 'NO_THEME';
let changedOverrides: ReturnType<typeof overridesWithout>['changed'] = [];
const files: string[] = [];

if (entry) {
	const meta = await gh.repo(entry.repo);
	// A different repository under the listing's name says nothing about who listed the theme.
	const repoGone = meta.missing || (entry.repo_id !== undefined && meta.id !== entry.repo_id);
	basis = removalBasis({
		entry,
		requestedBy,
		controlsRepo: !repoGone && (await gh.controlsRepo(requestedBy, meta)),
		repoGone,
		maintainer: args.maintainer
	});
	if (!basis) problem = 'NOT_YOURS';
	else {
		const without = overridesWithout(await loadOverrides(), entry.slug);
		changedOverrides = without.changed;
		files.push(join(THEMES_DIR, `${entry.slug}.json`));
		const names = {
			featured: 'featured.json',
			hidden: 'hidden.json',
			wallpaper_previews: 'wallpaper-previews.json',
			collections: 'collections.json'
		} as const;
		for (const key of without.changed) files.push(join(OVERRIDES_DIR, names[key]));
		if (args.write) {
			await rm(files[0]!);
			// Formatted as the repository's files are, so the pull request passes the format check.
			for (const key of without.changed) {
				const path = join(OVERRIDES_DIR, names[key]);
				const options = (await prettier.resolveConfig(path)) ?? {};
				await writeFile(
					path,
					await prettier.format(JSON.stringify(without.overrides[key]), {
						...options,
						filepath: path
					})
				);
			}
		}
	}
}

const result = {
	ok: Boolean(entry && basis),
	slug: entry?.slug ?? null,
	name: entry?.name ?? null,
	repo: entry?.repo ?? null,
	requested_by: requestedBy,
	basis,
	problem,
	/** GitHub confirmed the requester owns the repository: nothing for a maintainer to weigh */
	owner_verified: basis === 'owner',
	/** files deleted or rewritten (with --write), or that would be */
	files,
	markdown: removalComment({ entry, asked, basis, problem }),
	pr_markdown:
		entry && basis
			? removalPrBody({ entry, requestedBy, basis, reason, overrides: changedOverrides })
			: null
};
if (args.json) console.log(JSON.stringify(result, null, 2));
else console.log(result.markdown);
