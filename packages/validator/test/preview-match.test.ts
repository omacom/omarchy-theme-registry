import { describe, expect, it } from 'vitest';
import { THRESHOLDS } from '@omarchy-themes/schema';
import { SAMPLE_SIZE, matchWallpapers } from '../src/preview-match.ts';
import { canvas, desktop, draw, wallpaper, window } from './pictures.ts';

const LIMIT = THRESHOLDS.previewWallpaperShare;
const W = SAMPLE_SIZE;
const H = (SAMPLE_SIZE * 9) / 16;
const walls = [wallpaper(1), wallpaper(2), wallpaper(3)];

describe('matchWallpapers', () => {
	it('finds a wallpaper used as the preview, and says which', () => {
		const m = matchWallpapers(wallpaper(2), walls);
		expect(m.share).toBeGreaterThan(0.95);
		expect(m.best).toBe(1);
	});

	it('still finds it under a top bar and a small dock', () => {
		const preview = window(desktop(3), [0.92, 0.4, 0.97, 0.62]);
		const m = matchWallpapers(preview, walls);
		expect(m.share).toBeGreaterThan(LIMIT);
		expect(m.best).toBe(2);
	});

	it('finds it shrunk inside a frame', () => {
		// theme-liftoff: the wallpaper as a rounded card on a plain mat
		const preview = draw(canvas(), wallpaper(1), W * 0.06, H * 0.09, 0.86);
		const m = matchWallpapers(preview, walls);
		expect(m.share).toBeGreaterThan(LIMIT);
		expect(m.best).toBe(0);
		expect(m.area).toBeLessThan(0.8);
	});

	it('finds it cropped and zoomed', () => {
		const preview = draw(canvas(), wallpaper(1), -W * 0.08, -H * 0.08, 1.16);
		expect(matchWallpapers(preview, walls).share).toBeGreaterThan(LIMIT);
	});

	it('finds a wallpaper of another shape than the preview', () => {
		const tall = wallpaper(5, W, (W * 2) / 3);
		const preview = draw(canvas(), tall, 0, -H * 0.09, 1);
		expect(matchWallpapers(preview, [wallpaper(4), tall]).share).toBeGreaterThan(LIMIT);
	});

	it('finds two wallpapers shown side by side', () => {
		const preview = wallpaper(1);
		const right = wallpaper(2);
		for (let y = 0; y < H; y++)
			for (let x = W / 2; x < W; x++) {
				const i = (y * W + x) * 3;
				preview.data.set(right.data.subarray(i, i + 3), i);
			}
		expect(matchWallpapers(preview, walls).share).toBeGreaterThan(LIMIT);
	});

	it('does not count a desktop with windows tiled over the wallpaper', () => {
		const preview = desktop(1, [
			[0.02, 0.05, 0.49, 0.97],
			[0.51, 0.05, 0.98, 0.5],
			[0.51, 0.53, 0.98, 0.97]
		]);
		expect(matchWallpapers(preview, walls).share).toBeLessThan(0.3);
	});

	it('does not count a desktop with two floating windows', () => {
		const preview = desktop(2, [
			[0.05, 0.12, 0.45, 0.8],
			[0.55, 0.2, 0.95, 0.9]
		]);
		expect(matchWallpapers(preview, walls).share).toBeLessThan(LIMIT);
	});

	it("does not count a window the wallpaper's color over a plain wallpaper", () => {
		// text adds detail the wallpaper lacks, even where the colors agree
		const plain = canvas([26, 27, 38]);
		const preview = window(canvas([26, 27, 38]), [0.03, 0.05, 0.97, 0.95]);
		expect(matchWallpapers(preview, [plain]).share).toBeLessThan(0.3);
	});

	it('finds nothing in a preview of something else', () => {
		expect(matchWallpapers(wallpaper(9), walls)).toMatchObject({ share: 0, best: -1 });
		expect(matchWallpapers(wallpaper(1), [])).toMatchObject({ share: 0, best: -1 });
	});
});
