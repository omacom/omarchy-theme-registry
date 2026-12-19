/**
 * Is a preview just the theme's wallpaper? A straight pixel comparison misses the common cases:
 * the wallpaper cropped or zoomed differently, set inside a frame or a device mock-up, or two
 * wallpapers blended side by side. So each wallpaper is searched for inside the preview at any
 * position and size, and the answer is how much of the preview is wallpaper with no window over
 * it. A window is told from the wallpaper by its color, by the fine detail it adds or removes,
 * and by its text, even when it is the wallpaper's color; a top bar, a dock or a title is too
 * thin to count.
 */

/** An image scaled down, as RGB triples row by row. */
export interface ImageSample {
	width: number;
	height: number;
	data: Uint8Array;
}

export interface WallpaperMatch {
	/**
	 * How much of the preview is wallpaper with nothing window-sized over it (0–1), out of the
	 * part the wallpapers occupy plus whatever busy desktop surrounds it. 0 when no wallpaper
	 * was found in the preview.
	 */
	share: number;
	/** The part of the preview the found wallpapers occupy (0–1). */
	area: number;
	/** Index of the wallpaper that accounts for most of it, or -1. */
	best: number;
}

/** Long edge, in pixels, the samples given to {@link matchWallpapers} should have. */
export const SAMPLE_SIZE = 768;

/** A wallpaper has to occupy at least this much of the preview to count as found in it. */
const MIN_AREA = 0.35;
/**
 * …and at least this much of the wallpaper has to be in the picture. Without it, a small corner
 * of a wallpaper blown up fits any plain window of the same color.
 */
const MIN_VISIBLE = 0.6;
/**
 * The search runs on smaller copies: every position and size on the smallest, then step by step
 * on the larger ones. The full-size samples are only for judging what the preview shows.
 */
const SEARCH_SHRINK = [32, 16, 4] as const;
/** Differences are capped here while searching, so a window over the wallpaper costs no more
 * than a dock does and the wallpaper is still found underneath. */
const CAP = 48;
/** Widest and narrowest the wallpaper may appear, relative to the preview's width. */
const SCALE_MIN = 0.5;
const SCALE_MAX = 2;
/** A fit worse than this (mean capped difference) is not the wallpaper at all. */
const FIT_LIMIT = 30;
/**
 * The preview is judged in cells of this many pixels. A cell shows the wallpaper when its color
 * is the wallpaper's and it has as much fine detail as the wallpaper has there: text in a window
 * adds detail a wallpaper lacks, and an opaque or blurred window removes the wallpaper's own, even
 * when the window is the wallpaper's color.
 */
const CELL = 16;
const COLOR_TOLERANCE = 12;
/** Detail may differ by this factor either way (sharpness varies with how each was resized)… */
const DETAIL_FACTOR = 2.5;
/** …plus this much, the noise floor of a smooth area. */
const DETAIL_SLACK = 1.5;
/**
 * Pixel by pixel, the preview may differ from the wallpaper by this much, plus a share of how
 * much the wallpaper itself varies right around that pixel (a fraction of a pixel off, an edge
 * lands on its neighbor). Text is thin: it barely moves a cell's mean color, and dim text on a
 * dark window barely adds detail, but each stroke is a pixel that is plainly not the wallpaper.
 */
const PIXEL_TOLERANCE = 9;
const EDGE_ALLOWANCE = 0.7;
/** How many cells around a cell decide whether it is part of a window. */
const BLOCK_REACH = 1;
/** A cell outside every wallpaper with more detail than this is not a plain mat. */
const MAT_DETAIL = 1.2;
/** A cell shows the wallpaper only if no more than this share of its pixels differ like that. */
const STRAY_PIXELS = 0.03;

interface Plane {
	width: number;
	height: number;
	/** RGB, as floats */
	data: Float32Array;
}

function toPlane(s: ImageSample): Plane {
	return { width: s.width, height: s.height, data: Float32Array.from(s.data) };
}

/** Box-average down by an integer factor. */
function shrink(p: Plane, factor: number): Plane {
	const width = Math.max(1, Math.floor(p.width / factor));
	const height = Math.max(1, Math.floor(p.height / factor));
	const data = new Float32Array(width * height * 3);
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++)
			for (let c = 0; c < 3; c++) {
				let sum = 0;
				for (let dy = 0; dy < factor; dy++)
					for (let dx = 0; dx < factor; dx++)
						sum += p.data[((y * factor + dy) * p.width + x * factor + dx) * 3 + c]!;
				data[(y * width + x) * 3 + c] = sum / (factor * factor);
			}
	return { width, height, data };
}

/**
 * Where the wallpaper sits in the preview: its top-left corner in preview pixels and how many
 * preview pixels one wallpaper pixel covers.
 */
interface Placement {
	x: number;
	y: number;
	scale: number;
}

/** The preview pixels a placed wallpaper covers: [x0, y0, x1, y1), clipped to the preview. */
function covered(preview: Plane, wall: Plane, at: Placement): [number, number, number, number] {
	return [
		Math.max(0, Math.ceil(at.x)),
		Math.max(0, Math.ceil(at.y)),
		Math.min(preview.width, Math.floor(at.x + wall.width * at.scale)),
		Math.min(preview.height, Math.floor(at.y + wall.height * at.scale))
	];
}

/**
 * Mean capped difference between the preview and the wallpaper placed `at`, over the pixels the
 * wallpaper covers; Infinity when it covers too little of the preview. Nearest-pixel sampling:
 * both are already smoothed by being scaled down.
 */
function cost(preview: Plane, wall: Plane, at: Placement): number {
	const [x0, y0, x1, y1] = covered(preview, wall, at);
	const n = (x1 - x0) * (y1 - y0);
	if (
		x1 <= x0 ||
		y1 <= y0 ||
		n < MIN_AREA * preview.width * preview.height ||
		n < MIN_VISIBLE * wall.width * wall.height * at.scale * at.scale
	)
		return Infinity;
	let sum = 0;
	for (let y = y0; y < y1; y++) {
		const wy = Math.min(wall.height - 1, Math.floor((y + 0.5 - at.y) / at.scale));
		for (let x = x0; x < x1; x++) {
			const wx = Math.min(wall.width - 1, Math.floor((x + 0.5 - at.x) / at.scale));
			const i = (y * preview.width + x) * 3;
			const j = (wy * wall.width + wx) * 3;
			const d =
				(Math.abs(preview.data[i]! - wall.data[j]!) +
					Math.abs(preview.data[i + 1]! - wall.data[j + 1]!) +
					Math.abs(preview.data[i + 2]! - wall.data[j + 2]!)) /
				3;
			sum += d < CAP ? d : CAP;
		}
	}
	return sum / n;
}

/** Step a placement to a nearby one that fits better, until none does. */
function climb(preview: Plane, wall: Plane, from: Placement, steps: number[]): [Placement, number] {
	let at = from;
	let best = cost(preview, wall, at);
	for (const step of steps) {
		let improved = true;
		while (improved) {
			improved = false;
			const origin = at;
			// scale about the placement's centre, so resizing does not also move it
			const cx = origin.x + (wall.width * origin.scale) / 2;
			const cy = origin.y + (wall.height * origin.scale) / 2;
			for (const k of [1, 1 + 0.015 * step, 1 / (1 + 0.015 * step)])
				for (let dy = -step; dy <= step; dy += step)
					for (let dx = -step; dx <= step; dx += step) {
						if (k === 1 && dx === 0 && dy === 0) continue;
						const scale = origin.scale * k;
						const next = {
							x: cx - (wall.width * scale) / 2 + dx,
							y: cy - (wall.height * scale) / 2 + dy,
							scale
						};
						const c = cost(preview, wall, next);
						if (c < best - 1e-6) {
							best = c;
							at = next;
							improved = true;
						}
					}
		}
	}
	return [at, best];
}

/**
 * The best placement of the wallpaper in the preview, in full-size pixels, or null when it is
 * not there. `previews` and `walls` are the copies shrunk by each of `SEARCH_SHRINK`.
 */
function locate(previews: Plane[], walls: Plane[], full: Plane): Placement | null {
	const p0 = previews[0]!;
	const w0 = walls[0]!;
	// Every size and position on the smallest copy; keep the few best, since the smallest copy
	// can prefer a placement the larger ones reject.
	const found: { at: Placement; cost: number }[] = [];
	for (let shown = p0.width * SCALE_MIN; shown <= p0.width * SCALE_MAX; shown *= 1.07) {
		const scale = shown / w0.width;
		const w = w0.width * scale;
		const h = w0.height * scale;
		let best: { at: Placement; cost: number } | null = null;
		for (let y = Math.ceil(-h * 0.65); y < p0.height * 0.65; y++)
			for (let x = Math.ceil(-w * 0.65); x < p0.width * 0.65; x++) {
				const c = cost(p0, w0, { x, y, scale });
				if (!best || c < best.cost) best = { at: { x, y, scale }, cost: c };
			}
		if (best && Number.isFinite(best.cost)) found.push(best);
	}
	found.sort((a, b) => a.cost - b.cost);

	let best: Placement | null = null;
	let bestCost = Infinity;
	for (const { at: start } of found.slice(0, 3)) {
		let at = start;
		let c = Infinity;
		for (let level = 1; level < previews.length; level++) {
			// the wallpaper's own copies are not exactly proportional (rounding), so rescale by widths
			const grow = SEARCH_SHRINK[level - 1]! / SEARCH_SHRINK[level]!;
			at = {
				x: at.x * grow,
				y: at.y * grow,
				scale: (at.scale * walls[level - 1]!.width * grow) / walls[level]!.width
			};
			[at, c] = climb(previews[level]!, walls[level]!, at, [2, 1]);
		}
		if (c < bestCost) {
			bestCost = c;
			best = at;
		}
	}
	if (!best || bestCost > FIT_LIMIT) return null;
	const last = SEARCH_SHRINK[SEARCH_SHRINK.length - 1]!;
	return {
		x: best.x * last,
		y: best.y * last,
		scale: (best.scale * walls[walls.length - 1]!.width * last) / full.width
	};
}

/** Brightness of the wallpaper placed `at`, drawn on the preview's grid (bilinear); NaN outside. */
function drawLuma(preview: Plane, wall: Plane, at: Placement): Float32Array {
	const out = new Float32Array(preview.width * preview.height).fill(NaN);
	const [x0, y0, x1, y1] = covered(preview, wall, at);
	for (let y = y0; y < y1; y++)
		for (let x = x0; x < x1; x++) {
			const fx = Math.min(wall.width - 1, Math.max(0, (x + 0.5 - at.x) / at.scale - 0.5));
			const fy = Math.min(wall.height - 1, Math.max(0, (y + 0.5 - at.y) / at.scale - 0.5));
			const ix = Math.min(wall.width - 2, Math.floor(fx));
			const iy = Math.min(wall.height - 2, Math.floor(fy));
			const tx = fx - ix;
			const ty = fy - iy;
			const l = (xx: number, yy: number) => luma(wall, (yy * wall.width + xx) * 3);
			out[y * preview.width + x] =
				(l(ix, iy) * (1 - tx) + l(ix + 1, iy) * tx) * (1 - ty) +
				(l(ix, iy + 1) * (1 - tx) + l(ix + 1, iy + 1) * tx) * ty;
		}
	return out;
}

/** For each pixel, how far brightness ranges within two pixels of it (NaN counts as none). */
function localRange(l: Float32Array, width: number, height: number): Float32Array {
	// separable: min and max along rows, then along columns
	const lo = new Float32Array(l.length);
	const hi = new Float32Array(l.length);
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) {
			let a = Infinity;
			let b = -Infinity;
			for (let xx = Math.max(0, x - 2); xx <= x + 2 && xx < width; xx++) {
				const v = l[y * width + xx]!;
				if (v < a) a = v;
				if (v > b) b = v;
			}
			lo[y * width + x] = a;
			hi[y * width + x] = b;
		}
	const out = new Float32Array(l.length);
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) {
			let a = Infinity;
			let b = -Infinity;
			for (let yy = Math.max(0, y - 2); yy <= y + 2 && yy < height; yy++) {
				if (lo[yy * width + x]! < a) a = lo[yy * width + x]!;
				if (hi[yy * width + x]! > b) b = hi[yy * width + x]!;
			}
			out[y * width + x] = b >= a ? b - a : 0;
		}
	return out;
}

function luma(p: Plane, i: number): number {
	return 0.299 * p.data[i]! + 0.587 * p.data[i + 1]! + 0.114 * p.data[i + 2]!;
}

/** Mean step in brightness between neighboring pixels of a cell: its fine detail. */
function detail(l: Float32Array, width: number, cx: number, cy: number): number {
	let sum = 0;
	for (let y = cy; y < cy + CELL; y++)
		for (let x = cx; x < cx + CELL; x++) {
			const i = y * width + x;
			if (x + 1 < cx + CELL) sum += Math.abs(l[i]! - l[i + 1]!);
			if (y + 1 < cy + CELL) sum += Math.abs(l[i]! - l[i + width]!);
		}
	return sum / (2 * CELL * (CELL - 1));
}

/**
 * How much of the preview is the theme's own wallpapers. `preview` and `wallpapers` are samples
 * with a long edge of {@link SAMPLE_SIZE}, each at its own aspect ratio.
 */
export function matchWallpapers(
	preview: ImageSample,
	wallpapers: ImageSample[],
	tuning: {
		color?: number;
		factor?: number;
		slack?: number;
		pixel?: number;
		edge?: number;
		stray?: number;
		reach?: number;
	} = {}
): WallpaperMatch {
	const PIXEL = tuning.pixel ?? PIXEL_TOLERANCE;
	const EDGE = tuning.edge ?? EDGE_ALLOWANCE;
	const STRAY = tuning.stray ?? STRAY_PIXELS;
	const COLOR = tuning.color ?? COLOR_TOLERANCE;
	const FACTOR = tuning.factor ?? DETAIL_FACTOR;
	const SLACK = tuning.slack ?? DETAIL_SLACK;
	const p = toPlane(preview);
	const previews = SEARCH_SHRINK.map((f) => shrink(p, f));
	const pLuma = new Float32Array(p.width * p.height);
	for (let i = 0; i < pLuma.length; i++) pLuma[i] = luma(p, i * 3);
	const cols = Math.floor(p.width / CELL);
	const rows = Math.floor(p.height / CELL);
	/** per cell: 0 = no wallpaper here, 1 = a wallpaper is placed here, 2 = and the preview shows it */
	const state = new Uint8Array(cols * rows);
	/** cells on the rim of a placed wallpaper, judged neither way */
	const edge = new Uint8Array(cols * rows);
	let best = -1;
	let bestShown = 0;

	for (const [index, sample] of wallpapers.entries()) {
		const w = toPlane(sample);
		if (w.width < 2 * SEARCH_SHRINK[0] || w.height < 2 * SEARCH_SHRINK[0]) continue;
		const at = locate(
			previews,
			SEARCH_SHRINK.map((f) => shrink(w, f)),
			w
		);
		if (!at) continue;
		const wLuma = drawLuma(p, w, at);
		const range = localRange(wLuma, p.width, p.height);
		const [bx0, by0, bx1, by1] = covered(p, w, at);
		const mine = new Uint8Array(cols * rows);
		let placed = 0;
		let shown = 0;
		for (let r = 0; r < rows; r++)
			for (let c = 0; c < cols; c++) {
				const cx = c * CELL;
				const cy = r * CELL;
				// Only cells well inside the wallpaper: its outermost cells are where a frame's
				// rounded corners and shadow fall, or the top bar.
				if (cx - CELL < bx0 || cy - CELL < by0 || cx + 2 * CELL > bx1 || cy + 2 * CELL > by1) {
					if (cx + CELL > bx0 && cy + CELL > by0 && cx < bx1 && cy < by1) mine[r * cols + c] = 3;
					continue;
				}
				placed++;
				// mean color of the cell in each: unlike a pixel-by-pixel difference, it does not
				// punish a detailed wallpaper for sitting a fraction of a pixel off
				const diff = [0, 0, 0];
				let stray = 0;
				for (let y = cy; y < cy + CELL; y++) {
					const wy = Math.min(w.height - 1, Math.floor((y + 0.5 - at.y) / at.scale));
					for (let x = cx; x < cx + CELL; x++) {
						const wx = Math.min(w.width - 1, Math.floor((x + 0.5 - at.x) / at.scale));
						const i = (y * p.width + x) * 3;
						const j = (wy * w.width + wx) * 3;
						for (let ch = 0; ch < 3; ch++) diff[ch]! += p.data[i + ch]! - w.data[j + ch]!;
						const off = Math.abs(pLuma[y * p.width + x]! - wLuma[y * p.width + x]!);
						if (off > PIXEL + EDGE * range[y * p.width + x]!) stray++;
					}
				}
				const color = Math.max(...diff.map((d) => Math.abs(d) / (CELL * CELL)));
				const dp = detail(pLuma, p.width, cx, cy);
				const dw = detail(wLuma, p.width, cx, cy);
				const ok =
					color <= COLOR &&
					stray <= STRAY * CELL * CELL &&
					dp <= dw * FACTOR + SLACK &&
					dw <= dp * FACTOR + SLACK;
				mine[r * cols + c] = ok ? 2 : 1;
				if (ok) shown++;
			}
		// A wallpaper that is placed but mostly hidden is a chance fit, or sits under windows:
		// either way it does not get to enlarge the area the others are judged on.
		if (shown < placed * 0.25) continue;
		for (let i = 0; i < mine.length; i++) {
			if (mine[i] === 3) edge[i] = 1;
			else if (mine[i]! > state[i]!) state[i] = mine[i]!;
		}
		if (shown > bestShown) {
			bestShown = shown;
			best = index;
		}
	}

	// What hides the wallpaper matters by its shape. A window is a block of cells that do not show
	// it, give or take an empty line; a wallpaper resized or re-encoded differently loses cells
	// here and there, and a top bar, a dock or a caption is a thin strip. So a cell counts as
	// hidden when most of the cells around it are, whatever it is itself.
	const REACH = tuning.reach ?? BLOCK_REACH;
	const core = new Uint8Array(cols * rows);
	for (let r = 0; r < rows; r++)
		for (let c = 0; c < cols; c++) {
			if (state[r * cols + c]! < 1) continue;
			let hidden = 0;
			let seen = 0;
			for (let dr = -REACH; dr <= REACH; dr++)
				for (let dc = -REACH; dc <= REACH; dc++) {
					const cc = c + dc;
					const rr = r + dr;
					if (cc < 0 || rr < 0 || cc >= cols || rr >= rows) continue;
					const st = state[rr * cols + cc]!;
					if (st < 1) continue;
					seen++;
					if (st === 1) hidden++;
				}
			if (hidden * 2 > seen) core[r * cols + c] = 1;
		}
	// Around a wallpaper that does not fill the preview there is either a plain mat, which says
	// nothing, or more of the desktop: windows the wallpaper was not found under. Those count as
	// hiding it too, or a wallpaper fitted to one empty window would pass for the whole preview.
	let placed = 0;
	let blocked = 0;
	let around = 0;
	for (let r = 0; r < rows; r++)
		for (let c = 0; c < cols; c++) {
			const i = r * cols + c;
			if (state[i]! >= 1) placed++;
			if (core[i]) blocked++;
			if (state[i] === 0 && !edge[i] && detail(pLuma, p.width, c * CELL, r * CELL) > MAT_DETAIL)
				around++;
		}
	const area = placed / (cols * rows);
	if (best < 0 || area < MIN_AREA) return { share: 0, area, best: -1 };
	const share = 1 - (blocked + around) / (placed + around);
	return { share, area, best };
}
