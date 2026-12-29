/**
 * The "Catalog build" section of the build's run summary: the counts, and a table of the listed
 * themes that are not in the catalog as they should be, with the reason. For maintainers.
 */
export interface BuildProblem {
	slug: string;
	status: string;
	reason?: string;
	errors?: string[];
}

export interface BuildSummaryInput {
	generatedAt: string;
	counts: Record<string, number>;
	problems: BuildProblem[];
	/** slug → repository URL, to link each theme */
	repos: Record<string, string>;
}

const COUNT_LABELS: [status: string, label: string][] = [
	['ok', 'Listed'],
	['last-good', 'Kept from an earlier build'],
	['excluded', 'Left out'],
	['missing', 'Repository missing'],
	['hidden', 'Hidden']
];
const STATUS_LABELS: Record<string, string> = {
	'last-good': 'Kept from an earlier build',
	excluded: 'Left out',
	missing: 'Missing'
};
const MAX_ERRORS = 3;

/**
 * Text for one table cell. A line break or a pipe would end the row, and file names come from the
 * theme's repository, so anything Markdown or HTML would act on is escaped.
 */
const cell = (text: string) =>
	text
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/[\\`*_[\]<>|~&]/g, '\\$&');

/**
 * `CODE path: message` with the code set apart. A failed git command says what went wrong after
 * the first line, which is only the command itself.
 */
function problemLine(error: string): string {
	const git = /^(.*?)Command failed: [^\n]*\n([\s\S]*\S)/.exec(error);
	const text = (git ? `${git[1]}${git[2]}` : error).replace(
		/\b(?:[0-9a-f]{64}|[0-9a-f]{40})\b/g,
		(sha) => sha.slice(0, 7)
	);
	const finding = /^([A-Z][A-Z0-9_]+)(?: ([^:]+))?: ([\s\S]+)$/.exec(text);
	if (!finding) return cell(text);
	const [, code, path, message] = finding;
	return `\`${code}\`${path ? ` ${cell(path)}:` : ''} ${cell(message!)}`;
}

export function renderBuildSummary(input: BuildSummaryInput): string {
	const out = [
		`### Catalog build · ${input.generatedAt.replace('T', ' ').slice(0, 16)} UTC`,
		'',
		`| ${COUNT_LABELS.map(([, label]) => label).join(' | ')} |`,
		`|${COUNT_LABELS.map(() => '---:|').join('')}`,
		`| ${COUNT_LABELS.map(([status]) => input.counts[status] ?? 0).join(' | ')} |`
	];
	if (!input.problems.length) return out.join('\n');

	out.push('', '#### Themes with problems', '', '| Theme | Status | Problem |', '|---|---|---|');
	for (const p of input.problems) {
		const errors = p.errors?.length ? p.errors : [p.reason ?? 'The repository is gone or private.'];
		const lines = errors.slice(0, MAX_ERRORS).map(problemLine);
		if (errors.length > MAX_ERRORS) lines.push(`…and ${errors.length - MAX_ERRORS} more`);
		const repo = input.repos[p.slug];
		const theme = repo ? `[${cell(p.slug)}](${repo})` : cell(p.slug);
		out.push(`| ${theme} | ${STATUS_LABELS[p.status] ?? cell(p.status)} | ${lines.join('<br>')} |`);
	}
	return out.join('\n');
}
