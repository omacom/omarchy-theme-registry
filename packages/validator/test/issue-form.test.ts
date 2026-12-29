import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseIssueForm, uncheckedBoxes } from '../src/issue-form.ts';

const body = `### Repository URL

https://github.com/someone/omarchy-nujabes-theme

### Theme name

Nujabes

### Before you submit

- [X] The preview and backgrounds contain no personal information.
- [ ] Something optional

### Anything else?

_No response_
`;

describe('parseIssueForm', () => {
	it('reads fields by label', () => {
		const f = parseIssueForm(body);
		expect(f.repo).toBe('https://github.com/someone/omarchy-nujabes-theme');
		expect(f.name).toBe('Nujabes');
		expect(f.checks['The preview and backgrounds contain no personal information.']).toBe(true);
		expect(f.checks['Something optional']).toBe(false);
	});

	it('treats unfilled fields as null', () => {
		const f = parseIssueForm('### Repository URL\n\n_No response_\n\n### Theme name\n\n\n');
		expect(f.repo).toBeNull();
		expect(f.name).toBeNull();
	});

	it('keeps only the first line of a value and handles CRLF', () => {
		const f = parseIssueForm('### Repository URL\r\n\r\nhttps://github.com/a/b\r\nextra\r\n');
		expect(f.repo).toBe('https://github.com/a/b');
	});

	it('finds a field whatever the case of its heading', () => {
		const f = parseIssueForm('### Repository Url\n\nhttps://github.com/a/b\n');
		expect(f.repo).toBe('https://github.com/a/b');
	});

	it('handles a body that is not a form', () => {
		const f = parseIssueForm('hello');
		expect(f).toEqual({ repo: null, name: null, checks: {} });
	});
});

describe('uncheckedBoxes', () => {
	const form = readFileSync(
		new URL('../../../.github/ISSUE_TEMPLATE/submit-theme.yml', import.meta.url),
		'utf8'
	);
	const all = uncheckedBoxes('### Repository URL\n\nhttps://github.com/a/b\n', form);

	it('names each required box of the submission form when there are none', () => {
		expect(all.length).toBe(form.match(/required: true/g)!.length - 1);
		expect(all.every((box) => form.includes(box))).toBe(true);
	});

	it('leaves out the ticked ones', () => {
		const [first, ...rest] = all;
		expect(
			uncheckedBoxes(`- [ ] ${first}\n${rest.map((b) => `- [X] ${b}`).join('\n')}`, form)
		).toEqual([first]);
	});
});
