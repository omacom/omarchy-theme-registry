import { describe, expect, it } from 'vitest';
import {
	findListing,
	overridesWithout,
	parseRemovalForm,
	removalBasis,
	removalComment,
	removalPrBody
} from '../src/removal.ts';

const entry = {
	slug: 'sunset-drive',
	repo: 'https://github.com/Alice/omarchy-sunset-drive-theme',
	repo_id: 7,
	name: 'Sunset Drive',
	submitted_by: 'bob',
	added_at: '2026-09-07'
};
const registry = [entry, { ...entry, slug: 'nord', repo: 'https://github.com/carol/omarchy-nord' }];

describe('parseRemovalForm', () => {
	it('reads the theme and the reason', () => {
		const f = parseRemovalForm(
			'### Theme\n\nsunset-drive\n\n### Reason\n\nI moved on.\nNo longer kept up.\n\n### Before you send\n\n- [x] Mine\n'
		);
		expect(f).toEqual({ theme: 'sunset-drive', reason: 'I moved on. No longer kept up.' });
	});

	it('treats unfilled fields as null and cuts a long reason', () => {
		expect(parseRemovalForm('### Theme\n\n_No response_\n\n### Reason\n\n_No response_')).toEqual({
			theme: null,
			reason: null
		});
		const long = parseRemovalForm(`### Theme\n\nx\n\n### Reason\n\n${'a'.repeat(900)}`);
		expect(long.reason).toHaveLength(601);
	});
});

describe('findListing', () => {
	it('finds a theme by install name, marketplace page or repository', () => {
		for (const named of [
			'sunset-drive',
			' `Sunset-Drive` ',
			'https://themes.omarchy.org/themes/sunset-drive',
			'themes.omarchy.org/themes/sunset-drive?ref=x',
			'https://github.com/alice/omarchy-sunset-drive-theme.git',
			'git@github.com:Alice/omarchy-sunset-drive-theme.git'
		])
			expect(findListing(named, registry)?.slug, named).toBe('sunset-drive');
	});

	it('finds nothing for a theme that is not listed', () => {
		expect(findListing('dracula', registry)).toBeNull();
		expect(findListing('https://github.com/alice/other', registry)).toBeNull();
		expect(findListing('https://themes.omarchy.org/themes/%E0%A4%A', registry)).toBeNull();
		expect(findListing('', registry)).toBeNull();
	});
});

describe('removalBasis', () => {
	const ask = (over: Partial<Parameters<typeof removalBasis>[0]>) =>
		removalBasis({
			entry,
			requestedBy: 'mallory',
			controlsRepo: false,
			repoGone: false,
			maintainer: false,
			...over
		});

	it('acts for the owner and for the submitter', () => {
		expect(ask({ requestedBy: 'alice', controlsRepo: true })).toBe('owner');
		expect(ask({ requestedBy: 'BOB' })).toBe('submitter');
	});

	it('takes the account name only when the repository is gone', () => {
		expect(ask({ requestedBy: 'alice' })).toBeNull();
		expect(ask({ requestedBy: 'alice', repoGone: true })).toBe('owner-name');
	});

	it('turns a stranger down unless a maintainer approves', () => {
		expect(ask({})).toBeNull();
		expect(ask({ repoGone: true })).toBeNull();
		expect(ask({ maintainer: true })).toBe('maintainer');
	});

	it('does not take an account called import for the submitter of imported themes', () => {
		expect(
			removalBasis({
				entry: { ...entry, submitted_by: 'import' },
				requestedBy: 'import',
				controlsRepo: false,
				repoGone: false,
				maintainer: false
			})
		).toBeNull();
	});
});

const winter = {
	slug: 'winter',
	title: 'Winter collection',
	from: '12-01',
	until: '01-05',
	themes: ['sunset-drive', 'nord']
};

describe('overridesWithout', () => {
	it('takes the theme out of every override and names the files touched', () => {
		const blob = 'a'.repeat(40);
		const out = overridesWithout(
			{
				featured: ['nord', 'sunset-drive'],
				hidden: { nord: 'why' },
				wallpaper_previews: { 'sunset-drive': blob, nord: blob },
				collections: [winter, { ...winter, slug: 'spring', themes: ['nord'] }]
			},
			'sunset-drive'
		);
		expect(out.changed).toEqual(['featured', 'wallpaper_previews', 'collections']);
		expect(out.overrides).toEqual({
			featured: ['nord'],
			hidden: { nord: 'why' },
			wallpaper_previews: { nord: blob },
			collections: [
				{ ...winter, themes: ['nord'] },
				{ ...winter, slug: 'spring', themes: ['nord'] }
			]
		});
	});

	it('changes nothing for a theme no override names', () => {
		const overrides = { featured: ['nord'], hidden: {}, wallpaper_previews: {}, collections: [] };
		expect(overridesWithout(overrides, 'sunset-drive')).toEqual({ overrides, changed: [] });
	});
});

describe('removalComment', () => {
	it('tells the owner what happens next', () => {
		const md = removalComment({ entry, asked: 'sunset-drive', basis: 'owner', problem: null });
		expect(md).toContain('## ✅ Sunset Drive is set to be removed');
		expect(md).toContain('You own its repository.');
		expect(md).toContain('every six hours');
	});

	it('changes nothing for someone it cannot tie to the theme', () => {
		const md = removalComment({ entry, asked: 'sunset-drive', basis: null, problem: 'NOT_YOURS' });
		expect(md).toContain('needs a maintainer');
		expect(md).toContain('`Alice/omarchy-sunset-drive-theme`');
		expect(md).toContain('/recheck');
	});

	it('quotes an unknown theme as code, not as Markdown', () => {
		const md = removalComment({
			entry: null,
			asked: '<img src=x> @someone `x`',
			basis: null,
			problem: 'NOT_LISTED'
		});
		expect(md).toContain("`<img src=x> @someone 'x'` is not a theme on the marketplace.");
		expect(
			removalComment({ entry: null, asked: null, basis: null, problem: 'NO_THEME' })
		).toContain('does not name a theme');
	});
});

describe('removalPrBody', () => {
	it('states who asked, on what basis, and what is deleted', () => {
		const md = removalPrBody({
			entry,
			requestedBy: 'alice',
			basis: 'owner',
			reason: null,
			overrides: ['featured', 'wallpaper_previews']
		});
		expect(md).toContain('Removes **Sunset Drive** (`sunset-drive`)');
		expect(md).toContain('✅ @alice owns the repository');
		expect(md).toContain('Deletes `themes/sunset-drive.json`.');
		expect(md).toContain('`overrides/featured.json`, `overrides/wallpaper-previews.json`');
		expect(md).not.toContain('Reason given');
	});

	it('marks a request GitHub could not confirm', () => {
		const body = (basis: 'owner-name' | 'submitter' | 'maintainer') =>
			removalPrBody({ entry, requestedBy: 'bob', basis, reason: null, overrides: [] });
		expect(body('owner-name')).toContain('⚠️ The repository is no longer on GitHub');
		expect(body('submitter')).toContain('⚠️ @bob submitted the theme');
		expect(body('maintainer')).toContain('`/remove`');
	});

	it('escapes the reason', () => {
		const md = removalPrBody({
			entry,
			requestedBy: 'alice',
			basis: 'owner',
			reason: '<script>x</script> [link](http://evil) @team **bold**',
			overrides: []
		});
		const quoted = md.split('\n').find((l) => l.startsWith('> '))!;
		expect(quoted).not.toMatch(/<script>|\]\(http|(^|[^\u200b])@team|[^\\]\*\*/);
		expect(quoted).toContain('script');
	});
});
