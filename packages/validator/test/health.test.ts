import { describe, expect, it } from 'vitest';
import {
	codesFromMarker,
	codesOf,
	healthMarker,
	noticeBody,
	planHealth,
	nudgeFromMarkers,
	planNudges,
	type NudgeInput,
	type NudgeTheme,
	type BrokenTheme,
	type HealthInput
} from '../src/health.ts';

const repo = (slug: string) => `https://github.com/artist/omarchy-${slug}-theme`;

const broken = (slug: string, errors: string[], over: Partial<BrokenTheme> = {}): BrokenTheme => ({
	slug,
	name: slug[0]!.toUpperCase() + slug.slice(1),
	repo: repo(slug),
	errors,
	missing: false,
	mention: ['artist'],
	...over
});

const input = (over: Partial<HealthInput>): HealthInput => ({
	broken: [],
	listed: [],
	issues: [],
	submissionIssues: new Map(),
	maxNew: 10,
	siteUrl: 'https://themes.test',
	...over
});

const PREVIEW = 'PREVIEW_MISSING: No preview.png at the repository root.';
const PALETTE = 'PALETTE_INCOMPLETE colors.toml: Palette is missing required keys: blue.';

describe('planHealth', () => {
	it("reopens the theme's submission issue when it has one", () => {
		const [a] = planHealth(
			input({
				broken: [broken('dune', [PREVIEW])],
				submissionIssues: new Map([[repo('dune'), 12]])
			})
		);
		expect(a).toMatchObject({ kind: 'reopen', issue: 12, slug: 'dune' });
		expect(a!.body).toContain('@artist');
		expect(a!.body).toContain('`PREVIEW_MISSING` — No preview.png');
	});

	it('opens a new issue for a theme that never had one', () => {
		const [a] = planHealth(input({ broken: [broken('dune', [PREVIEW])] }));
		expect(a).toMatchObject({ kind: 'open', title: 'Not listed: Dune (dune)' });
	});

	it('stays quiet while the problems are the same', () => {
		const actions = planHealth(
			input({
				broken: [broken('dune', [PREVIEW])],
				issues: [{ number: 12, repo: repo('dune'), lastCodes: ['PREVIEW_MISSING'], open: true }]
			})
		);
		expect(actions).toEqual([]);
	});

	it('comments again when the problems change', () => {
		const [a] = planHealth(
			input({
				broken: [broken('dune', [PREVIEW, PALETTE])],
				issues: [{ number: 12, repo: repo('dune'), lastCodes: ['PREVIEW_MISSING'], open: true }]
			})
		);
		expect(a).toMatchObject({ kind: 'update', issue: 12 });
		expect(a!.body).toContain('changed');
		expect(codesFromMarker(a!.body)).toEqual(['PALETTE_INCOMPLETE', 'PREVIEW_MISSING']);
	});

	it('closes the issue once the theme is listed again', () => {
		const [a] = planHealth(
			input({
				listed: [{ slug: 'dune', repo: repo('dune') }],
				issues: [{ number: 12, repo: repo('dune'), lastCodes: ['PREVIEW_MISSING'], open: true }]
			})
		);
		expect(a).toMatchObject({ kind: 'resolve', issue: 12, slug: 'dune' });
		expect(a!.body).toContain('https://themes.test/themes/dune');
	});

	it('spreads first notices over builds, submitters first', () => {
		const actions = planHealth(
			input({
				broken: [broken('aaa', [PREVIEW]), broken('bbb', [PREVIEW]), broken('zzz', [PREVIEW])],
				submissionIssues: new Map([[repo('zzz'), 5]]),
				maxNew: 2
			})
		);
		expect(actions.map((a) => a.slug)).toEqual(['zzz', 'aaa']);
	});

	it('stays quiet on a closed issue while the problems are the same', () => {
		const actions = planHealth(
			input({
				broken: [broken('dune', [PREVIEW])],
				issues: [{ number: 40, repo: repo('dune'), lastCodes: ['PREVIEW_MISSING'], open: false }],
				submissionIssues: new Map([[repo('dune'), 12]])
			})
		);
		expect(actions).toEqual([]);
	});

	it('reopens a closed issue when the problems change', () => {
		const [a] = planHealth(
			input({
				broken: [broken('dune', [PALETTE])],
				issues: [{ number: 40, repo: repo('dune'), lastCodes: ['PREVIEW_MISSING'], open: false }]
			})
		);
		expect(a).toMatchObject({ kind: 'reopen', issue: 40 });
		expect(a!.body).toContain('changed');
	});

	it('prefers the open issue when a repo has an open and a closed one', () => {
		const actions = planHealth(
			input({
				listed: [{ slug: 'dune', repo: repo('dune') }],
				issues: [
					{ number: 50, repo: repo('dune'), lastCodes: ['PREVIEW_MISSING'], open: false },
					{ number: 12, repo: repo('dune'), lastCodes: ['PREVIEW_MISSING'], open: true }
				]
			})
		);
		expect(actions).toMatchObject([{ kind: 'resolve', issue: 12 }]);
	});

	it('asks nothing of the artist for problems only a maintainer can fix', () => {
		const replaced = 'REPO_REPLACED: This is not the repository that was submitted.';
		expect(planHealth(input({ broken: [broken('dune', [replaced])] }))).toEqual([]);
		const [a] = planHealth(input({ broken: [broken('dune', [replaced, PREVIEW])] }));
		expect(codesFromMarker(a!.body)).toEqual(['PREVIEW_MISSING']);
		expect(a!.body).not.toContain('REPO_REPLACED');
	});

	it('matches repositories regardless of case', () => {
		const actions = planHealth(
			input({
				broken: [broken('dune', [PREVIEW])],
				issues: [
					{
						number: 12,
						repo: repo('dune').toUpperCase(),
						lastCodes: ['PREVIEW_MISSING'],
						open: true
					}
				]
			})
		);
		expect(actions).toEqual([]);
	});
});

describe('notices', () => {
	it('leaves out PREVIEW_UNRENDERABLE when a preview error already explains it', () => {
		const t = broken('dune', [PREVIEW, 'PREVIEW_UNRENDERABLE: No preview could be rendered.']);
		expect(codesOf(t)).toEqual(['PREVIEW_MISSING']);
		expect(noticeBody(t, codesOf(t), true)).not.toContain('PREVIEW_UNRENDERABLE');
		const alone = broken('dune', ['PREVIEW_UNRENDERABLE: No preview could be rendered.']);
		expect(codesOf(alone)).toEqual(['PREVIEW_UNRENDERABLE']);
	});

	it('names a missing repository', () => {
		const t = broken('gone', [], { missing: true });
		expect(codesOf(t)).toEqual(['REPO_MISSING']);
		expect(noticeBody(t, codesOf(t), true)).toContain('missing or private');
	});

	it('reads the last marker back', () => {
		const text = `${healthMarker('x', ['A'])}\n…\n${healthMarker('x', ['A', 'B'])}`;
		expect(codesFromMarker(text)).toEqual(['A', 'B']);
		expect(codesFromMarker('no marker')).toBeNull();
		expect(codesFromMarker(healthMarker('x', []))).toEqual([]);
	});
});

describe('planNudges', () => {
	const theme = (slug: string, stars = 0, owner = 'artist'): NudgeTheme => ({
		slug,
		name: slug[0]!.toUpperCase() + slug.slice(1),
		repo: `https://github.com/${owner}/omarchy-${slug}-theme`,
		owner,
		stars,
		mention: [owner]
	});
	const nudge = (over: Partial<NudgeInput>): NudgeInput => ({
		flagged: [],
		listed: [],
		issues: [],
		maxNew: 10,
		siteUrl: 'https://themes.test',
		...over
	});

	it('opens an issue for a flagged theme, mentioning the artist', () => {
		const [a, ...rest] = planNudges(nudge({ flagged: [theme('dune')], listed: ['dune'] }));
		expect(rest).toEqual([]);
		expect(a).toMatchObject({
			kind: 'open',
			owner: 'artist',
			slugs: ['dune'],
			title: 'Preview shows only the wallpaper: Dune (dune)'
		});
		expect(a!.body).toContain('@artist');
		expect(a!.body).toContain('<!-- theme-preview owner=artist slugs=dune -->');
		expect(a!.body).toContain('https://themes.test/themes/dune');
		expect(a!.body).toContain('Every theme on the marketplace needs a preview');
		expect(a!.body).not.toMatch(/close this issue|not be asked/i);
		expect(a!.body).toContain(
			'From 8 January 2027, a theme whose preview is still just a wallpaper'
		);
	});

	it("puts all of an artist's themes in one issue, whatever the login's case", () => {
		const actions = planNudges(
			nudge({
				flagged: [theme('a', 2, 'Ana'), theme('solo', 5, 'ben'), theme('b', 9, 'ana')]
			})
		);
		expect(actions).toHaveLength(2);
		expect(actions[0]).toMatchObject({
			kind: 'open',
			slugs: ['b', 'a'],
			title: 'Previews show only the wallpaper: 2 themes by ana'
		});
		expect(actions[0]!.body).toContain('<!-- theme-preview owner=ana slugs=b,a -->');
		expect(actions[0]!.body.match(/@ana/gi)).toHaveLength(2); // Ana and ana, both mentioned as given
		expect(actions[1]).toMatchObject({ kind: 'open', slugs: ['solo'] });
	});

	it('asks the artists with the most starred themes first and stops at the limit', () => {
		const actions = planNudges(
			nudge({
				flagged: [theme('a', 1, 'ana'), theme('b', 50, 'ben'), theme('c', 7, 'cy')],
				maxNew: 2
			})
		);
		expect(actions.map((a) => a.owner)).toEqual(['ben', 'cy']);
	});

	it('asks about a theme once: not while its issue is open, and not after it was closed', () => {
		const actions = planNudges(
			nudge({
				flagged: [theme('open', 0, 'ana'), theme('closed', 0, 'ben')],
				listed: ['open', 'closed'],
				issues: [
					{ number: 5, owner: 'ana', slugs: ['open'], open: true },
					{ number: 6, owner: 'ben', slugs: ['closed'], open: false }
				]
			})
		);
		expect(actions).toEqual([]);
	});

	it("adds a newly flagged theme to the artist's open issue, beyond the limit", () => {
		const actions = planNudges(
			nudge({
				flagged: [theme('old'), theme('new')],
				listed: ['old', 'new'],
				issues: [{ number: 5, owner: 'Artist', slugs: ['old'], open: true }],
				maxNew: 0
			})
		);
		expect(actions).toEqual([expect.objectContaining({ kind: 'add', issue: 5, slugs: ['new'] })]);
		expect(actions[0]!.body).toContain('<!-- theme-preview owner=artist slugs=new -->');
	});

	it('opens a new issue for a newly flagged theme when the earlier one was closed', () => {
		const actions = planNudges(
			nudge({
				flagged: [theme('old'), theme('new')],
				issues: [{ number: 5, owner: 'artist', slugs: ['old'], open: false }]
			})
		);
		expect(actions).toEqual([expect.objectContaining({ kind: 'open', slugs: ['new'] })]);
	});

	it('closes the issue only when every theme in it is listed and no longer flagged', () => {
		const issues = [{ number: 5, owner: 'artist', slugs: ['a', 'b'], open: true }];
		expect(planNudges(nudge({ flagged: [theme('b')], listed: ['a', 'b'], issues }))).toEqual([]);
		expect(planNudges(nudge({ listed: ['a'], issues }))).toEqual([]); // b is out of the catalog
		expect(planNudges(nudge({ listed: ['a', 'b'], issues }))).toEqual([
			expect.objectContaining({ kind: 'resolve', issue: 5, slugs: ['a', 'b'] })
		]);
	});

	it('leaves a closed issue closed', () => {
		const issues = [{ number: 6, owner: 'artist', slugs: ['a'], open: false }];
		expect(planNudges(nudge({ listed: ['a'], issues }))).toEqual([]);
	});
});

describe('nudgeFromMarkers', () => {
	it('reads the owner and every theme named in the body and later comments', () => {
		const text = `<!-- theme-preview owner=ana slugs=a,b -->\nhello\n<!-- theme-preview owner=ana slugs=c -->`;
		expect(nudgeFromMarkers(text)).toEqual({ owner: 'ana', slugs: ['a', 'b', 'c'] });
		expect(nudgeFromMarkers('no marker')).toBeNull();
	});
});
