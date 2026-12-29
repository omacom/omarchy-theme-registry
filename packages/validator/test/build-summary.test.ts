import { describe, expect, it } from 'vitest';
import { renderBuildSummary, type BuildSummaryInput } from '../../../scripts/build-summary.ts';

const input = (over: Partial<BuildSummaryInput> = {}): BuildSummaryInput => ({
	generatedAt: '2026-12-29T11:26:22.079Z',
	counts: { ok: 1131, 'last-good': 0, excluded: 8, hidden: 4, missing: 1 },
	problems: [],
	repos: {},
	...over
});
const rows = (markdown: string) =>
	markdown.split('#### Themes with problems')[1]!.trim().split('\n');

describe('renderBuildSummary', () => {
	it('shows only the counts when nothing is wrong', () => {
		const md = renderBuildSummary(input());
		expect(md).toContain('### Catalog build · 2026-12-29 11:26 UTC');
		expect(md).toContain('| 1131 | 0 | 8 | 1 | 4 |');
		expect(md).not.toContain('Themes with problems');
	});

	it('keeps a multi-line git error in one row, without the command', () => {
		const sha = '33dda2e0b994e25fba5895cc112b8fe0e0136f54a6fba7617fecb21ac8acfe19';
		const md = renderBuildSummary(
			input({
				problems: [
					{
						slug: 'blame',
						status: 'excluded',
						errors: [
							`clone failed: Command failed: git fetch -q origin ${sha}\nfatal: couldn't find remote ref ${sha}\n`
						]
					},
					{ slug: 'bitcoin-paper', status: 'missing' }
				],
				repos: { blame: 'https://github.com/a/blame' }
			})
		);
		expect(rows(md).slice(2)).toEqual([
			"| [blame](https://github.com/a/blame) | Left out | clone failed: fatal: couldn't find remote ref 33dda2e |",
			'| bitcoin-paper | Missing | The repository is gone or private. |'
		]);
	});

	it('sets codes apart, escapes file names and caps the findings', () => {
		const md = renderBuildSummary(
			input({
				problems: [
					{
						slug: 'x',
						status: 'excluded',
						errors: ['SYMLINK a|<b>.png: Not allowed.', 'B_ONE: b', 'C_TWO: c', 'D_THREE: d']
					}
				]
			})
		);
		expect(rows(md)[2]).toBe(
			'| x | Left out | `SYMLINK` a\\|\\<b\\>.png: Not allowed.<br>`B_ONE` b<br>`C_TWO` c<br>…and 1 more |'
		);
	});
});
