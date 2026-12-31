import { z } from 'zod';
import {
	CATALOG_SCHEMA_VERSION,
	GENERATIONS,
	HUES,
	MODES,
	PALETTE_KEYS,
	PIECES,
	SLUG_RE,
	TAG_RE,
	MAX_TAGS
} from './constants.ts';

export * from './constants.ts';

const hex = z
	.string()
	.regex(/^#[0-9a-f]{6}$/, 'expected #rrggbb (lowercase)')
	.describe('Lowercase #rrggbb');

const isoDate = z.iso.date();
const isoDateTime = z.iso.datetime();

export const Slug = z.string().regex(SLUG_RE, 'slug must match ^[a-z0-9_][a-z0-9._+-]*$');
export const RepoUrl = z
	.url()
	.regex(/^https:\/\/github\.com\/[^/]+\/[^/]+$/, 'expected https://github.com/<owner>/<repo>')
	.describe('Canonical GitHub repo URL, no trailing slash, no .git');
export const GithubLogin = z.string().regex(/^[A-Za-z0-9-]{1,39}$/);

export const Mode = z.enum(MODES);
export const Hue = z.enum(HUES);
export const Generation = z.enum(GENERATIONS);
export const PieceName = z.enum(PIECES);

/**
 * `themes/<slug>.json` — what a human (or the submission bot) writes. Tiny on purpose:
 * anything derivable from the repo lives in the catalog, not here.
 */
export const RegistryEntry = z.strictObject({
	slug: Slug,
	repo: RepoUrl,
	/** GitHub's numeric id for `repo`, recorded at submission. A repo deleted and re-created under
	 * the same name gets a new id, so the build refuses to follow it. */
	repo_id: z.int().positive().optional(),
	name: z.string().trim().min(1).max(60),
	submitted_by: z.union([GithubLogin, z.literal('import')]),
	added_at: isoDate,
	tags: z.array(z.string().regex(TAG_RE)).max(MAX_TAGS).optional(),
	/**
	 * Git blob id of a preview a maintainer looked at and accepted although the validator takes it
	 * for the wallpaper (`/accept-preview` on the submission, or `just accept-preview`). It holds
	 * for that file only: a preview pushed later is judged afresh.
	 */
	accepted_preview: z
		.string()
		.regex(/^[0-9a-f]{40}$/)
		.optional()
});
export type RegistryEntry = z.infer<typeof RegistryEntry>;

/** A day of the year, `MM-DD`. */
const MonthDay = z.string().regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'expected MM-DD');

/** The collection whose themes are marked `featured` in the catalog. */
export const FEATURED_COLLECTION = 'featured';

/**
 * A curator's picks, in the order they are shown. With `from` and `until` it is seasonal: the
 * site puts it on the home page between those days (both included) every year, and a window may
 * run over New Year (`12-01` to `01-05`). Without them it is permanent, and `home` says whether it
 * takes turns on the home page too. Every collection has its own page on the site all year.
 * `curator` is the GitHub account of whoever put it together, for one suggested by someone else.
 */
export const Collection = z
	.strictObject({
		slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'lowercase words joined by hyphens'),
		title: z.string().trim().min(1).max(40),
		description: z.string().trim().min(1).max(160).optional(),
		curator: GithubLogin.optional(),
		from: MonthDay.optional(),
		until: MonthDay.optional(),
		home: z.boolean().optional(),
		themes: z.array(Slug)
	})
	.refine((c) => (c.from === undefined) === (c.until === undefined), {
		message: '`from` and `until` go together',
		path: ['until']
	})
	.refine((c) => c.from === undefined || c.home === undefined, {
		message: '`home` is for a collection without dates; a dated one is on the home page in season',
		path: ['home']
	});
export type Collection = z.infer<typeof Collection>;

/** `overrides/*.json` — curator-only fields that a re-submission can never overwrite. */
export const Overrides = z.strictObject({
	hidden: z.record(Slug, z.string().min(1)).default({}),
	/**
	 * Themes whose preview a curator judged to be just the wallpaper (a collage, a poster, an
	 * edited wallpaper) though the validator does not catch it: slug → git blob id of that
	 * preview file. The build flags the theme `PREVIEW_IS_WALLPAPER` for as long as its preview
	 * is still that file, so the entry stops applying by itself when the artist replaces it.
	 */
	wallpaper_previews: z.record(Slug, z.string().regex(/^[0-9a-f]{40}$/)).default({}),
	collections: z
		.array(Collection)
		.default([])
		.refine((all) => new Set(all.map((c) => c.slug)).size === all.length, {
			message: 'two collections share a slug'
		})
});
export type Overrides = z.infer<typeof Overrides>;

export const Palette = z.object(
	Object.fromEntries(PALETTE_KEYS.map((k) => [k, hex.optional()])) as Record<
		(typeof PALETTE_KEYS)[number],
		z.ZodOptional<typeof hex>
	>
);
export type Palette = z.infer<typeof Palette>;

/** Output of the validator for one repo. */
export const Finding = z.strictObject({
	code: z.string().regex(/^[A-Z][A-Z0-9_]+$/),
	message: z.string(),
	path: z.string().optional()
});
export type Finding = z.infer<typeof Finding>;

export const PreviewImage = z.strictObject({
	src: z.url(),
	thumb: z.url(),
	width: z.int().positive(),
	height: z.int().positive(),
	placeholder: hex.describe('dominant colour for a placeholder tile')
});

export const CatalogTheme = z.strictObject({
	slug: Slug,
	name: z.string(),
	repo: RepoUrl,
	author: z.strictObject({ login: GithubLogin, url: z.url() }),
	description: z.string().nullable(),
	license: z.string().nullable().describe('SPDX id from GitHub, or null'),
	mode: Mode.describe('the mode it starts in'),
	/** Every mode it has, the one it starts in first. Absent on entries from before the field. */
	modes: z.array(Mode).min(1).optional(),
	hue: Hue,
	colors: Palette,
	generation: Generation,
	/** A `theme.toml` with at least `SUPERTHEME_MIN_PIECES` of `pieces`. */
	supertheme: z.boolean().optional(),
	/** What it brings beyond colors and wallpapers; a theme that is no supertheme can have some. */
	pieces: z.array(PieceName).optional(),
	/** The oldest Omarchy it works on, when that is newer than the catalog's own `omarchy_min`. */
	omarchy_min: z.string().optional(),
	ignored_on_install: z.array(z.string()),
	installed_files: z.array(z.string()).describe('what `omarchy theme install <name>` checks out'),
	backgrounds: z.strictObject({
		count: z.int().nonnegative(),
		has_video: z.boolean(),
		total_bytes: z.int().nonnegative()
	}),
	preview: PreviewImage,
	commit: z.string().regex(/^[0-9a-f]{40}$/),
	pushed_at: isoDateTime,
	stars: z.int().nonnegative(),
	added_at: isoDate,
	tags: z.array(z.string()),
	featured: z.boolean(),
	warnings: z.array(z.string()),
	/** Detailed non-repository warnings, for UI hints alongside `warnings`. */
	findings: z.array(Finding).optional(),
	/** Whether the upstream GitHub repository is archived. */
	archived: z.boolean().optional(),
	install: z
		.string()
		.describe('the command to paste: `omarchy theme install <slug>`, pinned to `commit`')
});
export type CatalogTheme = z.infer<typeof CatalogTheme>;

export const Catalog = z.strictObject({
	schema_version: z.literal(CATALOG_SCHEMA_VERSION),
	generated_at: isoDateTime,
	omarchy_min: z.string(),
	themes: z.array(CatalogTheme),
	/** Seasonal collections; `themes` names only themes that are in this catalog. */
	collections: z.array(Collection).default([])
});
export type Catalog = z.infer<typeof Catalog>;

/** `catalog.min.json` — first paint for the CLI; a projection of CatalogTheme. */
export const CatalogMinTheme = CatalogTheme.pick({
	slug: true,
	name: true,
	repo: true,
	mode: true,
	hue: true,
	commit: true,
	featured: true,
	install: true
}).extend({
	author: GithubLogin,
	thumb: z.url(),
	accent: hex,
	background: hex,
	foreground: hex.optional(),
	stars: z.int().nonnegative().optional(),
	added_at: isoDate.optional(),
	tags: z.array(z.string()).optional(),
	has_video: z.boolean().optional(),
	supertheme: z.boolean().optional(),
	omarchy_min: z.string().optional()
});
export type CatalogMinTheme = z.infer<typeof CatalogMinTheme>;

export const CatalogMin = z.strictObject({
	schema_version: z.literal(CATALOG_SCHEMA_VERSION),
	generated_at: isoDateTime,
	omarchy_min: z.string().optional(),
	themes: z.array(CatalogMinTheme),
	collections: z.array(Collection).default([])
});
export type CatalogMin = z.infer<typeof CatalogMin>;

const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/, 'expected lowercase sha256 hex');

export const CatalogManifest = z.strictObject({
	schema_version: z.literal(CATALOG_SCHEMA_VERSION),
	generated_at: isoDateTime,
	omarchy_min: z.string(),
	theme_count: z.int().nonnegative(),
	files: z.strictObject({
		catalog: z.strictObject({ path: z.string(), sha256: sha256Hex }),
		catalog_min: z.strictObject({ path: z.string(), sha256: sha256Hex })
	})
});
export type CatalogManifest = z.infer<typeof CatalogManifest>;

export const ValidationReport = z.strictObject({
	ok: z.boolean(),
	errors: z.array(Finding),
	warnings: z.array(Finding),
	facts: z.strictObject({
		slug: Slug.nullable(),
		mode: Mode.nullable(),
		/** every mode the theme has, the one it starts in first */
		modes: z.array(Mode),
		hue: Hue.nullable(),
		colors: Palette.nullable(),
		palette_source: z.enum(['theme.toml', 'colors.toml', 'alacritty.toml']).nullable(),
		palette_complete: z.boolean(),
		generation: Generation.nullable(),
		pieces: z.array(PieceName),
		ignored_on_install: z.array(z.string()),
		backgrounds: z.strictObject({
			count: z.int().nonnegative(),
			has_video: z.boolean(),
			total_bytes: z.int().nonnegative()
		}),
		preview_path: z.string().nullable(),
		/** git blob id of that file, as GitHub's tree API reports it */
		preview_blob: z.string().nullable(),
		/** what `omarchy theme install <name>` checks out; see `installedFiles` */
		installed_files: z.array(z.string()),
		has_readme: z.boolean(),
		has_license_file: z.boolean(),
		file_count: z.int().nonnegative(),
		total_bytes: z.int().nonnegative()
	})
});
export type ValidationReport = z.infer<typeof ValidationReport>;
