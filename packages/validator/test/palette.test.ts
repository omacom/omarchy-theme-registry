import { describe, expect, it } from 'vitest';
import { ICON_PALETTE_KEYS } from '@omarchy-themes/schema';
import {
	hueBucket,
	modeFromBackground,
	normalizeHex,
	paletteFromAlacritty,
	palettesFromThemeToml,
	parseColorsToml
} from '../src/palette.ts';

describe('normalizeHex', () => {
	it.each([
		['#7aa2f7', '#7aa2f7'],
		['#7AA2F7', '#7aa2f7'],
		['7aa2f7', '#7aa2f7'],
		['0x7aa2f7', '#7aa2f7'],
		['#abc', '#aabbcc'],
		['#7aa2f7ff', '#7aa2f7']
	])('%s → %s', (i, o) => expect(normalizeHex(i)).toBe(o));
	it('rejects junk', () => {
		expect(normalizeHex('rgba(1,2,3)')).toBeNull();
		expect(normalizeHex(12)).toBeNull();
		expect(normalizeHex('#12345')).toBeNull();
	});
});

describe('parseColorsToml', () => {
	it('parses a quattro palette', () => {
		const p = parseColorsToml(`
mode = "dark"
accent = "#7aa2f7"
background = "#1a1b26"
foreground = "#a9b1d6"
red = "#f7768e"
hyprland_active_border = "rgba(26a269ee) rgba(2ec27eee) 45deg"
`);
		expect(p.declaredMode).toBe('dark');
		expect(p.colors.accent).toBe('#7aa2f7');
		expect(p.extras.hyprland_active_border).toContain('45deg');
		expect(p.badKeys).toEqual([]);
		expect(p.unknownKeys).toEqual([]);
	});

	it('maps legacy keys and lets canonical names win', () => {
		const p = parseColorsToml(`
theme_type = "light"
bg = "#ffffff"
background = "#fefefe"
color1 = "#ff0000"
color9 = "#ff5555"
`);
		expect(p.declaredMode).toBe('light');
		expect(p.colors.background).toBe('#fefefe');
		expect(p.colors.red).toBe('#ff0000');
		expect(p.colors.bright_red).toBe('#ff5555');
	});

	it('reads purple as magenta, with the canonical name winning', () => {
		const p = parseColorsToml('purple = "#bb9af7"\nbright_purple = "#c7a9ff"');
		expect(p.colors.magenta).toBe('#bb9af7');
		expect(p.colors.bright_magenta).toBe('#c7a9ff');
		expect(p.unknownKeys).toEqual([]);
		expect(parseColorsToml('magenta = "#111111"\npurple = "#222222"').colors.magenta).toBe(
			'#111111'
		);
	});

	it('knows the selected text and app icon colors', () => {
		const p = parseColorsToml(
			[
				'selection_background = "#003b00"',
				'selection_foreground = "rgba(214, 255, 213, 1)"',
				...ICON_PALETTE_KEYS.map((k) => `${k} = "#123456"`)
			].join('\n')
		);
		expect(p.unknownKeys).toEqual([]);
		expect(p.badKeys).toEqual([]);
		expect(p.extras.selection_foreground).toBe('rgba(214, 255, 213, 1)');
		expect(p.extras.icon_mark).toBe('#123456');
		// kept out of the catalog palette, except that it stands in for a missing selection
		expect(p.colors).toEqual({ selection: '#003b00' });
	});

	it('prefers selection over selection_background', () => {
		const p = parseColorsToml('selection_background = "#111111"\nselection = "#222222"');
		expect(p.colors.selection).toBe('#222222');
	});

	it('reports selection and icon values that are not colors', () => {
		const p = parseColorsToml('selection_foreground = "white-ish"\nicon_main = "rgb(nope)"');
		expect(p.badKeys).toEqual(['selection_foreground', 'icon_main']);
		expect(p.colors.selection).toBeUndefined();
	});

	it('reports bad values and unknown keys', () => {
		const p = parseColorsToml(`accent = "blue"\nfoo = "#000000"\nmode = "dusk"`);
		expect(p.badKeys).toEqual(['accent', 'mode']);
		expect(p.unknownKeys).toEqual(['foo']);
	});
});

describe('paletteFromAlacritty', () => {
	it('derives the core palette', () => {
		const p = paletteFromAlacritty(`
[colors.primary]
background = "#1a1b26"
foreground = "#a9b1d6"
[colors.normal]
black = "#15161e"
red = "#f7768e"
green = "#9ece6a"
yellow = "#e0af68"
blue = "#7aa2f7"
magenta = "#bb9af7"
cyan = "#7dcfff"
white = "#a9b1d6"
[colors.bright]
black = "#414868"
red = "#f7768e"
white = "#c0caf5"
[colors.selection]
background = "CellForeground"
`);
		expect(p.colors.selection).toBeUndefined();
		expect(p.badKeys).toEqual([]);
		expect(p.colors.background).toBe('#1a1b26');
		expect(p.colors.accent).toBe('#7aa2f7');
		expect(p.colors.dark_foreground).toBe('#414868');
		expect(p.colors.bright_foreground).toBe('#c0caf5');
	});
});

describe('modeFromBackground', () => {
	it('uses the r+g+b > 382 rule', () => {
		expect(modeFromBackground('#1a1b26')).toBe('dark');
		expect(modeFromBackground('#fefefe')).toBe('light');
		expect(modeFromBackground('#808080')).toBe('light'); // 384
		expect(modeFromBackground('#7f7f7f')).toBe('dark'); // 381
	});
});

describe('hueBucket', () => {
	it.each([
		['#7aa2f7', 'blue'],
		['#9ece6a', 'green'],
		['#bb9af7', 'purple'],
		['#ff9e64', 'orange'],
		['#f7768e', 'pink'],
		['#e0af68', 'orange'],
		['#f9e2af', 'yellow'],
		['#2ac3de', 'teal'],
		['#ff0000', 'red'],
		['#cc241d', 'red'],
		['#9099b2', 'blue'],
		['#8a8a8a', 'gray'],
		['#000000', 'gray']
	])('%s → %s', (hex, hue) => expect(hueBucket(hex)).toBe(hue));
});

describe('palettesFromThemeToml', () => {
	const DARK = 'background = "#1a1b26"\nred = "#f7768e"';
	const LIGHT = 'background = "#e1e2e7"';

	it.each([
		['one palette, by its background', `[colors]\n${LIGHT}`, ['light']],
		['one palette, by its background under an older name', '[colors]\nbg = "#e1e2e7"', ['light']],
		['one palette, as declared', `[theme]\nmode = "dark"\n[colors]\n${LIGHT}`, ['dark']],
		[
			'shared colors belong to the other mode',
			`[colors]\n${DARK}\n[light.colors]\n${LIGHT}`,
			['dark', 'light']
		],
		[
			'starts in the declared mode',
			`[theme]\nmode = "light"\n[light.colors]\n${LIGHT}\n[dark.colors]\n${DARK}`,
			['light', 'dark']
		],
		[
			'a declared mode without colors is not one',
			`[theme]\nmode = "light"\n[dark.colors]\n${DARK}`,
			['dark']
		],
		['no colors at all', '[theme]\nname = "Empty"', []]
	])('%s', (_, text, modes) => {
		const p = palettesFromThemeToml(text);
		expect(p.palettes.map((x) => x.mode)).toEqual(modes);
		expect(p.mode).toBe(modes[0] ?? null);
	});

	it("puts a mode's colors over the shared ones", () => {
		const p = palettesFromThemeToml(`[colors]\n${DARK}\n[light.colors]\n${LIGHT}`);
		expect(p.palettes[0]!.palette.colors).toEqual({ background: '#1a1b26', red: '#f7768e' });
		expect(p.palettes[1]!.palette.colors).toEqual({ background: '#e1e2e7', red: '#f7768e' });
	});

	it('takes only the ways Omarchy lets theme.toml write a color', () => {
		const { colors, badKeys, unknownKeys } = palettesFromThemeToml(`[colors]
mode = "light"
background = "rgb(1A1B26)"
foreground = "rgba(a9b1d6cc)"
accent = "#7aa2f780"
red = "f7768e"
green = "#abc"`).palettes[0]!.palette;
		expect(colors).toEqual({ background: '#1a1b26', foreground: '#a9b1d6', accent: '#7aa2f7' });
		expect(badKeys).toEqual(['red', 'green']);
		expect(unknownKeys).toEqual(['mode']);
	});
});
