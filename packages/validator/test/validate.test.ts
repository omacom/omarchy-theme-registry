import {
	mkdtemp,
	mkdir,
	readFile,
	rm,
	symlink,
	truncate,
	writeFile,
	chmod
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PREVIEW_REQUIRED_FROM } from '@omarchy-themes/schema';
import {
	REPO_META_CODES,
	gitBlobId,
	previewIsWallpaper,
	previewRequired,
	rejectionNote,
	repoFindings,
	settlePreviewVerdict,
	validateTheme
} from '../src/validate.ts';
import type { RepoMeta } from '../src/github.ts';
import type { ImageSample } from '../src/preview-match.ts';
import { canvas, desktop, draw, wallpaper } from './pictures.ts';

const TOKYO = `
mode = "dark"
accent = "#7aa2f7"
selection = "#292e42"
muted = "#414868"
background = "#1a1b26"
dark_background = "#13141c"
darker_background = "#0e0e14"
lighter_background = "#24283b"
foreground = "#a9b1d6"
dark_foreground = "#565f89"
light_foreground = "#b4bee6"
bright_foreground = "#c0caf5"
red = "#f7768e"
yellow = "#e0af68"
orange = "#eb927b"
green = "#9ece6a"
cyan = "#449dab"
blue = "#7aa2f7"
magenta = "#ad8ee6"
brown = "#75493d"
bright_red = "#ff7a93"
bright_yellow = "#ff9e64"
bright_green = "#b9f27c"
bright_cyan = "#0db9d7"
bright_blue = "#7da6ff"
bright_magenta = "#bb9af7"
`;

const meta = (over: Partial<RepoMeta> = {}): RepoMeta => ({
	id: 42,
	owner: 'x',
	name: 'omarchy-fixture-theme',
	htmlUrl: 'https://github.com/x/omarchy-fixture-theme',
	description: 'fixture',
	isPrivate: false,
	isArchived: false,
	isFork: false,
	defaultBranch: 'main',
	stars: 1,
	pushedAt: '2026-09-01T00:00:00Z',
	createdAt: '2026-08-01T00:00:00Z',
	license: 'MIT',
	topics: ['omarchy-theme'],
	sizeKb: 100,
	missing: false,
	movedTo: null,
	...over
});

const probe = async () => ({ width: 1920, height: 1080 });

let base: string;
beforeAll(async () => {
	base = await mkdtemp(join(tmpdir(), 'validator-fixtures-'));
});
afterAll(() => rm(base, { recursive: true, force: true }));

async function fixture(
	name: string,
	files: Record<string, string | Buffer>,
	size?: Record<string, number>
) {
	const dir = join(base, name);
	for (const [p, content] of Object.entries(files)) {
		await mkdir(dirname(join(dir, p)), { recursive: true });
		const bytes = size?.[p] ? Buffer.alloc(size[p]!) : content;
		await writeFile(join(dir, p), bytes);
	}
	return dir;
}

/** The palette as a theme.toml has it: without the mode, which goes in [theme]. */
const COLORS = TOKYO.replace(/^mode = .*\n/m, '');

describe('validateTheme', () => {
	it('passes a native quattro theme with no warnings that matter', async () => {
		const dir = await fixture('native', {
			'colors.toml': TOKYO,
			'icons.theme': 'Yaru-magenta\n',
			'unlock.png': 'png',
			'preview-unlock.png': 'png',
			'btop.theme': 'theme[main_bg]="#1a1b26"',
			'colors.fish': 'set -U fish_color_command green',
			'preview.png': 'png',
			'preview.mp4': 'video for the switcher; the marketplace renders preview.png',
			'LICENSE.old': 'not an exact notice name',
			'README.md': '# fixture',
			LICENSE: 'MIT',
			'backgrounds/1-a.webp': 'img',
			'backgrounds/2-b.webp': 'img'
		});
		const r = await validateTheme({
			dir,
			repoUrl: 'https://github.com/x/omarchy-fixture-theme',
			meta: meta(),
			probeImage: probe
		});
		expect(r.errors).toEqual([]);
		expect(r.ok).toBe(true);
		expect(r.facts).toMatchObject({
			slug: 'fixture',
			mode: 'dark',
			hue: 'blue',
			generation: 'native',
			palette_source: 'colors.toml',
			palette_complete: true,
			preview_path: 'preview.png',
			backgrounds: { count: 2, has_video: false }
		});
		expect(r.warnings.map((w) => w.code)).toEqual([]);
		// a marketplace install checks out the kinds of file a theme can be made of, plus
		// LICENSE/README; btop.theme, colors.fish and icons.theme are neither
		expect(r.facts.installed_files).toEqual([
			'LICENSE',
			'README.md',
			'backgrounds/1-a.webp',
			'backgrounds/2-b.webp',
			'colors.toml',
			'preview-unlock.png',
			'preview.mp4',
			'preview.png',
			'unlock.png'
		]);
	});

	it('warns about ignored files on a hybrid theme', async () => {
		const dir = await fixture('hybrid', {
			'colors.toml': TOKYO,
			'alacritty.toml': '[colors.primary]\nbackground = "#000000"',
			'neovim.lua': 'return {}',
			'hyprland.lua': 'x',
			'waybar.css': '*{}',
			'vscode.json': '{"extension":"enkia.tokyo-night"}',
			'extras/nvim/init.lua': 'x',
			'shell.lock.toml': 'text = "#a9b1d6"\n',
			'preview.png': 'png',
			'backgrounds/a.png': 'img',
			'backgrounds/B.JPG': 'img',
			'backgrounds/loop.mp4': 'video'
		});
		const r = await validateTheme({
			dir,
			repoUrl: 'https://github.com/x/omarchy-hybrid-theme',
			probeImage: probe
		});
		expect(r.ok).toBe(true);
		expect(r.facts.generation).toBe('hybrid');
		// only top-level entries are subject to the denylist; subdirectories are copied as they are
		expect(r.facts.ignored_on_install).toEqual([
			'alacritty.toml',
			'hyprland.lua',
			'neovim.lua',
			'vscode.json'
		]);
		// alacritty.toml is only checked out for a theme with no other palette, and endings are
		// matched in lowercase
		expect(r.facts.backgrounds).toMatchObject({ count: 2, has_video: true });
		expect(r.facts.installed_files).toEqual([
			'backgrounds/a.png',
			'backgrounds/loop.mp4',
			'colors.toml',
			'preview.png',
			'shell.lock.toml'
		]);
		const codes = r.warnings.map((w) => w.code);
		expect(codes).toContain('IGNORED_ON_INSTALL');
		expect(codes).toContain('VSCODE_EXTENSION');
		expect(codes).toContain('NO_README');
		expect(r.warnings.find((w) => w.path === 'backgrounds/B.JPG')?.code).toBe('BACKGROUND_SKIPPED');
	});

	it('installs intros and loops named after a still, and flags the ones that are not', async () => {
		const dir = await fixture('companions', {
			'colors.toml': TOKYO,
			'preview.png': 'png',
			'README.md': '#',
			LICENSE: 'MIT',
			'backgrounds/road.webp': 'img',
			'backgrounds/sea.png': 'img',
			'backgrounds/spin.gif': 'img',
			'backgrounds/intros/road.mp4': 'video',
			'backgrounds/loops/road.webm': 'video',
			'backgrounds/loops/sea.mp4': 'video',
			// no still of that name; a gif is not a still an intro can belong to
			'backgrounds/intros/ghost.mp4': 'video',
			'backgrounds/intros/spin.mp4': 'video',
			// not a lowercase video directly in intros/ or loops/
			'backgrounds/intros/road.txt': 'notes',
			'backgrounds/loops/WAVE.MP4': 'video',
			'backgrounds/intros/old/road.mp4': 'video',
			'backgrounds/extras/road.mp4': 'video'
		});
		const r = await validateTheme({
			dir,
			repoUrl: 'https://github.com/x/omarchy-companions-theme',
			meta: meta({ name: 'omarchy-companions-theme' }),
			probeImage: probe
		});
		expect(r.ok).toBe(true);
		// intros and loops are not wallpapers: they neither count nor make it a video theme
		expect(r.facts.backgrounds).toMatchObject({ count: 3, has_video: false });
		expect(r.facts.installed_files).toEqual([
			'LICENSE',
			'README.md',
			'backgrounds/extras/road.mp4',
			'backgrounds/intros/ghost.mp4',
			'backgrounds/intros/old/road.mp4',
			'backgrounds/intros/road.mp4',
			'backgrounds/intros/road.txt',
			'backgrounds/intros/spin.mp4',
			'backgrounds/loops/road.webm',
			'backgrounds/loops/sea.mp4',
			'backgrounds/road.webp',
			'backgrounds/sea.png',
			'backgrounds/spin.gif',
			'colors.toml',
			'preview.png'
		]);
		const at = (code: string) =>
			r.warnings
				.filter((w) => w.code === code)
				.map((w) => w.path)
				.sort();
		expect(at('BACKGROUND_COMPANION_ORPHAN')).toEqual([
			'backgrounds/intros/ghost.mp4',
			'backgrounds/intros/spin.mp4'
		]);
		expect(at('BACKGROUND_SKIPPED')).toEqual([
			'backgrounds/extras/road.mp4',
			'backgrounds/intros/old/road.mp4',
			'backgrounds/intros/road.txt',
			'backgrounds/loops/WAVE.MP4'
		]);
		expect(r.warnings.map((w) => w.code)).not.toContain('BACKGROUND_VIDEO');
	});

	it('holds intros and loops to the per-file size limit', async () => {
		const dir = await fixture(
			'companion-limit',
			{
				'colors.toml': TOKYO,
				'preview.png': 'png',
				'backgrounds/road.webp': 'img',
				'backgrounds/loops/road.mp4': 'x'
			},
			{ 'backgrounds/loops/road.mp4': 51 * 1024 * 1024 }
		);
		const r = await validateTheme({
			dir,
			repoUrl: 'https://github.com/x/omarchy-companion-limit-theme',
			probeImage: probe
		});
		expect(r.errors).toContainEqual(
			expect.objectContaining({ code: 'IMAGE_TOO_LARGE', path: 'backgrounds/loops/road.mp4' })
		);
	});

	it('knows the boot splash colours', async () => {
		const dir = await fixture('splash', {
			'colors.toml': `${TOKYO}splash_background = "#000000"\nsplash_accent = "#7aa2f7"\nsplash_error = "not a colour"\n`,
			'preview.png': 'png',
			'backgrounds/a.webp': 'img'
		});
		const r = await validateTheme({
			dir,
			repoUrl: 'https://github.com/x/omarchy-splash-theme',
			probeImage: probe
		});
		expect(r.ok).toBe(true);
		const codes = r.warnings.map((w) => w.code);
		expect(codes).not.toContain('PALETTE_UNKNOWN_KEYS');
		expect(r.warnings).toContainEqual(
			expect.objectContaining({
				code: 'PALETTE_BAD_VALUE',
				message: expect.stringContaining('splash_error')
			})
		);
		// splash colours are not part of the catalog palette
		expect(r.facts.colors).not.toHaveProperty('splash_background');
	});

	it('derives a legacy palette from alacritty.toml', async () => {
		const dir = await fixture('legacy', {
			'alacritty.toml': `[colors.primary]
background = "#282828"
foreground = "#ebdbb2"
[colors.normal]
red = "#cc241d"
green = "#98971a"
yellow = "#d79921"
blue = "#458588"
magenta = "#b16286"
cyan = "#689d6a"`,
			'waybar.css': '*{}',
			'preview.jpg': 'jpg',
			'backgrounds/a.jpg': 'img'
		});
		const r = await validateTheme({
			dir,
			repoUrl: 'https://github.com/x/omarchy-legacy-theme',
			probeImage: probe
		});
		expect(r.ok).toBe(true);
		expect(r.facts.generation).toBe('legacy');
		expect(r.facts.palette_source).toBe('alacritty.toml');
		expect(r.facts.mode).toBe('dark');
		expect(r.facts.preview_path).toBe('preview.jpg');
		// no colors.toml, so alacritty.toml is checked out for Omarchy to derive the palette from
		expect(r.facts.installed_files).toEqual(['alacritty.toml', 'backgrounds/a.jpg', 'preview.jpg']);
		expect(r.warnings.map((w) => w.code)).toContain('PALETTE_LEGACY');
		expect(r.warnings.map((w) => w.code)).toContain('MODE_UNDECLARED');
	});

	it('takes a theme.toml alone for the palette, with wallpapers for each mode', async () => {
		const dir = await fixture('theme-toml', {
			'theme.toml': `[theme]\nmode = "light"\n[light.colors]\n${COLORS.replace('#1a1b26', '#ffffff')}[dark.colors]\n${COLORS}`,
			// for an older Omarchy
			'colors.toml': 'not toml',
			'light.mode': '',
			'alacritty.toml': '',
			'preview.png': 'png',
			'backgrounds/light/day.png': 'img',
			'backgrounds/dark/night.png': 'img',
			'backgrounds/dark/intros/night.mp4': 'video',
			'backgrounds/more/other.png': 'img',
			'fonts/icons.ttf': 'font',
			'install.sh': '#!/bin/bash'
		});
		const r = await validateTheme({
			dir,
			repoUrl: 'https://github.com/x/omarchy-theme-toml-theme',
			probeImage: probe
		});
		expect(r.errors).toEqual([]);
		expect(r.facts).toMatchObject({
			palette_source: 'theme.toml',
			mode: 'light',
			modes: ['light', 'dark'],
			pieces: ['fonts'],
			colors: { background: '#ffffff' },
			backgrounds: { count: 2 }
		});
		expect(r.facts.installed_files).toEqual([
			'backgrounds/dark/intros/night.mp4',
			'backgrounds/dark/night.png',
			'backgrounds/light/day.png',
			'backgrounds/more/other.png',
			'colors.toml',
			'fonts/icons.ttf',
			'light.mode',
			'preview.png',
			'theme.toml'
		]);
		const codes = r.warnings.map((w) => w.code);
		expect(codes).not.toContain('MODE_UNDECLARED');
		expect(codes).not.toContain('BACKGROUND_COMPANION_ORPHAN');
		expect(r.warnings.filter((w) => w.code === 'BACKGROUND_SKIPPED').map((w) => w.path)).toEqual([
			'backgrounds/more/other.png'
		]);
	});

	it('rejects a theme.toml with a mode Omarchy could not switch to', async () => {
		const dir = await fixture('half-theme-toml', {
			'theme.toml': `[colors]\naccent = "#7aa2f7"\n[dark.colors]\n${COLORS}[light.colors]\nbackground = "#ffffff"\n`,
			'preview.png': 'png',
			'backgrounds/a.png': 'img'
		});
		const r = await validateTheme({
			dir,
			repoUrl: 'https://github.com/x/omarchy-half-theme',
			probeImage: probe
		});
		expect(r.facts.mode).toBe('dark');
		expect(r.errors).toEqual([
			expect.objectContaining({
				code: 'PALETTE_INCOMPLETE',
				path: 'theme.toml',
				message: expect.stringContaining('light palette')
			})
		]);
	});

	it('wants a wallpaper for each mode of a theme.toml', async () => {
		const files = { 'preview.png': 'png', 'backgrounds/light/day.png': 'img' };
		const codes = async (name: string, toml: string) => {
			const dir = await fixture(name, { ...files, 'theme.toml': toml });
			const repoUrl = `https://github.com/x/omarchy-${name}-theme`;
			return (await validateTheme({ dir, repoUrl, probeImage: probe })).errors.map((e) => e.code);
		};
		const light = `[light.colors]\n${COLORS.replace('#1a1b26', '#ffffff')}`;
		expect(await codes('light-only', light)).toEqual([]);
		expect(await codes('dark-only', `[colors]\n${COLORS}`)).toEqual(['BACKGROUNDS_NONE']);
		expect(await codes('both-modes', `${light}[dark.colors]\n${COLORS}`)).toEqual([
			'BACKGROUNDS_NONE'
		]);
	});

	it('rejects a nested layout', async () => {
		const dir = await fixture('nested', {
			'README.md': '#',
			'matte-black/colors.toml': TOKYO,
			'matte-black/preview.png': 'png'
		});
		const r = await validateTheme({
			dir,
			repoUrl: 'https://github.com/x/matte-black-theme',
			probeImage: probe
		});
		expect(r.ok).toBe(false);
		const codes = r.errors.map((e) => e.code);
		expect(codes).toContain('THEME_NESTED');
		expect(codes).toContain('SLUG_BUILTIN');
	});

	it('rejects symlinks, missing palette, private/archived repos, taken slugs', async () => {
		const dir = await fixture('bad', { 'README.md': '#', 'backgrounds/a.png': 'img' });
		await symlink('README.md', join(dir, 'link.md'));
		const r = await validateTheme({
			dir,
			repoUrl: 'https://github.com/x/omarchy-Bad Name-theme',
			meta: meta({ isPrivate: true, isArchived: true }),
			takenSlugs: ['bad name'],
			probeImage: probe
		});
		const codes = r.errors.map((e) => e.code);
		expect(codes).toContain('SYMLINK');
		expect(codes).toContain('PALETTE_MISSING');
		expect(codes).toContain('PREVIEW_MISSING');
		expect(codes).toContain('REPO_PRIVATE');
		expect(r.warnings.map((w) => w.code)).toContain('REPO_ARCHIVED');
		expect(codes).toContain('SLUG_INVALID');
		expect(r.facts.slug).toBeNull();
	});

	it('rejects a theme with no wallpapers directly in backgrounds/', async () => {
		const dir = await fixture('no-wallpapers', {
			'colors.toml': TOKYO,
			'preview.png': 'png',
			'extras/wallpaper.png': 'img',
			'backgrounds/nested/a.png': 'img'
		});
		const r = await validateTheme({
			dir,
			repoUrl: 'https://github.com/x/omarchy-no-wallpapers-theme',
			meta: meta(),
			probeImage: probe
		});
		expect(r.ok).toBe(false);
		expect(r.errors.map((e) => e.code)).toContain('BACKGROUNDS_NONE');
		expect(r.warnings.map((w) => w.code)).not.toContain('BACKGROUNDS_NONE');
	});

	it('checks the install name it is given, not the one the repo derives to', async () => {
		const dir = await fixture('assigned', { 'colors.toml': TOKYO, 'preview.png': 'x' });
		const r = await validateTheme({
			dir,
			repoUrl: 'https://github.com/x/omarchy-assigned-theme',
			slug: 'assigned-x',
			takenSlugs: ['assigned'],
			probeImage: probe
		});
		expect(r.errors.map((e) => e.code)).not.toContain('SLUG_TAKEN');
		expect(r.facts.slug).toBe('assigned-x');
	});

	it('flags slug collisions and image limits', async () => {
		const dir = await fixture(
			'limits',
			{ 'colors.toml': TOKYO, 'preview.png': 'x', 'backgrounds/huge.png': 'x' },
			{ 'backgrounds/huge.png': 51 * 1024 * 1024 }
		);
		const r = await validateTheme({
			dir,
			repoUrl: 'https://github.com/x/omarchy-limits-theme',
			takenSlugs: ['limits'],
			probeImage: async () => ({ width: 640, height: 360 })
		});
		const codes = r.errors.map((e) => e.code);
		expect(codes).toContain('SLUG_TAKEN');
		expect(codes).toContain('IMAGE_TOO_LARGE');
		expect(codes).toContain('PREVIEW_TOO_SMALL');
	});

	it('surfaces scripts and mode conflicts as warnings', async () => {
		const dir = await fixture('payload', {
			'colors.toml': TOKYO.replace('mode = "dark"', 'mode = "dark"'),
			'light.mode': '',
			'install.sh': '#!/bin/sh\necho hi',
			'preview.png': 'png',
			'backgrounds/My Wallpaper.png': 'img',
			'backgrounds/sub/x.png': 'img'
		});
		await chmod(join(dir, 'install.sh'), 0o755);
		const r = await validateTheme({
			dir,
			repoUrl: 'https://github.com/x/omarchy-payload-theme',
			probeImage: probe
		});
		expect(r.ok).toBe(true);
		const codes = r.warnings.map((w) => w.code);
		expect(codes).toContain('NON_THEME_PAYLOAD');
		expect(codes).toContain('MODE_CONFLICT');
		expect(codes).toContain('BACKGROUND_FILENAME');
		expect(codes).toContain('BACKGROUND_SKIPPED');
		expect(r.facts.backgrounds.count).toBe(1);
		expect(r.facts.installed_files).not.toContain('install.sh');
		expect(r.facts.installed_files).toContain('light.mode');
	});
});

describe('checkout size', () => {
	it('blocks a theme whose files are too large, under a code a cached report keeps', async () => {
		const dir = await fixture('heavy', { 'colors.toml': TOKYO, 'big.bin': '' });
		await truncate(join(dir, 'big.bin'), 401 * 1024 * 1024);
		const r = await validateTheme({
			dir,
			repoUrl: 'https://github.com/x/omarchy-heavy-theme',
			probeImage: probe
		});
		expect(r.errors.map((e) => e.code)).toContain('CHECKOUT_TOO_LARGE');
		expect(REPO_META_CODES.has('CHECKOUT_TOO_LARGE')).toBe(false);
	});
});

describe('repoFindings', () => {
	it('is clean for a healthy repo', () => {
		expect(repoFindings(meta())).toEqual({ errors: [], warnings: [] });
	});

	it('blocks private and oversized repos from metadata alone', () => {
		const { errors } = repoFindings(meta({ isPrivate: true, sizeKb: 1100 * 1024 }));
		expect(errors.map((e) => e.code).sort()).toEqual(['REPO_PRIVATE', 'REPO_TOO_LARGE']);
	});

	it('holds a listed theme to the repository id its entry pins', () => {
		expect(repoFindings(meta(), 42).errors).toEqual([]);
		expect(repoFindings(meta({ id: 7 }), 42).errors.map((e) => e.code)).toEqual(['REPO_REPLACED']);
		expect(repoFindings(meta(), null).errors.map((e) => e.code)).toEqual(['REPO_UNPINNED']);
	});

	it('does not check identity for a submission or a missing repo', () => {
		expect(repoFindings(meta({ id: 7 })).errors).toEqual([]);
		expect(repoFindings(meta({ missing: true, id: 0 }), 42).errors.map((e) => e.code)).toEqual([
			'REPO_MISSING'
		]);
	});

	it('only produces codes listed in REPO_META_CODES', () => {
		const everything = meta({
			isPrivate: true,
			isArchived: true,
			movedTo: 'https://github.com/y/z',
			sizeKb: 1100 * 1024,
			topics: [],
			license: null
		});
		const codes = [
			repoFindings({ ...everything, missing: true }),
			repoFindings(everything, null),
			repoFindings({ ...everything, id: 7 }, 42)
		].flatMap((r) => [...r.errors, ...r.warnings].map((f) => f.code));
		expect(new Set(codes)).toEqual(REPO_META_CODES);
	});

	describe('a preview that is only the wallpaper', () => {
		// A fixture image file holds the name of a synthetic picture; the fake sampler draws it.
		const pictures: Record<string, () => ImageSample> = {
			night: () => wallpaper(1),
			day: () => wallpaper(2),
			'day, framed': () => draw(canvas(), wallpaper(2), 40, 36, 0.86),
			'night, with apps open': () =>
				desktop(1, [
					[0.02, 0.05, 0.49, 0.97],
					[0.51, 0.05, 0.98, 0.97]
				])
		};
		const sampleImage = async (absPath: string) =>
			pictures[await readFile(absPath, 'utf8')]?.() ?? null;
		const theme = (name: string, preview: string, extra: Record<string, string> = {}) =>
			fixture(name, {
				'colors.toml': TOKYO,
				'preview.png': preview,
				'backgrounds/1-night.jpg': 'night',
				'backgrounds/2-day.webp': 'day',
				...extra
			});
		const run = async (dir: string, submission = false) => {
			const r = await validateTheme({
				dir,
				repoUrl: 'https://github.com/x/omarchy-fixture-theme',
				meta: meta(),
				probeImage: probe,
				sampleImage,
				submission
			});
			return {
				errors: r.errors.filter((f) => f.code === 'PREVIEW_IS_WALLPAPER'),
				warnings: r.warnings.filter((f) => f.code === 'PREVIEW_IS_WALLPAPER')
			};
		};

		it('warns for a listed theme, naming the wallpaper', async () => {
			const r = await run(await theme('wall-listed', 'day, framed'));
			expect(r.errors).toEqual([]);
			expect(r.warnings).toHaveLength(1);
			expect(r.warnings[0]!.path).toBe('preview.png');
			expect(r.warnings[0]!.message).toContain('backgrounds/2-day.webp');
		});

		it('blocks a submission', async () => {
			const r = await run(await theme('wall-submitted', 'night'), true);
			expect(r.warnings).toEqual([]);
			expect(r.errors).toHaveLength(1);
			expect(r.errors[0]!.message).toContain('backgrounds/1-night.jpg');
		});

		it('accepts a screenshot with windows over the wallpaper', async () => {
			const r = await run(await theme('wall-screenshot', 'night, with apps open'), true);
			expect(r).toEqual({ errors: [], warnings: [] });
		});

		it('ignores videos, wallpapers that cannot be decoded, and subfolders', async () => {
			const dir = await fixture('wall-others', {
				'colors.toml': TOKYO,
				'preview.png': 'day',
				'backgrounds/1-night.jpg': 'night',
				'backgrounds/3-loop.mp4': 'day',
				'backgrounds/extra/4-more.png': 'day',
				'backgrounds/5-broken.png': 'not a picture'
			});
			expect(await run(dir, true)).toEqual({ errors: [], warnings: [] });
		});

		it('lets a maintainer accept the preview, for that file only', async () => {
			const dir = await theme('wall-accepted', 'night');
			const check = async (acceptedPreview: string | true) => {
				const r = await validateTheme({
					dir,
					repoUrl: 'https://github.com/x/omarchy-fixture-theme',
					meta: meta(),
					probeImage: probe,
					sampleImage,
					submission: true,
					acceptedPreview
				});
				return { blob: r.facts.preview_blob, codes: r.errors.map((f) => f.code) };
			};
			const now = await check(true);
			expect(now.codes).not.toContain('PREVIEW_IS_WALLPAPER');
			// `git hash-object` of a file holding "night"
			expect(now.blob).toBe(gitBlobId(Buffer.from('night')));
			expect(now.blob).toMatch(/^[0-9a-f]{40}$/);
			expect((await check(now.blob!)).codes).not.toContain('PREVIEW_IS_WALLPAPER');
			// accepted an earlier preview; this one is new
			expect((await check('0'.repeat(40))).codes).toContain('PREVIEW_IS_WALLPAPER');
		});

		it('refuses a preview a maintainer rejected, until the file changes or is accepted', async () => {
			const dir = await theme('wall-rejected', 'night, with apps open');
			const codes = async (over: object) =>
				(
					await validateTheme({
						dir,
						repoUrl: 'https://github.com/x/omarchy-fixture-theme',
						meta: meta(),
						probeImage: probe,
						sampleImage,
						submission: true,
						...over
					})
				).errors.map((f) => f.code);
			const blob = gitBlobId(Buffer.from('night, with apps open'));
			const none = { blob: '0'.repeat(40), reason: null };
			expect(await codes({})).toEqual([]);
			expect(await codes({ rejectedPreview: true })).toEqual(['PREVIEW_REJECTED']);
			expect(await codes({ rejectedPreview: [none, { blob, reason: null }] })).toEqual([
				'PREVIEW_REJECTED'
			]);
			expect(await codes({ rejectedPreview: [none] })).toEqual([]); // a new file
			expect(
				await codes({ rejectedPreview: [{ blob, reason: null }], acceptedPreview: true })
			).toEqual([]);
		});

		it('compares a preview with the wallpapers once per file, as the build asks', async () => {
			const run = (dir: string, judgedPreview: string | true) =>
				validateTheme({
					dir,
					repoUrl: 'https://github.com/x/omarchy-fixture-theme',
					meta: meta(),
					probeImage: probe,
					sampleImage,
					judgedPreview
				});
			const flagged = (r: { warnings: { code: string }[] }) =>
				r.warnings.some((w) => w.code === 'PREVIEW_IS_WALLPAPER');
			const dir = await theme('wall-once', 'night');
			const blob = gitBlobId(Buffer.from('night'));

			// nothing known about the theme: the preview is taken as it is
			const first = await run(dir, true);
			expect(flagged(first)).toBe(false);
			expect(settlePreviewVerdict(first, undefined)).toEqual({ blob, wallpaper: null });

			// the artist pushed a different file: it is compared, and the result remembered
			const changed = await run(dir, '0'.repeat(40));
			expect(flagged(changed)).toBe(true);
			const verdict = settlePreviewVerdict(changed, { blob: '0'.repeat(40), wallpaper: null })!;
			expect(verdict).toMatchObject({ blob });
			expect(verdict.wallpaper).toContain('backgrounds/1-night.jpg');

			// the same file on a later run: not compared again, but the finding is still there
			const again = await run(dir, blob);
			expect(flagged(again)).toBe(false);
			expect(settlePreviewVerdict(again, verdict)).toBe(verdict);
			expect(flagged(again)).toBe(true);
			expect(again.warnings.at(-1)).toMatchObject({
				path: 'preview.png',
				message: verdict.wallpaper
			});
		});

		it("tells the submitter why, in the maintainer's words when they gave any", async () => {
			const dir = await theme('wall-rejected-why', 'night, with apps open');
			const message = async (over: object) =>
				(
					await validateTheme({
						dir,
						repoUrl: 'https://github.com/x/omarchy-fixture-theme',
						meta: meta(),
						probeImage: probe,
						...over
					})
				).errors.find((f) => f.code === 'PREVIEW_REJECTED')!.message;
			const plain = await message({ rejectedPreview: true });
			expect(plain).toBe(
				'A maintainer looked at preview.png and it does not show the theme in use.'
			);
			const noted = await message({
				rejectedPreview: true,
				rejectionReason: '  only one small\n window is open. '
			});
			expect(noted).toContain('sent it back: "only one small window is open".');
			// the note left when the same file was rejected on an earlier run
			const blob = gitBlobId(Buffer.from('night, with apps open'));
			expect(await message({ rejectedPreview: [{ blob, reason: 'too dark to read' }] })).toContain(
				'sent it back: "too dark to read".'
			);
			expect(rejectionNote('   ')).toBeNull();
			expect(rejectionNote('x'.repeat(900))).toHaveLength(600);
		});

		it("applies the maintainers' say for a listed theme: accepted wins, flagged adds", async () => {
			const plain = await validateTheme({
				dir: await theme('wall-say-ok', 'night, with apps open'),
				repoUrl: 'https://github.com/x/omarchy-fixture-theme',
				meta: meta(),
				probeImage: probe,
				sampleImage
			});
			const caught = await validateTheme({
				dir: await theme('wall-say-caught', 'night'),
				repoUrl: 'https://github.com/x/omarchy-fixture-theme',
				meta: meta(),
				probeImage: probe,
				sampleImage
			});
			const ok = plain.facts.preview_blob!;
			const bad = caught.facts.preview_blob!;
			expect(previewIsWallpaper(plain, {})).toBe(false);
			expect(previewIsWallpaper(caught, {})).toBe(true);
			expect(previewIsWallpaper(caught, { accepted: bad })).toBe(false);
			expect(previewIsWallpaper(caught, { accepted: ok })).toBe(true); // accepted another file
			expect(previewIsWallpaper(plain, { flagged: ok })).toBe(true);
			expect(previewIsWallpaper(plain, { flagged: bad })).toBe(false); // flagged another file
			expect(previewIsWallpaper(plain, { flagged: ok, accepted: ok })).toBe(false);
		});

		it('is skipped without a sampler', async () => {
			const dir = await theme('wall-nosampler', 'night');
			const r = await validateTheme({
				dir,
				repoUrl: 'https://github.com/x/omarchy-fixture-theme',
				meta: meta(),
				probeImage: probe,
				submission: true
			});
			expect(r.errors.map((f) => f.code)).not.toContain('PREVIEW_IS_WALLPAPER');
		});
	});

	it('holds listed themes to the preview rule from PREVIEW_REQUIRED_FROM, UTC', () => {
		expect(PREVIEW_REQUIRED_FROM).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		const day = new Date(`${PREVIEW_REQUIRED_FROM}T00:00:00Z`);
		expect(previewRequired(new Date(day.getTime() - 1000))).toBe(false);
		expect(previewRequired(day)).toBe(true);
		expect(previewRequired(new Date(day.getTime() + 86_400_000 * 400))).toBe(true);
	});
});
