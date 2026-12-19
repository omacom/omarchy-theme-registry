/**
 * A maintainer's say on a listed theme's preview, where the validator gets it wrong.
 *
 *   node scripts/flag-preview.ts <slug> …            # it is just the wallpaper, though not caught
 *   node scripts/flag-preview.ts --accept <slug> …   # it is fine, though flagged
 *   node scripts/flag-preview.ts --remove <slug> …   # take back either
 *
 * Flagging writes `overrides/wallpaper-previews.json`; accepting writes `accepted_preview` into
 * `themes/<slug>.json` (what `/accept-preview` on a submission does for a theme not listed yet).
 * Either records the git blob id of the preview file the repository has right now, so it stops
 * applying by itself when the artist pushes a different one. Env: GITHUB_TOKEN.
 */
import { join } from 'node:path';
import { PREVIEW_CANDIDATES } from '@omarchy-themes/schema';
import { repoOwnerAndName } from '@omarchy-themes/validator';
import {
	OVERRIDES_DIR,
	THEMES_DIR,
	githubToken,
	loadRegistry,
	readJsonOr,
	writeJson
} from './lib.ts';

const args = process.argv.slice(2);
const remove = args.includes('--remove');
const accept = args.includes('--accept');
const slugs = args.filter((a) => !a.startsWith('--'));
if (!slugs.length)
	throw new Error('usage: flag-preview.ts [--accept | --remove] <slug> [<slug> …]');

const file = join(OVERRIDES_DIR, 'wallpaper-previews.json');
const flagged = await readJsonOr<Record<string, string>>(file, {});
const bySlug = new Map((await loadRegistry()).map((e) => [e.slug, e]));
const token = githubToken();
let failed = false;

/** Git blob id of the file the build renders: the first preview candidate at the repository root. */
async function currentPreview(repo: string): Promise<{ path: string; sha: string } | string> {
	const { owner, name } = repoOwnerAndName(repo);
	const res = await fetch(`https://api.github.com/repos/${owner}/${name}/git/trees/HEAD`, {
		headers: {
			accept: 'application/vnd.github+json',
			'user-agent': 'omarchy-themes-registry',
			...(token ? { authorization: `Bearer ${token}` } : {})
		}
	});
	if (!res.ok) return `GitHub answered ${res.status} for ${repo}`;
	const { tree } = (await res.json()) as { tree: { path: string; type: string; sha: string }[] };
	const preview = PREVIEW_CANDIDATES.map((c) =>
		tree.find((f) => f.type === 'blob' && f.path === c)
	).find(Boolean);
	return preview ?? `no preview at the root of ${repo}`;
}

for (const slug of slugs) {
	const entry = bySlug.get(slug);
	if (!entry) {
		console.error(`${slug}: not in themes/`);
		failed = true;
		continue;
	}
	// One say per theme: each mode clears the other.
	const { accepted_preview: _accepted, ...rest } = entry;
	if (remove) {
		delete flagged[slug];
		if (_accepted) await writeJson(join(THEMES_DIR, `${slug}.json`), rest);
		console.log(`${slug}: cleared`);
		continue;
	}
	const preview = await currentPreview(entry.repo);
	if (typeof preview === 'string') {
		console.error(`${slug}: ${preview}`);
		failed = true;
		continue;
	}
	if (accept) {
		delete flagged[slug];
		await writeJson(join(THEMES_DIR, `${slug}.json`), { ...rest, accepted_preview: preview.sha });
	} else {
		flagged[slug] = preview.sha;
		if (_accepted) await writeJson(join(THEMES_DIR, `${slug}.json`), rest);
	}
	console.log(`${slug}: ${accept ? 'accepted' : 'flagged'} ${preview.path} ${preview.sha}`);
}

await writeJson(
	file,
	Object.fromEntries(Object.entries(flagged).sort(([a], [b]) => a.localeCompare(b)))
);
process.exit(failed ? 1 : 0);
