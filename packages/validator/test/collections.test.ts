import { describe, expect, it } from 'vitest';
import { Overrides } from '@omarchy-themes/schema';
import { listedCollections } from '../src/collections.ts';

const winter = {
	slug: 'winter',
	title: 'Winter collection',
	from: '12-01',
	until: '01-05',
	themes: ['snow', 'gone', 'frost', 'snow']
};

describe('listedCollections', () => {
	it('keeps the listed themes in the curator’s order', () => {
		expect(listedCollections([winter], ['frost', 'nord', 'snow'])).toEqual([
			{ ...winter, themes: ['snow', 'frost'] }
		]);
	});

	it('drops a collection with no listed theme', () => {
		expect(listedCollections([winter], ['nord'])).toEqual([]);
	});
});

describe('collections.json', () => {
	const parse = (collections: unknown) => Overrides.safeParse({ collections });

	it('takes a window that runs over New Year', () => {
		expect(parse([winter]).success).toBe(true);
	});

	it('refuses a day that is not MM-DD, a repeated slug and an unknown key', () => {
		expect(parse([{ ...winter, from: '2026-12-01' }]).success).toBe(false);
		expect(parse([{ ...winter, until: '13-01' }]).success).toBe(false);
		expect(parse([winter, winter]).success).toBe(false);
		expect(parse([{ ...winter, featured: true }]).success).toBe(false);
	});
});
