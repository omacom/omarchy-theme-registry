import { SAMPLE_SIZE, type ImageSample } from '../src/preview-match.ts';

/** Synthetic pictures for the preview tests: no image files, no decoder. */

const W = SAMPLE_SIZE;
const H = (SAMPLE_SIZE * 9) / 16;

function blank(width: number, height: number, [r, g, b]: number[]): ImageSample {
	const data = new Uint8Array(width * height * 3);
	for (let i = 0; i < width * height; i++) data.set([r!, g!, b!], i * 3);
	return { width, height, data };
}

/** A wallpaper: broad shapes and some finer texture, different for each seed. */
export function wallpaper(seed: number, width = W, height = H): ImageSample {
	const out = blank(width, height, [0, 0, 0]);
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) {
			const u = x / width;
			const v = y / height;
			for (let c = 0; c < 3; c++) {
				const k = seed * 1.7 + c * 0.9;
				const value =
					128 +
					60 * Math.sin(u * (5 + seed) + k) * Math.cos(v * (4 + c) + k) +
					35 * Math.sin((u + v) * (17 + 3 * seed) + k) +
					20 * Math.sin(u * 61 + k) * Math.sin(v * 53 - k);
				out.data[(y * width + x) * 3 + c] = Math.max(0, Math.min(255, Math.round(value)));
			}
		}
	return out;
}

/** Draw `picture` on `canvas` with its top-left at (x, y), `scale` canvas pixels per pixel. */
export function draw(canvas: ImageSample, picture: ImageSample, x: number, y: number, scale = 1) {
	const x1 = Math.min(canvas.width, Math.floor(x + picture.width * scale));
	const y1 = Math.min(canvas.height, Math.floor(y + picture.height * scale));
	for (let cy = Math.max(0, Math.ceil(y)); cy < y1; cy++)
		for (let cx = Math.max(0, Math.ceil(x)); cx < x1; cx++) {
			const px = Math.min(picture.width - 1, Math.floor((cx + 0.5 - x) / scale));
			const py = Math.min(picture.height - 1, Math.floor((cy + 0.5 - y) / scale));
			for (let c = 0; c < 3; c++)
				canvas.data[(cy * canvas.width + cx) * 3 + c] =
					picture.data[(py * picture.width + px) * 3 + c]!;
		}
	return canvas;
}

/** An app window: a plain background with lines of "text". Fractions of the canvas. */
export function window(
	canvas: ImageSample,
	[left, top, right, bottom]: number[],
	background = [26, 27, 38],
	text = [169, 177, 214]
) {
	const x0 = Math.round(left! * canvas.width);
	const x1 = Math.round(right! * canvas.width);
	const y0 = Math.round(top! * canvas.height);
	const y1 = Math.round(bottom! * canvas.height);
	for (let y = y0; y < y1; y++)
		for (let x = x0; x < x1; x++) {
			const row = y - y0;
			const col = x - x0;
			// a line of text every 12 pixels, in words of varying length
			const ink =
				row % 12 >= 4 &&
				row % 12 < 7 &&
				col > 12 &&
				(Math.floor(col / 6) * 7 + Math.floor(row / 12) * 13) % 11 < 7;
			canvas.data.set(ink && col % 4 < 2 ? text : background, (y * canvas.width + x) * 3);
		}
	return canvas;
}

export function canvas(color: number[] = [58, 56, 54], width = W, height = H): ImageSample {
	return blank(width, height, color);
}

/** A desktop: the wallpaper, the top bar, and these windows. */
export function desktop(seed: number, windows: number[][] = []): ImageSample {
	const out = wallpaper(seed);
	for (let x = 0; x < out.width; x++)
		for (let y = 0; y < 8; y++) if (x % 18 < 4) out.data.set([200, 200, 210], (y * W + x) * 3);
	for (const w of windows) window(out, w);
	return out;
}
