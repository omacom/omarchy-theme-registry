import { parse as parseToml } from 'smol-toml';
import { MODES, PIECES, SUPERTHEME_MIN_PIECES, type Piece } from '@omarchy-themes/schema';

type Table = Record<string, unknown>;

function table(value: unknown): Table {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
		? (value as Table)
		: {};
}

const isSet = (value: unknown): boolean =>
	Array.isArray(value)
		? value.length > 0
		: typeof value === 'object' && value !== null
			? Object.keys(value).length > 0
			: value !== undefined;

const hasAny = (section: unknown, keys: readonly string[]) =>
	keys.some((key) => isSet(table(section)[key]));

/** What a `theme.toml` arranges by itself, in the top-level sections or in one mode's. */
const ARRANGED: Partial<Record<Piece, (document: Table) => boolean>> = {
	windows: (d) =>
		isSet(table(table(d.windows).titlebar)) || hasAny(table(d.windows).frame, ['image']),
	bar: (d) => isSet(table(d.bar)) || isSet(table(d.dock)),
	// `side` alone moves or hides the user's own icons
	desktop: (d) => hasAny(d.desktop, ['icons', 'list', 'widgets']),
	// `blur` alone leaves the user's own lock screen in place
	lock: (d) => hasAny(d.lock, ['layout', 'position', 'widgets'])
};

/** What a theme brings as files. Omarchy uses these with a `colors.toml` too. */
const SHIPPED: Partial<Record<Piece, RegExp>> = {
	icons: /^icons\/[^/]+\.(svg|svg\.tpl|png)$/,
	cursors: /^cursors\/cursors\.toml$/,
	fonts: /^fonts\/[^/]+\.(ttf|otf|ttc)$/,
	screensaver: /^screensaver\/screensaver\.(frag|mp4|webm)$/,
	splash: /^splash\/(unlock|shutdown)\.png$/,
	sound: /^startup\.(mp3|ogg|wav)$/
};

/**
 * The parts of the desktop a theme brings beyond colors and wallpapers, in the order of `PIECES`.
 * Only its own: an Omarchy icon or cursor set it names is not a piece. `themeToml` is the text of
 * its `theme.toml`, if it has one; one that is not TOML arranges nothing.
 */
export function themePieces(installed: readonly string[], themeToml: string | null): Piece[] {
	let documents: Table[] = [];
	if (themeToml !== null) {
		try {
			const document = table(parseToml(themeToml));
			documents = [document, ...MODES.map((mode) => table(document[mode]))];
		} catch {
			// reported as COLORS_PARSE
		}
	}
	const found = new Set<Piece>();
	for (const [piece, arranges] of Object.entries(ARRANGED))
		if (documents.some(arranges)) found.add(piece as Piece);
	for (const [piece, pattern] of Object.entries(SHIPPED))
		if (installed.some((path) => pattern.test(path))) found.add(piece as Piece);
	return PIECES.filter((piece) => found.has(piece));
}

/** A supertheme is written as a `theme.toml` and changes more of the desktop than its colors. */
export function isSupertheme(facts: {
	palette_source: string | null;
	pieces: readonly Piece[];
}): boolean {
	return facts.palette_source === 'theme.toml' && facts.pieces.length >= SUPERTHEME_MIN_PIECES;
}
