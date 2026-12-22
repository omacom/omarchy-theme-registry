import { describe, expect, it } from 'vitest';
import {
	selectStaleKeys,
	shouldUpload,
	themeSlugFromKey
} from '../../../scripts/upload-helpers.ts';

describe('upload helpers', () => {
	it('extracts slugs only from v1/themes/<slug>.json', () => {
		expect(themeSlugFromKey('v1/themes/nord.json')).toBe('nord');
		expect(themeSlugFromKey('v1/themes/sub/nord.json')).toBeNull();
		expect(themeSlugFromKey('v1/catalog.json')).toBeNull();
		expect(themeSlugFromKey('v1/previews/nord/abc/480.webp')).toBeNull();
	});

	it('skips existing immutable previews and compares ETags for mutable files', () => {
		const etags = new Map([
			['v1/previews/nord/abc/480.webp', 'whatever'],
			['v1/catalog.json', 'deadbeef']
		]);
		expect(shouldUpload('v1/previews/nord/abc/480.webp', etags)).toBe(false);
		expect(shouldUpload('v1/previews/nord/new/480.webp', etags)).toBe(true);
		expect(shouldUpload('v1/catalog.json', etags, 'deadbeef')).toBe(false);
		expect(shouldUpload('v1/catalog.json', etags, 'cafebabe')).toBe(true);
		expect(shouldUpload('v1/manifest.json', etags, 'cafebabe')).toBe(true);
	});

	it('retains only current + 1 most recent prior preview SHA per live theme', () => {
		const built = new Set(['v1/themes/nord.json', 'v1/previews/nord/sha3/480.webp']);
		const live = new Set(['nord']);
		const existing = [
			{ key: 'v1/themes/nord.json' },
			{ key: 'v1/previews/nord/sha3/480.webp', lastModified: new Date('2026-12-20') },
			{ key: 'v1/previews/nord/sha2/480.webp', lastModified: new Date('2026-12-10') },
			{ key: 'v1/previews/nord/sha2/1200.webp', lastModified: new Date('2026-12-10') },
			{ key: 'v1/previews/nord/sha1/480.webp', lastModified: new Date('2026-11-01') },
			{ key: 'v1/previews/gone/sha0/480.webp', lastModified: new Date('2026-12-19') },
			{ key: 'v1/themes/gone.json' }
		];
		expect(selectStaleKeys(existing, built, live)).toEqual([
			'v1/previews/nord/sha1/480.webp',
			'v1/previews/gone/sha0/480.webp',
			'v1/themes/gone.json'
		]);
	});

	it('protects the previous catalog commit even when another SHA has a newer lastModified', () => {
		// Reverted history A -> B -> A -> C: A is the digest "before" image, though B was uploaded later.
		const built = new Set(['v1/themes/nord.json', 'v1/previews/nord/shaC/480.webp']);
		const live = new Set(['nord']);
		const existing = [
			{ key: 'v1/themes/nord.json' },
			{ key: 'v1/previews/nord/shaC/480.webp', lastModified: new Date('2026-12-22') },
			{ key: 'v1/previews/nord/shaB/480.webp', lastModified: new Date('2026-12-15') },
			{ key: 'v1/previews/nord/shaA/480.webp', lastModified: new Date('2026-11-01') }
		];
		const protectedCommits = new Map([['nord', 'shaA']]);
		expect(selectStaleKeys(existing, built, live, protectedCommits)).toEqual([
			'v1/previews/nord/shaB/480.webp'
		]);
	});
});
