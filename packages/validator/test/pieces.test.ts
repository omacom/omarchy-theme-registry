import { describe, expect, it } from 'vitest';
import { PIECES } from '@omarchy-themes/schema';
import { isSupertheme, themePieces } from '../src/pieces.ts';

describe('themePieces', () => {
	it('finds nothing in a theme of colors, styling and wallpapers', () => {
		const toml = `
[theme]
name = "Plain"
[colors]
background = "#000000"
[hyprland]
gaps_in = 4
[shell.menu]
background = "#000000"
[cursors]
name = "Monolith"
[icons]
name = "Cutout"
[desktop]
side = "off"
[lock]
blur = false
`;
		expect(themePieces(['theme.toml', 'preview.png', 'backgrounds/a.png'], toml)).toEqual([]);
	});

	it('finds what theme.toml arranges, in either mode too', () => {
		expect(themePieces([], '[windows.titlebar]\nheight = 20')).toEqual(['windows']);
		expect(themePieces([], '[windows.frame]\nimage = "frame.svg"')).toEqual(['windows']);
		expect(themePieces([], '[bar]\nposition = "bottom"')).toEqual(['bar']);
		expect(themePieces([], '[dock]\nvisibility = "off"')).toEqual(['bar']);
		expect(themePieces([], '[desktop]\nicons = ["home"]')).toEqual(['desktop']);
		expect(themePieces([], '[lock]\nlayout = "clock"')).toEqual(['lock']);
		expect(themePieces([], '[dark.lock]\nlayout = "clock"')).toEqual(['lock']);
		expect(themePieces([], '[bar]\n[desktop]\nicons = []\n[windows.titlebar]')).toEqual([]);
	});

	it('finds the files a theme ships, with or without a theme.toml', () => {
		const files = [
			'startup.ogg',
			'splash/unlock.png',
			'screensaver/screensaver.frag',
			'fonts/Chicago.ttf',
			'cursors/cursors.toml',
			'icons/btop.svg'
		];
		const pieces = ['icons', 'cursors', 'fonts', 'screensaver', 'splash', 'sound'];
		expect(themePieces(files, null)).toEqual(pieces);
		expect(themePieces(files, 'not toml')).toEqual(pieces);
		expect(themePieces(files, '[bar]\nposition = "top"')).toEqual(['bar', ...pieces]);
		expect(themePieces(['icons/README.md', 'art/startup.ogg', 'fonts/OFL.txt'], null)).toEqual([]);
	});

	it('marks a theme.toml with a piece as a supertheme', () => {
		expect(isSupertheme({ palette_source: 'theme.toml', pieces: ['bar'] })).toBe(true);
		expect(isSupertheme({ palette_source: 'theme.toml', pieces: [] })).toBe(false);
		expect(isSupertheme({ palette_source: 'colors.toml', pieces: [...PIECES] })).toBe(false);
	});
});
