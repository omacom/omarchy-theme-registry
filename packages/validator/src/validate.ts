import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import {
	BACKGROUND_COMPANION_STILL_EXTENSIONS,
	BUILTIN_THEMES,
	LAST_OMARCHY_WITHOUT_THEME_TOML,
	LIMITS,
	PALETTE_LEGACY_ALIASES,
	PREVIEW_REQUIRED_FROM,
	PALETTE_REQUIRED_KEYS,
	THRESHOLDS,
	type Finding,
	type ValidationReport
} from '@omarchy-themes/schema';
import type { RepoMeta } from './github.ts';
import {
	detectGeneration,
	findPreview,
	hasRootFileMatching,
	ignoredOnInstall,
	inspectBackgrounds,
	installedFiles,
	readRootFile,
	suspiciousFiles,
	walkTree
} from './inspect.ts';
import {
	hueBucket,
	isCompletePalette,
	missingRequiredKeys,
	modeFromBackground,
	paletteFromAlacritty,
	palettesFromThemeToml,
	parseColorsToml,
	type PaletteResult
} from './palette.ts';
import { SAMPLE_SIZE, matchWallpapers, type ImageSample } from './preview-match.ts';
import { deriveSlug, isValidSlug } from './slug.ts';

export interface ValidateOptions {
	/** checked-out theme directory */
	dir: string;
	/** canonical repo URL — used for slug derivation */
	repoUrl: string;
	/** GitHub metadata, if available (null when validating a local directory only) */
	meta?: RepoMeta | null;
	/**
	 * The install name: the registry entry's slug for a listed theme, or `assignSlug`'s answer for
	 * a submission. Defaults to what Omarchy derives from the repo name.
	 */
	slug?: string;
	/** slugs already in the registry (excluding this theme's own, when re-validating) */
	takenSlugs?: Iterable<string>;
	/**
	 * The registry entry's `repo_id`, when validating a listed theme: `null` if the entry has none.
	 * Leave it out for a repo that is not listed yet (a submission).
	 */
	expectedRepoId?: number | null;
	/** image dimension probe; injected so the validator has no hard dependency on sharp */
	probeImage?: (absPath: string) => Promise<{ width: number; height: number } | null>;
	/**
	 * The image scaled down to fit `size`×`size` at its own aspect ratio, as RGB, or null if it
	 * can't be decoded. Injected like `probeImage`; without it the preview is not compared to the
	 * wallpapers.
	 */
	sampleImage?: (absPath: string, size: number) => Promise<ImageSample | null>;
	/**
	 * Validating a submission rather than a listed theme. A preview that is only the wallpaper
	 * (`PREVIEW_IS_WALLPAPER`) then blocks; for a theme already listed it stays a warning, so the
	 * rule takes nothing off the marketplace.
	 */
	submission?: boolean;
	/**
	 * A maintainer accepted the preview although the validator takes it for the wallpaper: the
	 * git blob id of the file they accepted (the registry entry's `accepted_preview`), or `true`
	 * to accept the one in `dir` now. No `PREVIEW_IS_WALLPAPER` then, unless the file changed.
	 */
	acceptedPreview?: string | true;
	/**
	 * A maintainer looked at the preview and sent the submission back (`/reject-preview`): the
	 * files rejected so far, or `true` to reject the one in `dir` now (with `rejectionReason`, if
	 * they gave one). The same file is refused again (`PREVIEW_REJECTED`) however the automatic
	 * check judges it; a new file is judged afresh. Accepting wins.
	 */
	rejectedPreview?: readonly RejectedPreview[] | true;
	/** what the maintainer wrote after `/reject-preview`, for `rejectedPreview: true` */
	rejectionReason?: string | null;
	/**
	 * Do not compare the preview with the wallpapers again: the git blob id of a preview already
	 * judged, or `true` for whatever is there. The comparison reads every wallpaper, so the
	 * catalog build makes it once per preview file (see `settlePreviewVerdict`), not once per build.
	 */
	judgedPreview?: string | true;
}

/** A preview file a maintainer sent back, and the note they left with it. */
export interface RejectedPreview {
	/** git blob id of the file */
	blob: string;
	reason: string | null;
}

/** A maintainer's note as one line: it is shown to the submitter, and kept in a comment marker. */
export function rejectionNote(text: string | null | undefined): string | null {
	const note = (text ?? '')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 600)
		.replace(/[.\s]+$/, '');
	return note || null;
}

/** The id git gives a file with these bytes (`git hash-object`), as GitHub's tree API reports it. */
export function gitBlobId(bytes: Uint8Array): string {
	return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

class Report {
	errors: Finding[] = [];
	warnings: Finding[] = [];
	error(code: string, message: string, path?: string) {
		this.errors.push(path ? { code, message, path } : { code, message });
	}
	warn(code: string, message: string, path?: string) {
		this.warnings.push(path ? { code, message, path } : { code, message });
	}
}

function fmtMb(bytes: number): string {
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * The still in `backgrounds/` the preview mostly consists of, if it is just the wallpapers
 * (`THRESHOLDS.previewWallpaperShare`): it shows them and nothing of the theme applied to Omarchy.
 */
async function wallpaperUsedAsPreview(
	dir: string,
	previewPath: string,
	wallpapers: { path: string; bytes: number }[],
	sampleImage: NonNullable<ValidateOptions['sampleImage']>
): Promise<string | null> {
	const preview = await sampleImage(`${dir}/${previewPath}`, SAMPLE_SIZE);
	if (!preview) return null;
	const stills = new Set<string>(BACKGROUND_COMPANION_STILL_EXTENSIONS);
	const candidates = wallpapers.filter(
		(f) => stills.has(extname(f.path).slice(1)) && f.bytes <= LIMITS.imageBytes
	);
	const loaded: (ImageSample | null)[] = new Array(candidates.length).fill(null);
	let next = 0;
	const worker = async () => {
		while (next < candidates.length) {
			const i = next++;
			loaded[i] = await sampleImage(`${dir}/${candidates[i]!.path}`, SAMPLE_SIZE);
		}
	};
	await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, worker));
	const paths: string[] = [];
	const samples: ImageSample[] = [];
	for (let i = 0; i < candidates.length; i++) {
		const sample = loaded[i];
		if (!sample) continue;
		paths.push(candidates[i]!.path);
		samples.push(sample);
	}
	const match = matchWallpapers(preview, samples);
	return match.share >= THRESHOLDS.previewWallpaperShare ? paths[match.best]! : null;
}

/** Every code `repoFindings` can produce. */
export const REPO_META_CODES: ReadonlySet<string> = new Set([
	'REPO_MISSING',
	'REPO_PRIVATE',
	'REPO_ARCHIVED',
	'REPO_MOVED',
	'REPO_TOO_LARGE',
	'REPO_NO_TOPIC',
	'REPO_NO_LICENSE',
	'REPO_UNPINNED',
	'REPO_REPLACED'
]);

/**
 * The checks that depend only on GitHub metadata, not on the checked-out tree. The catalog build
 * re-runs them on a cached validation, since the metadata can change without a new commit.
 * `expectedRepoId` is as in {@link ValidateOptions}.
 */
export function repoFindings(
	meta: RepoMeta,
	expectedRepoId?: number | null
): { errors: Finding[]; warnings: Finding[] } {
	const r = new Report();
	if (meta.missing) r.error('REPO_MISSING', 'Repository does not exist or is not accessible.');
	else if (expectedRepoId === null)
		r.error(
			'REPO_UNPINNED',
			`The registry entry has no repo_id, so this can't be confirmed as the repository that was submitted. A maintainer must check it and add repo_id ${meta.id}.`
		);
	else if (expectedRepoId !== undefined && meta.id !== expectedRepoId)
		r.error(
			'REPO_REPLACED',
			`This is not the repository that was submitted: its id is ${meta.id}, the registry entry pins ${expectedRepoId}. It was deleted and re-created, or replaced. A maintainer must review it before it is listed again.`
		);
	if (meta.isPrivate) r.error('REPO_PRIVATE', 'Repository is private.');
	if (meta.isArchived)
		r.warn('REPO_ARCHIVED', 'Repository is archived; it still installs, but nobody maintains it.');
	if (meta.movedTo)
		r.warn(
			'REPO_MOVED',
			`Repository has moved to ${meta.movedTo}; the registry follows it to the new address.`
		);
	if (meta.sizeKb * 1024 > LIMITS.repoSizeBytes)
		r.error(
			'REPO_TOO_LARGE',
			`Repository is ${fmtMb(meta.sizeKb * 1024)}; the limit is ${fmtMb(LIMITS.repoSizeBytes)}.`
		);
	if (!meta.topics.includes('omarchy-theme'))
		r.warn('REPO_NO_TOPIC', 'Add the GitHub topic `omarchy-theme` so the theme is discoverable.');
	if (!meta.license) r.warn('REPO_NO_LICENSE', 'GitHub reports no recognised license.');
	return { errors: r.errors, warnings: r.warnings };
}

export async function validateTheme(opts: ValidateOptions): Promise<ValidationReport> {
	const r = new Report();
	const meta = opts.meta ?? null;
	const taken = new Set(opts.takenSlugs ?? []);

	// ── repo-level ─────────────────────────────────────────────────────────
	if (meta) {
		const repo = repoFindings(meta, opts.expectedRepoId);
		r.errors.push(...repo.errors);
		r.warnings.push(...repo.warnings);
	}

	// ── slug ───────────────────────────────────────────────────────────────
	const derived = deriveSlug(opts.repoUrl);
	const slug = opts.slug ?? derived;
	if (!isValidSlug(slug)) {
		r.error(
			'SLUG_INVALID',
			`Repository name gives the install name "${slug}", which Omarchy refuses. It must match ^[a-z0-9_][a-z0-9._+-]*$ (rename the repo).`
		);
	} else {
		// A listed theme keeps its slug whatever the repo is called, so only a maintainer can fix it.
		const listed = opts.expectedRepoId !== undefined;
		if ((BUILTIN_THEMES as readonly string[]).includes(slug))
			r.error(
				'SLUG_BUILTIN',
				listed
					? `"${slug}" is now a built-in Omarchy theme name; a maintainer must give this theme a different install name.`
					: `"${slug}" is a built-in Omarchy theme name; a community theme cannot shadow it. Rename the repo.`
			);
		if (taken.has(slug))
			r.error(
				'SLUG_TAKEN',
				`"${slug}" is already the install name of another listed theme. Rename the repo so it gets a different one.`
			);
		const repoName = basename(opts.repoUrl);
		if (!/^omarchy-.+-theme$/i.test(repoName))
			r.warn(
				'REPO_NAME_CONVENTION',
				`Recommended repo name is omarchy-${derived}-theme (it installs as "${slug}" either way).`
			);
	}

	// ── tree ───────────────────────────────────────────────────────────────
	const tree = await walkTree(opts.dir);
	for (const s of tree.symlinks)
		r.error('SYMLINK', 'Symlinks are dropped on install and not allowed in listed themes.', s);

	const generation = detectGeneration(tree);
	const ignored = ignoredOnInstall(tree).filter((p) => !tree.symlinks.includes(p));
	if (ignored.length)
		r.warn(
			'IGNORED_ON_INSTALL',
			`These files are dropped when the theme is installed from a repo and are regenerated from colors.toml: ${ignored.join(', ')}.`
		);

	// nested layout: no colors.toml or theme.toml at root but one exists deeper
	const paletteFiles = ['colors.toml', 'theme.toml'];
	const nested = tree.files.find(
		(f) => f.path.includes('/') && paletteFiles.includes(basename(f.path))
	);
	if (!paletteFiles.some((f) => tree.rootFiles.has(f)) && nested)
		r.error(
			'THEME_NESTED',
			`Theme files must be at the repository root; found ${nested.path}. Omarchy clones the whole repo and looks at the top level only.`,
			nested.path
		);

	// ── palette ────────────────────────────────────────────────────────────
	let palette: PaletteResult | null = null;
	let paletteSource: 'colors.toml' | 'theme.toml' | 'alacritty.toml' | null = null;
	/** the modes a theme.toml has colors for */
	let themeModes: ('light' | 'dark')[] = [];
	const colorsText = await readRootFile(opts.dir, 'colors.toml');
	// A theme for older versions of Omarchy too ships both, and is listed as it looks on those.
	const themeText = await readRootFile(opts.dir, 'theme.toml');
	/** the same for a theme with both files: only newer versions look in the folders for these */
	let newerModes: ('light' | 'dark')[] = [];
	if (colorsText !== null) {
		if (themeText !== null)
			try {
				newerModes = palettesFromThemeToml(themeText).palettes.map((p) => p.mode);
			} catch (e) {
				r.warn(
					'COLORS_PARSE',
					`theme.toml is not valid TOML, so the theme does not work on versions of Omarchy that read it: ${(e as Error).message}`,
					'theme.toml'
				);
			}
		try {
			palette = parseColorsToml(colorsText);
			paletteSource = 'colors.toml';
		} catch (e) {
			r.error(
				'COLORS_PARSE',
				`colors.toml is not valid TOML: ${(e as Error).message}`,
				'colors.toml'
			);
		}
	} else if (themeText !== null) {
		try {
			const { palettes } = palettesFromThemeToml(themeText);
			themeModes = palettes.map((p) => p.mode);
			palette = palettes[0]?.palette ?? null;
			paletteSource = 'theme.toml';
			if (!palette)
				r.error(
					'PALETTE_MISSING',
					'theme.toml has no [colors], [light.colors] or [dark.colors]. A theme needs a palette.',
					'theme.toml'
				);
			for (const other of palettes.slice(1)) {
				const missing = missingRequiredKeys(other.palette.colors);
				if (missing.length)
					r.error(
						'PALETTE_INCOMPLETE',
						`The ${other.mode} palette is missing required keys: ${missing.join(', ')}.`,
						'theme.toml'
					);
			}
			r.warn(
				'THEME_TOML_ONLY',
				`Needs a newer Omarchy than ${LAST_OMARCHY_WITHOUT_THEME_TOML}, which does not read theme.toml. To work on older versions too, add a colors.toml and put wallpapers directly in backgrounds/.`,
				'theme.toml'
			);
		} catch (e) {
			r.error(
				'COLORS_PARSE',
				`theme.toml is not valid TOML: ${(e as Error).message}`,
				'theme.toml'
			);
		}
	} else {
		const alacritty = await readRootFile(opts.dir, 'alacritty.toml');
		if (alacritty !== null) {
			try {
				palette = paletteFromAlacritty(alacritty);
				paletteSource = 'alacritty.toml';
				r.warn(
					'PALETTE_LEGACY',
					'No colors.toml; the palette is derived from alacritty.toml the way Omarchy does on install. Add a colors.toml for full control.',
					'alacritty.toml'
				);
			} catch (e) {
				r.error(
					'COLORS_PARSE',
					`alacritty.toml is not valid TOML: ${(e as Error).message}`,
					'alacritty.toml'
				);
			}
		} else {
			r.error(
				'PALETTE_MISSING',
				'No colors.toml or theme.toml (and no legacy alacritty.toml to derive a palette from). A theme needs a palette.'
			);
		}
	}

	let mode: 'dark' | 'light' | null = null;
	let hue: ReturnType<typeof hueBucket> | null = null;
	let paletteComplete = false;
	if (palette) {
		const missing = missingRequiredKeys(palette.colors);
		if (missing.length)
			r.error(
				'PALETTE_INCOMPLETE',
				`Palette is missing required keys: ${missing.join(', ')}.`,
				paletteSource!
			);
		if (palette.badKeys.length) {
			const required = new Set<string>(PALETTE_REQUIRED_KEYS);
			const bad = palette.badKeys.filter((k) => required.has(PALETTE_LEGACY_ALIASES[k] ?? k));
			const badOptional = palette.badKeys.filter(
				(k) => !required.has(PALETTE_LEGACY_ALIASES[k] ?? k)
			);
			if (bad.length)
				r.error(
					'PALETTE_BAD_VALUE',
					`These keys are not valid colours: ${bad.join(', ')}.`,
					paletteSource!
				);
			if (badOptional.length)
				r.warn(
					'PALETTE_BAD_VALUE',
					`These optional keys are not valid colours and will be ignored: ${badOptional.join(', ')}.`,
					paletteSource!
				);
		}
		if (palette.unknownKeys.length)
			r.warn(
				'PALETTE_UNKNOWN_KEYS',
				`Unknown keys are ignored by Omarchy: ${palette.unknownKeys.join(', ')}.`,
				paletteSource!
			);
		paletteComplete = isCompletePalette(palette.colors);
		if (!paletteComplete && !missing.length)
			r.warn(
				'PALETTE_PARTIAL',
				'Palette is missing optional keys; Omarchy will derive them, but explicit values render better.',
				paletteSource!
			);

		const hasLightMarker = tree.rootFiles.has('light.mode');
		const bg = palette.colors.background;
		const luminanceMode = bg ? modeFromBackground(bg) : null;
		mode = palette.declaredMode ?? (hasLightMarker ? 'light' : luminanceMode);
		// Omarchy takes the mode from theme.toml alone when there is one
		if (
			paletteSource !== 'theme.toml' &&
			palette.declaredMode &&
			hasLightMarker &&
			palette.declaredMode !== 'light'
		)
			r.warn(
				'MODE_CONFLICT',
				`colors.toml says mode = "${palette.declaredMode}" but a light.mode marker file is present.`
			);
		if (!palette.declaredMode)
			r.warn(
				'MODE_UNDECLARED',
				`Add mode = "${mode ?? 'dark'}" to colors.toml instead of relying on background luminance.`,
				'colors.toml'
			);
		if (mode && luminanceMode && mode !== luminanceMode)
			r.warn(
				'MODE_LUMINANCE',
				`Declared ${mode} mode but the background ${bg} looks ${luminanceMode}.`
			);

		if (palette.colors.accent) hue = hueBucket(palette.colors.accent);
	}

	// ── backgrounds ────────────────────────────────────────────────────────
	const backgrounds = inspectBackgrounds(tree, themeModes);
	const modeFolders = themeModes.map((m) => `backgrounds/${m}/`).join(' or ');
	// A theme is a palette and wallpapers: without one, applying it leaves whatever wallpaper was
	// there before, so a listing needs at least one.
	if (backgrounds.usable.length === 0)
		r.error(
			'BACKGROUNDS_NONE',
			themeModes.length
				? `No wallpapers found directly in backgrounds/ or in ${modeFolders}; add at least one (jpg, png, webp, …).`
				: 'No wallpapers found directly in backgrounds/; add at least one (jpg, png, webp, …).'
		);
	const skipped = newerModes.length
		? inspectBackgrounds(tree, newerModes).skipped
		: backgrounds.skipped;
	for (const f of skipped)
		r.warn(
			'BACKGROUND_SKIPPED',
			themeModes.length
				? `Omarchy only uses wallpapers directly inside backgrounds/ or ${modeFolders} with a lowercase supported extension (.jpg, .png, .webp, .mp4, …), and intro and loop videos in an intros/ or loops/ folder beside them. A folder for a mode needs colors for that mode in theme.toml.`
				: 'Omarchy only installs wallpapers directly inside backgrounds/ with a lowercase supported extension (.jpg, .png, .webp, .mp4, …), and intro and loop videos directly inside backgrounds/intros/ and backgrounds/loops/.',
			f.path
		);
	for (const f of backgrounds.orphans)
		r.warn(
			'BACKGROUND_COMPANION_ORPHAN',
			`No still called ${basename(f.path).replace(/\.[^.]+$/, '')} (.jpg, .jpeg, .png, .bmp or .webp) directly in backgrounds/, so Omarchy never plays this video. An intro or loop is named after its still.`,
			f.path
		);
	if (backgrounds.hasVideo)
		r.warn(
			'BACKGROUND_VIDEO',
			'Video backgrounds are supported but heavy; make sure the repo stays small.'
		);
	if (backgrounds.totalBytes > THRESHOLDS.backgroundsTotalBytes)
		r.warn(
			'BACKGROUNDS_LARGE',
			`backgrounds/ is ${fmtMb(backgrounds.totalBytes)}; re-encode with: \`magick in.png -strip -resize '3840>' -quality 82 out.webp\``
		);
	for (const f of [...backgrounds.companions, ...backgrounds.orphans])
		if (f.bytes > LIMITS.imageBytes)
			r.error(
				'IMAGE_TOO_LARGE',
				`${fmtMb(f.bytes)} exceeds the ${fmtMb(LIMITS.imageBytes)} per-file limit.`,
				f.path
			);
	for (const f of backgrounds.usable) {
		if (f.bytes > LIMITS.imageBytes)
			r.error(
				'IMAGE_TOO_LARGE',
				`${fmtMb(f.bytes)} exceeds the ${fmtMb(LIMITS.imageBytes)} per-file limit.`,
				f.path
			);
		else if (f.bytes > THRESHOLDS.backgroundBytes)
			r.warn('BACKGROUND_HEAVY', `${fmtMb(f.bytes)}; consider re-encoding as WebP.`, f.path);
		if (/[^\x21-\x7e]/.test(basename(f.path)))
			r.warn(
				'BACKGROUND_FILENAME',
				'Filename has spaces or non-ASCII characters; keep names simple (01-name.webp).',
				f.path
			);
	}

	// ── preview ────────────────────────────────────────────────────────────
	const previewPath = findPreview(tree);
	let previewBlob: string | null = null;
	if (!previewPath) {
		r.error(
			'PREVIEW_MISSING',
			'No preview.png at the repository root. Omarchy shows this file in its theme switcher, so add a 16:9 screenshot of the theme on a real desktop as preview.png.'
		);
	} else {
		const pf = tree.files.find((f) => f.path === previewPath)!;
		if (pf.bytes <= LIMITS.imageBytes)
			previewBlob = gitBlobId(await readFile(`${opts.dir}/${previewPath}`));
		const accepted =
			opts.acceptedPreview === true ||
			(opts.acceptedPreview !== undefined && opts.acceptedPreview === previewBlob);
		if (pf.bytes > LIMITS.imageBytes)
			r.error(
				'IMAGE_TOO_LARGE',
				`${fmtMb(pf.bytes)} exceeds the ${fmtMb(LIMITS.imageBytes)} per-file limit.`,
				previewPath
			);
		if (opts.probeImage) {
			const dims = await opts.probeImage(`${opts.dir}/${previewPath}`);
			if (!dims) r.error('PREVIEW_UNREADABLE', 'Preview image could not be decoded.', previewPath);
			else {
				if (dims.width * dims.height > LIMITS.imagePixels)
					r.error(
						'IMAGE_TOO_MANY_PIXELS',
						`${dims.width}×${dims.height} exceeds the ${LIMITS.imagePixels / 1e6} MP limit.`,
						previewPath
					);
				if (dims.width < LIMITS.previewMinWidth)
					r.error(
						'PREVIEW_TOO_SMALL',
						`Preview is ${dims.width}px wide; at least ${LIMITS.previewMinWidth}px is required.`,
						previewPath
					);
				const ratio = dims.width / dims.height;
				if (Math.abs(ratio - 16 / 9) > 0.08)
					r.warn(
						'PREVIEW_ASPECT',
						`Preview is ${dims.width}×${dims.height}; a 16:9 screenshot fits the gallery best.`,
						previewPath
					);
			}
		}
		const earlier =
			opts.rejectedPreview === true
				? undefined
				: (opts.rejectedPreview ?? []).find((r) => r.blob === previewBlob);
		const rejected = !accepted && (opts.rejectedPreview === true || earlier !== undefined);
		if (rejected) {
			const note = rejectionNote(
				opts.rejectedPreview === true ? opts.rejectionReason : earlier?.reason
			);
			r.error(
				'PREVIEW_REJECTED',
				// what to do about it is in the comment the submitter gets (`rejectionComment`)
				`A maintainer looked at ${previewPath} and ${note ? `sent it back: "${note}".` : 'it does not show the theme in use.'}`,
				previewPath
			);
		}
		const judged = opts.judgedPreview === true || opts.judgedPreview === previewBlob;
		if (opts.sampleImage && !accepted && !rejected && !judged && pf.bytes <= LIMITS.imageBytes) {
			const wallpaper = await wallpaperUsedAsPreview(
				opts.dir,
				previewPath,
				backgrounds.usable,
				opts.sampleImage
			);
			if (wallpaper) {
				const message = `${previewPath} is mostly the wallpaper ${wallpaper}, so it does not show what the theme looks like in use. Open a few apps (a terminal, an editor, the Omarchy menu), take a screenshot of the whole screen and save that as ${previewPath}.`;
				if (opts.submission) r.error('PREVIEW_IS_WALLPAPER', message, previewPath);
				else r.warn('PREVIEW_IS_WALLPAPER', message, previewPath);
			}
		}
	}

	// ── misc facts & hygiene ───────────────────────────────────────────────
	const hasReadme = hasRootFileMatching(tree, /^readme(\.|$)/i);
	const hasLicenseFile = hasRootFileMatching(tree, /^(licen[cs]e|copying)(\.|$)/i);
	if (!hasReadme) r.warn('NO_README', 'Add a README with a screenshot and the install command.');
	if (!hasLicenseFile)
		r.warn(
			'NO_LICENSE_FILE',
			'Add a LICENSE file (and credit wallpaper sources if they are not yours).'
		);

	const vscode = await readRootFile(opts.dir, 'vscode.json');
	if (vscode !== null) {
		try {
			const j = JSON.parse(vscode) as { extension?: string };
			if (j.extension)
				r.warn(
					'VSCODE_EXTENSION',
					`vscode.json names the extension "${j.extension}", which is ignored on repo install anyway.`,
					'vscode.json'
				);
		} catch {
			r.warn('VSCODE_JSON_INVALID', 'vscode.json is not valid JSON.', 'vscode.json');
		}
	}

	for (const p of suspiciousFiles(tree))
		r.warn(
			'NON_THEME_PAYLOAD',
			'Script, launcher or binary. It stays in your repository; a marketplace install does not check it out.',
			p
		);
	const installed = installedFiles(tree, backgrounds);

	for (const f of tree.files) {
		if (f.isSymlink || f.path.startsWith('backgrounds/') || f.path === previewPath) continue;
		if (
			/\.(png|jpe?g|webp|gif|mp4|webm|mov|mkv)$/i.test(extname(f.path)) &&
			f.bytes > LIMITS.imageBytes
		)
			r.error(
				'IMAGE_TOO_LARGE',
				`${fmtMb(f.bytes)} exceeds the ${fmtMb(LIMITS.imageBytes)} per-file limit.`,
				f.path
			);
	}
	if (tree.totalBytes > LIMITS.repoSizeBytes)
		r.error(
			'REPO_TOO_LARGE',
			`Checked-out tree is ${fmtMb(tree.totalBytes)}; the limit is ${fmtMb(LIMITS.repoSizeBytes)}.`
		);

	return {
		ok: r.errors.length === 0,
		errors: r.errors,
		warnings: r.warnings,
		facts: {
			slug: isValidSlug(slug) ? slug : null,
			mode,
			hue,
			colors: palette?.colors ?? null,
			palette_source: paletteSource,
			palette_complete: paletteComplete,
			generation: palette ? generation : null,
			ignored_on_install: ignored,
			backgrounds: {
				count: backgrounds.usable.length,
				has_video: backgrounds.hasVideo,
				total_bytes: backgrounds.totalBytes
			},
			preview_path: previewPath,
			preview_blob: previewBlob,
			installed_files: installed,
			has_readme: hasReadme,
			has_license_file: hasLicenseFile,
			file_count: tree.fileCount,
			total_bytes: tree.totalBytes
		}
	};
}

/** What the build remembers about a listed theme's preview, so it is compared only once. */
export interface PreviewVerdict {
	/** git blob id of the preview file this is about */
	blob: string;
	/** the `PREVIEW_IS_WALLPAPER` message when it was found to be the wallpaper, else null */
	wallpaper: string | null;
}

/**
 * The build's side of `judgedPreview`. Given the report of a run that was told what had been
 * judged before (`previous?.blob ?? true`), returns what to remember next time and restores the
 * finding the skipped comparison would have made:
 *
 * - the same file as before: the earlier verdict stands;
 * - a different file: the comparison ran on it just now, and its result is the new verdict;
 * - nothing known (a theme the build has not kept a verdict for): the preview is taken as it is
 *   and not compared. It was checked when the theme was submitted, and themes listed before the
 *   check existed are named in `overrides/wallpaper-previews.json` instead.
 */
export function settlePreviewVerdict(
	report: ValidationReport,
	previous: PreviewVerdict | undefined
): PreviewVerdict | null {
	const blob = report.facts.preview_blob;
	if (!blob) return null;
	const found = report.warnings.find((w) => w.code === 'PREVIEW_IS_WALLPAPER');
	if (!previous) return { blob, wallpaper: null };
	if (previous.blob !== blob) return { blob, wallpaper: found?.message ?? null };
	if (previous.wallpaper && !found)
		report.warnings.push({
			code: 'PREVIEW_IS_WALLPAPER',
			message: previous.wallpaper,
			...(report.facts.preview_path ? { path: report.facts.preview_path } : {})
		});
	return previous;
}

/** Whether listed themes are held to the preview rule yet (`PREVIEW_REQUIRED_FROM`). */
export function previewRequired(now: Date = new Date()): boolean {
	return now.toISOString().slice(0, 10) >= PREVIEW_REQUIRED_FROM;
}

/** What a theme left out of the catalog for its preview is told. */
export const PREVIEW_REQUIRED_MESSAGE =
	"The preview is mostly one of the theme's wallpapers, and every theme on the marketplace needs one that shows it in use. Open a few apps (a terminal, an editor, the Omarchy menu), take a screenshot of the whole screen and save it as preview.png.";

/**
 * Whether a listed theme's preview counts as just the wallpaper, with the maintainers' say on
 * top of the validator's: a preview accepted in the registry entry is fine, one a curator listed
 * in `overrides/wallpaper-previews.json` is not. Both name one preview file by its git blob id
 * and stop applying when the repository has a different one; accepting wins over flagging.
 */
export function previewIsWallpaper(
	report: ValidationReport,
	say: { accepted?: string | undefined; flagged?: string | undefined }
): boolean {
	const blob = report.facts.preview_blob;
	if (blob && say.accepted === blob) return false;
	if ([...report.errors, ...report.warnings].some((f) => f.code === 'PREVIEW_IS_WALLPAPER'))
		return true;
	return Boolean(blob) && say.flagged === blob;
}

/** Render a report as Markdown for PR comments and CLI output. */
export function reportToMarkdown(report: ValidationReport, title = 'Validation'): string {
	const lines: string[] = [];
	lines.push(`### ${title}: ${report.ok ? '✅ passed' : '❌ needs changes'}`);
	lines.push('');
	if (report.errors.length) {
		lines.push('**Errors (must fix):**');
		for (const f of report.errors)
			lines.push(`- \`${f.code}\`${f.path ? ` \`${f.path}\`` : ''} — ${f.message}`);
		lines.push('');
	}
	if (report.warnings.length) {
		lines.push('**Warnings:**');
		for (const f of report.warnings)
			lines.push(`- \`${f.code}\`${f.path ? ` \`${f.path}\`` : ''} — ${f.message}`);
		lines.push('');
	}
	const f = report.facts;
	lines.push('**Detected:**');
	lines.push(
		`- slug \`${f.slug ?? '?'}\` · ${f.mode ?? '?'} · hue ${f.hue ?? '?'} · ${f.generation ?? '?'} palette (${f.palette_source ?? 'none'})`
	);
	lines.push(
		`- ${f.backgrounds.count} background(s), ${(f.backgrounds.total_bytes / 1024 / 1024).toFixed(1)} MB · preview \`${f.preview_path ?? 'none'}\` · ${f.file_count} files`
	);
	lines.push(
		`- a marketplace install puts ${f.installed_files.length} of them on your machine: ${f.installed_files.map((p) => `\`${p}\``).join(', ') || 'nothing'}`
	);
	return lines.join('\n');
}
