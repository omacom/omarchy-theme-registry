import { describe, expect, it } from 'vitest';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { cloneRepo } from '../src/clone.ts';

describe('cloneRepo', () => {
	it('removes its temp directory when cloning fails', async () => {
		const before = new Set(await readdir(tmpdir()));
		await expect(
			cloneRepo('file:///nonexistent/omarchy-theme-repo-does-not-exist', { timeoutMs: 10_000 })
		).rejects.toThrow();
		const after = await readdir(tmpdir());
		const leaked = after.filter((name) => name.startsWith('omarchy-theme-') && !before.has(name));
		expect(leaked).toEqual([]);
	});
});
