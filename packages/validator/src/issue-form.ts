/**
 * Parse the body of an issue created from `.github/ISSUE_TEMPLATE/submit-theme.yml`.
 *
 * GitHub renders every form field as `### <label>` followed by the value, so we key the
 * result by label. Unfilled optional fields render as `_No response_`.
 */

export const ISSUE_FORM_FIELDS = {
	repo: 'Repository URL',
	name: 'Theme name'
} as const;

export interface IssueFormFields {
	repo: string | null;
	name: string | null;
	/** every checkbox in the form, by its text, true when ticked */
	checks: Record<string, boolean>;
}

/** The form's answers by field label, as GitHub renders them under `### <label>`. */
export function formSections(body: string): Map<string, string> {
	const sections = new Map<string, string>();
	const re = /^###\s+(.+?)\s*$/gm;
	const heads: { label: string; start: number; end: number }[] = [];
	for (let m = re.exec(body); m; m = re.exec(body))
		heads.push({ label: m[1]!, start: m.index, end: m.index + m[0].length });
	heads.forEach((h, i) => {
		const next = heads[i + 1];
		const v = body.slice(h.end, next ? next.start : body.length).trim();
		sections.set(h.label, v === '_No response_' ? '' : v);
	});
	return sections;
}

export function parseIssueForm(body: string): IssueFormFields {
	const sections = formSections(body);

	const value = (label: string): string | null => {
		const typed = [...sections].find(([l]) => l.toLowerCase() === label.toLowerCase());
		const v = typed?.[1].trim();
		if (!v) return null;
		return v.split('\n')[0]!.trim();
	};

	const checks: Record<string, boolean> = {};
	for (const m of body.matchAll(/^\s*- \[([ xX])\]\s+(.+?)\s*$/gm))
		checks[m[2]!] = m[1]!.toLowerCase() === 'x';

	return {
		repo: value(ISSUE_FORM_FIELDS.repo),
		name: value(ISSUE_FORM_FIELDS.name),
		checks
	};
}

/** The boxes the form's own YAML marks as required that the issue does not have ticked. */
export function uncheckedBoxes(body: string, form: string): string[] {
	const { checks } = parseIssueForm(body);
	return [...form.matchAll(/^\s*- label: (.+)\n\s+required: true$/gm)]
		.map((m) => m[1]!.trim().replace(/^'(.*)'$/, '$1'))
		.filter((label) => !checks[label]);
}
