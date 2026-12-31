import { describe, expect, it } from 'vitest';
import type { ValidationReport } from '@omarchy-themes/schema';
import {
	SUBMISSION_MARKER,
	rejectedPreviews,
	submissionComment,
	submissionPrBody,
	type PrBodyInput,
	type SubmissionCommentInput
} from '../src/pr-body.ts';

const SHA = 'a'.repeat(40);
const RAW = `https://raw.githubusercontent.com/artist/omarchy-dune-theme/${SHA}`;

const report = (over: Partial<ValidationReport> = {}): ValidationReport => ({
	ok: true,
	errors: [],
	warnings: [],
	facts: {
		slug: 'dune',
		mode: 'dark',
		modes: ['dark'],
		hue: 'orange',
		colors: {
			accent: '#e0af68',
			background: '#1a1b26',
			foreground: '#a9b1d6',
			red: '#f7768e',
			yellow: '#e0af68',
			green: '#9ece6a',
			cyan: '#449dab',
			blue: '#7aa2f7',
			magenta: '#ad8ee6'
		},
		palette_source: 'colors.toml',
		palette_complete: true,
		generation: 'native',
		pieces: [],
		ignored_on_install: [],
		backgrounds: { count: 2, has_video: false, total_bytes: 3 * 1024 * 1024 },
		preview_path: 'preview.png',
		preview_blob: 'b'.repeat(40),
		installed_files: [
			'backgrounds/1-day.webp',
			'backgrounds/2-night.jpg',
			'colors.toml',
			'preview.png'
		],
		has_readme: true,
		has_license_file: true,
		file_count: 6,
		total_bytes: 4 * 1024 * 1024
	},
	...over
});

const input = (over: Partial<PrBodyInput> = {}): PrBodyInput => ({
	slug: 'dune',
	derivedSlug: 'dune',
	name: 'Dune',
	repo: 'https://github.com/artist/omarchy-dune-theme',
	sha: SHA,
	submittedBy: 'artist',
	ownerVerified: true,
	meta: {
		description: 'Warm sand tones',
		stars: 12,
		license: 'MIT',
		isFork: false,
		createdAt: '2026-08-01T00:00:00Z'
	},
	report: report(),
	previewAccepted: false,
	...over
});

describe('submissionPrBody', () => {
	it('shows the preview at the validated commit, the facts and the wallpapers', () => {
		const body = submissionPrBody(input());
		expect(body).toContain('## Dune');
		expect(body).toContain(
			'[artist/omarchy-dune-theme](https://github.com/artist/omarchy-dune-theme)'
		);
		expect(body).toContain('> Warm sand tones');
		expect(body).toContain('✅ Submitted by the repository owner.');
		expect(body).toContain(`<img src="${RAW}/preview.png" alt="preview.png" width="900">`);
		expect(body).toContain('| **Mode** | dark |');
		expect(body).toContain('`#e0af68` accent · `#1a1b26` background · `#a9b1d6` foreground');
		expect(body).toContain('| **Wallpapers** | 2 · 3.0 MB |');
		expect(body).toContain('★ 12 · MIT · created 2026-08-01');
		expect(body).toContain('`omarchy theme install dune`');
		expect(body).toContain('### ✅ No warnings');
		expect(body).toContain('<summary>Wallpapers (2)</summary>');
		expect(body).toContain(`<img src="${RAW}/backgrounds/1-day.webp"`);
		expect(body).toContain('checks out (4 of 6)');
	});

	it('warns when the submitter is not the owner, the name was taken, or the preview was accepted', () => {
		const body = submissionPrBody(
			input({ ownerVerified: false, slug: 'dune-artist', previewAccepted: true })
		);
		expect(body).toContain('could not be verified as the repository owner');
		expect(body).toContain('`omarchy theme install dune-artist` (the name `dune` was taken)');
		expect(body).toContain('accepted this preview with `/accept-preview`');
	});

	it('lists warnings once per code, with their files', () => {
		const heavy = (n: number) => ({
			code: 'BACKGROUND_HEAVY',
			message: '9.0 MB; consider re-encoding as WebP.',
			path: `backgrounds/${n}.png`
		});
		const body = submissionPrBody(
			input({
				report: report({
					warnings: [
						{ code: 'NO_LICENSE_FILE', message: 'Add a LICENSE file.' },
						...[1, 2, 3, 4, 5, 6].map(heavy)
					]
				})
			})
		);
		expect(body).toContain('### ⚠️ Warnings (2)');
		expect(body).toContain('- **NO_LICENSE_FILE** — Add a LICENSE file.');
		expect(body).toContain(
			'- **BACKGROUND_HEAVY** `backgrounds/1.png`, `backgrounds/2.png`, `backgrounds/3.png`, `backgrounds/4.png` and 2 more'
		);
	});

	it('keeps text from the repository and the form from becoming Markdown, HTML or mentions', () => {
		const body = submissionPrBody(
			input({
				name: '<b>Dune</b> @everyone [x](http://evil)',
				meta: {
					description: 'line one\n\n# heading @maintainers <img src=x>',
					stars: 0,
					license: null,
					isFork: true,
					createdAt: '2026-08-01T00:00:00Z'
				},
				report: report({
					facts: {
						...report().facts,
						installed_files: ['backgrounds/a "b" <c>.png', 'backgrounds/`tick`.jpg', 'preview.png']
					}
				})
			})
		);
		expect(body).not.toMatch(/<b>|<img src=x>|@everyone|@maintainers|\[x\]\(http/);
		expect(body).not.toMatch(/^# heading/m);
		expect(body).toContain('no license');
		expect(body).toContain('a fork');
		expect(body).toContain(`${RAW}/backgrounds/a%20%22b%22%20%3Cc%3E.png`);
		expect(body).toContain('alt="backgrounds/a &quot;b&quot; &lt;c&gt;.png"');
	});
});

describe('what a theme brings beyond colors', () => {
	const facts = (over: Partial<ValidationReport['facts']>) =>
		submissionComment({
			ok: true,
			name: 'Dune',
			slug: 'dune',
			derivedSlug: 'dune',
			repo: 'https://github.com/artist/omarchy-dune-theme',
			sha: SHA,
			ownerVerified: true,
			errors: [],
			report: report({ facts: { ...report().facts, ...over } }),
			previewAccepted: false
		});

	it('names a supertheme and its pieces, and both modes', () => {
		const body = facts({
			palette_source: 'theme.toml',
			modes: ['light', 'dark'],
			pieces: ['bar', 'icons']
		});
		expect(body).toContain('| **Supertheme** | bar, icons |');
		expect(body).toContain('| **Mode** | light and dark |');
	});

	it('lists the pieces of other themes, and nothing for a theme with none', () => {
		expect(facts({ pieces: ['icons'] })).toContain('| **Also brings** | icons |');
		expect(facts({})).not.toMatch(/Supertheme|Also brings/);
	});
});

describe('submissionComment', () => {
	const comment = (over: Partial<SubmissionCommentInput> = {}): SubmissionCommentInput => ({
		ok: true,
		name: 'Dune',
		slug: 'dune',
		derivedSlug: 'dune',
		repo: 'https://github.com/artist/omarchy-dune-theme',
		sha: SHA,
		ownerVerified: true,
		errors: [],
		report: report(),
		previewAccepted: false,
		...over
	});

	it('tells the artist it passed, what happens next and what the listing will be, without images', () => {
		const body = submissionComment(comment());
		expect(body).toContain('## ✅ Dune passed validation');
		expect(body).toContain('`dune` · [artist/omarchy-dune-theme]');
		expect(body).toContain('next catalog build, which runs every six hours');
		expect(body).toContain('### Your listing');
		expect(body).toContain('| **Install** | `omarchy theme install dune` |');
		expect(body).toContain('`#e0af68` accent · `#1a1b26` background · `#a9b1d6` foreground');
		expect(body).toContain('(4 of 6 files)');
		expect(body).not.toContain('Suggestions');
		expect(body).not.toMatch(/<img|!\[/);
	});

	it('lists what must change first, then suggestions, grouping files of a kind', () => {
		const body = submissionComment(
			comment({
				ok: false,
				report: report({
					ok: false,
					errors: [
						{
							code: 'PREVIEW_IS_WALLPAPER',
							message: 'preview.png is mostly the wallpaper backgrounds/1-day.webp.',
							path: 'preview.png'
						}
					],
					warnings: [
						{ code: 'BACKGROUND_HEAVY', message: '9.0 MB; too big.', path: 'backgrounds/a.png' },
						{ code: 'BACKGROUND_HEAVY', message: '12.0 MB; too big.', path: 'backgrounds/b.png' },
						{
							code: 'BACKGROUNDS_LARGE',
							message: "re-encode with: `magick in.png -resize '3840>' out.webp`"
						}
					]
				})
			})
		);
		expect(body).toContain('## ❌ Dune needs changes');
		expect(body.indexOf('### Must fix (1)')).toBeLessThan(body.indexOf('### Suggestions (2)'));
		expect(body).toContain('- **PREVIEW_IS_WALLPAPER** `preview.png` — preview.png is mostly');
		expect(body).toContain('comment `/recheck` here');
		expect(body).toContain('flagged by mistake');
		expect(body).toContain(
			'- **BACKGROUND_HEAVY** (2 files)\n  - `backgrounds/a.png` — 9.0 MB; too big.'
		);
		// a command to copy is left exactly as written
		expect(body).toContain("`magick in.png -resize '3840>' out.webp`");
		expect(body).toContain('### What was found');
	});

	it('handles a submission that never reached validation', () => {
		const listed = submissionComment(
			comment({
				ok: false,
				name: null,
				slug: null,
				derivedSlug: null,
				sha: null,
				report: null,
				errors: [{ code: 'ALREADY_LISTED', message: 'Already in the registry as `dune`.' }]
			})
		);
		expect(listed).toContain('## ❌ This submission needs changes');
		expect(listed).toContain('- **ALREADY_LISTED** — Already in the registry as `dune`.');
		expect(listed).not.toMatch(/recheck|editing the submission/);
		const noUrl = submissionComment(
			comment({
				ok: false,
				name: null,
				slug: null,
				repo: null,
				sha: null,
				report: null,
				errors: [{ code: 'NO_REPO', message: 'No repository URL found.' }]
			})
		);
		expect(noUrl).toContain('editing the submission above');
	});

	it('says when the name was taken, the owner is unverified, or the preview was accepted', () => {
		const body = submissionComment(
			comment({ slug: 'dune-artist', ownerVerified: false, previewAccepted: true })
		);
		expect(body).toContain('`dune` is already the name of another theme');
		expect(body).toContain('a maintainer will confirm the listing with the owner');
		expect(body).toContain('A maintainer accepted the preview as it is');
	});

	it('does not let repository text in a message become HTML, a link or a mention', () => {
		const body = submissionComment(
			comment({
				report: report({
					warnings: [
						{
							code: 'PALETTE_UNKNOWN_KEYS',
							message: 'Unknown keys: <img src=x>, @everyone, [a](http://evil), `odd'
						}
					]
				})
			})
		);
		expect(body).not.toMatch(/<img src=x>|@everyone|\[a\]\(http/);
	});
});

describe('rejected previews', () => {
	const A = 'a'.repeat(40);
	const B = 'c'.repeat(40);
	const rejectedReport = (
		blob: string,
		rejectionReason: string | null = null,
		others: ValidationReport['errors'] = []
	) =>
		submissionComment({
			rejectionReason,
			ok: false,
			name: 'Dune',
			slug: 'dune',
			derivedSlug: 'dune',
			repo: 'https://github.com/artist/omarchy-dune-theme',
			sha: SHA,
			ownerVerified: true,
			errors: [],
			report: report({
				ok: false,
				errors: [
					{ code: 'PREVIEW_REJECTED', message: 'A maintainer looked at it.', path: 'preview.png' },
					...others
				],
				facts: { ...report().facts, preview_blob: blob }
			}),
			previewAccepted: false
		});
	const bot = (body: string) => ({ body, association: 'NONE', userType: 'Bot' });

	it('marks the report of a rejection with the file that was rejected', () => {
		const body = rejectedReport(A);
		expect(
			body.startsWith(`<!-- preview-rejected blob=${A} -->\n## ❌ Dune needs a new preview`)
		).toBe(true);
	});

	it('gives the reason and the steps to fix it, and nothing else', () => {
		const body = rejectedReport(A, 'The top bar is missing.');
		expect(body.split('\n').slice(1).join('\n')).toBe(
			[
				'## ❌ Dune needs a new preview',
				'',
				'The top bar is missing.',
				'',
				'### What to do',
				'',
				'1. Take a screenshot of your whole Omarchy screen with the theme applied and a few apps open ([see an example](https://themes.omarchy.org/guide#the-preview-screenshot)).',
				'2. Save it as `preview.png` in [your repository](https://github.com/artist/omarchy-dune-theme) and push.',
				'3. Comment `/recheck` on this issue. No need to open a new one.'
			].join('\n')
		);
		expect(rejectedReport(A)).toContain('\n\nThis preview does not show the theme in use.\n');
	});

	it('keeps the reason one plain paragraph, and lists other problems before the steps', () => {
		expect(rejectedReport(A, '# <b>no</b>\n\nbar?')).toContain('\n\n\\# \\<b\\>no\\</b\\> bar?\n');
		expect(rejectedReport(A, '1. no bar')).toContain('\n\n1\\. no bar.\n');
		const body = rejectedReport(A, 'no bar', [{ code: 'NO_COLORS', message: 'Add colors.toml.' }]);
		expect(body).toContain('### Also fix\n\n- **NO_COLORS** — Add colors.toml.\n\n### What to do');
		expect(body).not.toContain('PREVIEW_REJECTED');
	});

	it('reads every rejected file back from the reports on the issue', () => {
		const comments = [
			bot(`${SUBMISSION_MARKER}\n${rejectedReport(A)}`),
			bot(`${SUBMISSION_MARKER}\n## ✅ Dune passed validation`),
			{ body: rejectedReport(B), association: 'MEMBER', userType: 'User' }
		];
		expect(rejectedPreviews(comments)).toEqual([
			{ blob: A, reason: null },
			{ blob: B, reason: null }
		]);
		expect(rejectedPreviews([])).toEqual([]);
	});

	it("carries the maintainer's note in the marker, whatever it contains", () => {
		const note = 'only one small window --> is open, see <b>#12</b> "quoted"';
		const body = rejectedReport(A, `  ${note}.  `);
		expect(body.split('\n')[0]).toMatch(
			/^<!-- preview-rejected blob=a{40} reason=[A-Za-z0-9+/=]+ -->$/
		);
		expect(rejectedPreviews([bot(`${SUBMISSION_MARKER}\n${body}`)])).toEqual([
			{ blob: A, reason: note }
		]);
		// rejected again later with another note: the later one stands
		expect(
			rejectedPreviews([bot(rejectedReport(A, 'first')), bot(rejectedReport(A, 'second'))])
		).toEqual([{ blob: A, reason: 'second' }]);
	});

	it('takes no marker from the submitter, or from text quoted inside a report', () => {
		const marker = `<!-- preview-rejected blob=${B} -->`;
		const comments = [
			{ body: marker, association: 'NONE', userType: 'User' },
			{ body: marker, association: 'CONTRIBUTOR', userType: 'User' },
			// a file named like the marker, listed in the bot's own report
			bot(`${SUBMISSION_MARKER}\n## ✅ Dune passed validation\n\n\`${marker}\``)
		];
		expect(rejectedPreviews(comments)).toEqual([]);
	});
});
