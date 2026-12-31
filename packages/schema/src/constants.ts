/**
 * Constants mirrored from omacom/omarchy (branch `quattro`).
 * When Omarchy changes one of these, change it here — the validator must agree with the installer.
 */

/** `bin/omarchy-theme-install`: the derived directory name must match this. */
export const SLUG_RE = /^[a-z0-9_][a-z0-9._+-]*$/;

/**
 * Built-in themes shipped in `$OMARCHY_PATH/themes`. Reserved slugs — a community theme cannot shadow one.
 * `retro-82` became `afterglow` after v4.6.3, and stays reserved for the releases that still ship it.
 * Includes hardware-limited ones (`anduril-bluechip`): hidden elsewhere, but `omarchy theme set` still finds them.
 */
export const BUILTIN_THEMES = [
	'afterglow',
	'anduril-bluechip',
	'bound',
	'catppuccin',
	'catppuccin-latte',
	'ethereal',
	'everforest',
	'flexoki-light',
	'giants',
	'gruvbox',
	'hackerman',
	'jade-horse',
	'kanagawa',
	'last-horizon',
	'lumon',
	'lupine',
	'matte-black',
	'miasma',
	'nord',
	'omac-os-9',
	'omac-os-x',
	'omadore-64',
	'omarchy-95',
	'omiga-workbench',
	'retro-82',
	'ristretto',
	'rose-pine',
	'solitude',
	'starship',
	'tokyo-night',
	'vantablack',
	'white'
] as const;

/**
 * `bin/omarchy-theme-set` → `stage_installed_theme`: files dropped from a theme installed from a git repo.
 * Any top-level `*.lua` file and any symlink are also dropped (handled by pattern, not by name).
 * The check runs on top-level entries only; `stage_installed_dir` copies subdirectories as they are.
 */
export const INSTALL_DENIED_FILES = [
	'alacritty.toml',
	'foot.ini',
	'ghostty.conf',
	'kitty.conf',
	'vscode.json'
] as const;

/**
 * What a marketplace install (`omarchy theme install <name>`) checks out of a theme repo, in any
 * folder and case-sensitive: the patterns in `bin/omarchy-theme-fetch`, as endings (`*.toml`) and
 * whole names (`light.mode`). It leaves `alacritty.toml` out when the theme has a `theme.toml` or
 * `colors.toml` (see `installedFiles`). Keep in sync with Omarchy.
 */
export const INSTALLED_FILE_ENDINGS = [
	'.toml',
	...['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.svg', '.svg.tpl'],
	...['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi'],
	...['.mp3', '.ogg', '.wav'],
	...['.ttf', '.ttc', '.otf'],
	'.frag',
	'.txt'
] as const;
export const INSTALLED_FILE_NAMES = [
	'light.mode',
	'README',
	'README.md',
	'LICENSE',
	'LICENSE.md'
] as const;

/**
 * Background formats accepted directly under `backgrounds/`, or with a `theme.toml` also under
 * `backgrounds/light/` and `backgrounds/dark/`. Lowercase only: the
 * sparse-checkout patterns are case-sensitive, so `B.JPG` never reaches a marketplace install.
 */
export const BACKGROUND_IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp'] as const;
export const BACKGROUND_VIDEO_EXTENSIONS = ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi'] as const;

/**
 * `bin/omarchy-theme-bg-boot-intro` → `resolve_intro`, and OWE's loops: a still in `backgrounds/`
 * can have an intro video in `backgrounds/intros/` and a loop in `backgrounds/loops/`, each named
 * after the still (`road.webp` → `intros/road.mp4`, `loops/road.mp4`) with one of
 * `BACKGROUND_VIDEO_EXTENSIONS`. Neither is listed in the background picker.
 */
export const BACKGROUND_COMPANION_DIRS = ['intros', 'loops'] as const;

/** The still formats an intro or loop can belong to (`resolve_intro`: no gif). */
export const BACKGROUND_COMPANION_STILL_EXTENSIONS = ['jpg', 'jpeg', 'png', 'bmp', 'webp'] as const;

/**
 * The switcher previews the marketplace can render, in priority order. A listed theme must ship
 * one of these at the repo root — the marketplace shows exactly what the user will see on their system.
 */
export const PREVIEW_CANDIDATES = [
	'preview.png',
	'preview.jpg',
	'preview.jpeg',
	'preview.webp'
] as const;

/** License and README names a marketplace install checks out alongside the theme. */
export const INSTALLED_NOTICE_FILES = [
	'LICENSE',
	'LICENSE.md',
	'LICENSE.txt',
	'README',
	'README.md',
	'README.txt'
] as const;

/** Palette keys the validator requires in `theme.toml` or `colors.toml` for a theme to be listed. */
export const PALETTE_REQUIRED_KEYS = [
	'accent',
	'background',
	'foreground',
	'red',
	'yellow',
	'green',
	'cyan',
	'blue',
	'magenta'
] as const;

/** Full palette key set as shipped by built-in themes (used for the "complete palette" fact). */
export const PALETTE_KEYS = [
	'accent',
	'selection',
	'muted',
	'background',
	'dark_background',
	'darker_background',
	'lighter_background',
	'foreground',
	'dark_foreground',
	'light_foreground',
	'bright_foreground',
	'red',
	'yellow',
	'orange',
	'green',
	'cyan',
	'blue',
	'magenta',
	'brown',
	'bright_red',
	'bright_yellow',
	'bright_green',
	'bright_cyan',
	'bright_blue',
	'bright_magenta'
] as const;

/**
 * Optional `colors.toml` keys for the boot splash (with its drive-unlock prompt), the login screen
 * and the shutdown icon, which otherwise take `background`, `foreground`, `accent` and `red`.
 * Recognised so they are not reported as unknown; not part of the catalog palette.
 */
export const SPLASH_PALETTE_KEYS = [
	'splash_background',
	'splash_foreground',
	'splash_accent',
	'splash_error'
] as const;

/**
 * Optional `colors.toml` keys for selected text, which `bin/omarchy-theme-color` otherwise takes
 * from `selection` and `bright_foreground`. Recognized, but not part of the catalog palette.
 */
export const SELECTION_PALETTE_KEYS = ['selection_background', 'selection_foreground'] as const;

/**
 * Optional `colors.toml` keys for Omarchy's own app icons, which `bin/omarchy-theme-icon-palette`
 * otherwise works out from the palette. Recognized, but not part of the catalog palette.
 */
export const ICON_PALETTE_KEYS = [
	'icon_main',
	'icon_main_end',
	'icon_mark',
	'icon_paper',
	'icon_body',
	'icon_edge',
	'icon_ink',
	'icon_shadow',
	'icon_contrast',
	'icon_red',
	'icon_orange'
] as const;

/**
 * Legacy `colors.toml` key names still accepted by `omarchy-theme-color`, mapped to current names.
 * `color0..15` follow the ANSI order.
 */
export const PALETTE_LEGACY_ALIASES: Record<string, (typeof PALETTE_KEYS)[number]> = {
	bg: 'background',
	fg: 'foreground',
	dark_bg: 'dark_background',
	darker_bg: 'darker_background',
	lighter_bg: 'lighter_background',
	dark_fg: 'dark_foreground',
	light_fg: 'light_foreground',
	bright_fg: 'bright_foreground',
	purple: 'magenta',
	bright_purple: 'bright_magenta',
	color0: 'background',
	color1: 'red',
	color2: 'green',
	color3: 'yellow',
	color4: 'blue',
	color5: 'magenta',
	color6: 'cyan',
	color7: 'foreground',
	color8: 'dark_foreground',
	color9: 'bright_red',
	color10: 'bright_green',
	color11: 'bright_yellow',
	color12: 'bright_blue',
	color13: 'bright_magenta',
	color14: 'bright_cyan',
	color15: 'bright_foreground'
};

export const HUES = [
	'red',
	'orange',
	'yellow',
	'green',
	'teal',
	'blue',
	'purple',
	'pink',
	'gray'
] as const;

export const MODES = ['dark', 'light'] as const;

export const GENERATIONS = ['native', 'hybrid', 'legacy'] as const;

/**
 * The parts of the desktop a theme can bring beyond colors and wallpapers, in the order they are
 * shown. `bar` is the bar and the dock, `splash` the unlock and shutdown pictures. How each is told
 * is in the validator's `pieces.ts`.
 */
export const PIECES = [
	'windows',
	'bar',
	'desktop',
	'lock',
	'icons',
	'cursors',
	'fonts',
	'screensaver',
	'splash',
	'sound'
] as const;
export type Piece = (typeof PIECES)[number];

/** How many of `PIECES` a theme with a `theme.toml` needs to be marked as a supertheme. */
export const SUPERTHEME_MIN_PIECES = 1;

/** The first Omarchy that reads `theme.toml`; before it, a theme needs a `colors.toml`. */
export const THEME_TOML_MIN_VERSION = '4.7.0';

/** Hard caps enforced by the validator (errors). */
export const LIMITS = {
	/** The whole repository with its git history, as GitHub reports it: replaced videos stay in it. */
	repoSizeBytes: 1000 * 1024 * 1024,
	/** The files at the listed commit, which is the most an install can download. */
	checkoutBytes: 400 * 1024 * 1024,
	imageBytes: 50 * 1024 * 1024,
	imagePixels: 40_000_000,
	previewMinWidth: 1000
} as const;

/** Soft thresholds (warnings). */
export const THRESHOLDS = {
	backgroundsTotalBytes: 25 * 1024 * 1024,
	backgroundBytes: 8 * 1024 * 1024,
	/**
	 * A preview is "just the wallpaper" when at least this share of it is the theme's wallpapers
	 * with nothing the size of a window over them (`matchWallpapers`). Set from the listed themes:
	 * high enough that a desktop with even a couple of small windows open stays under it, which
	 * leaves out some wallpaper-only previews whose wallpaper was edited or re-rendered.
	 */
	previewWallpaperShare: 0.85,
	newForDays: 14
} as const;

/**
 * From this day (UTC) a listed theme whose preview is just the wallpaper is left out of the
 * catalog, like a new submission is refused: `PREVIEW_IS_WALLPAPER` becomes an error for
 * everyone. Until then it is a warning and the artist is asked for a screenshot, with this date.
 */
export const PREVIEW_REQUIRED_FROM = '2027-01-08';

/** Catalog contract version. Bump only on breaking changes to the catalog shape. */
export const CATALOG_SCHEMA_VERSION = 1;

/** Minimum Omarchy version the catalog's install semantics assume. */
export const OMARCHY_MIN_VERSION = '4.0.0';

/** Catalog tags are derived from GitHub repo topics; these say nothing about the look. */
export const TAG_DENYLIST = new Set([
	'omarchy',
	'omarchy-theme',
	'omarchy-themes',
	'theme',
	'themes',
	'color-scheme',
	'colorscheme',
	'colour-scheme',
	'palette',
	'linux',
	'arch',
	'archlinux',
	'arch-linux',
	'hyprland',
	'wayland',
	'waybar',
	'walker',
	'gtk',
	'qt',
	'neovim',
	'nvim',
	'alacritty',
	'kitty',
	'ghostty',
	'foot',
	'btop',
	'mako',
	'swayosd',
	'dotfiles',
	'rice',
	'ricing',
	'desktop',
	'wallpaper',
	'wallpapers',
	'dark',
	'light',
	'dark-theme',
	'light-theme',
	'dark-mode',
	'light-mode',
	'quattro',
	'screensaver',
	'css',
	'config',
	'configs',
	'terminal',
	'shell',
	'editor',
	'vscode',
	'obsidian',
	'chromium',
	'typora',
	'tmux',
	'zsh',
	'bash',
	'fish',
	'starship',
	'gnome',
	'kde'
]);
/** Any topic containing one of these is platform boilerplate, whatever surrounds it. */
export const TAG_DENY_PATTERN =
	/omarchy|hyprland|linux|ric(e|ing)|wallpaper|dotfile|wayland|waybar/;
export const TAG_RE = /^[a-z0-9-]{2,24}$/;
export const MAX_TAGS = 5;
