import { describe, expect, it } from 'vitest';
import { GithubClient, type RepoSnapshot } from '../src/github.ts';

const node = (owner: string, name: string, over: Record<string, unknown> = {}) => ({
	databaseId: 7,
	url: `https://github.com/${owner}/${name}`,
	name,
	owner: { login: owner },
	description: 'a theme',
	isPrivate: false,
	isArchived: false,
	isFork: false,
	stargazerCount: 3,
	pushedAt: '2026-09-01T00:00:00Z',
	createdAt: '2026-08-01T00:00:00Z',
	diskUsage: 1636,
	licenseInfo: { spdxId: 'MIT' },
	repositoryTopics: { nodes: [{ topic: { name: 'omarchy-theme' } }] },
	defaultBranchRef: { name: 'main', target: { oid: 'a'.repeat(40) } },
	...over
});

/** A fetch that answers every GraphQL request with `respond(variables)`, recording the calls. */
function fakeGraphql(respond: (variables: Record<string, string>) => unknown, status = 200) {
	const calls: Record<string, string>[] = [];
	const fetchImpl = (async (_url: string, init: RequestInit) => {
		const { variables } = JSON.parse(init.body as string) as { variables: Record<string, string> };
		calls.push(variables);
		return new Response(JSON.stringify(respond(variables)), { status });
	}) as typeof fetch;
	return { client: new GithubClient({ token: 't', fetchImpl }), calls };
}

const snap = (v: RepoSnapshot | Error | undefined) => {
	if (!v || v instanceof Error) throw new Error(`expected a snapshot, got ${String(v)}`);
	return v;
};

describe('GithubClient.repos', () => {
	it('maps each repo to its metadata and default-branch HEAD', async () => {
		const { client } = fakeGraphql(() => ({ data: { r0: node('alice', 'omarchy-x-theme') } }));
		const out = await client.repos(['https://github.com/alice/omarchy-x-theme']);
		const s = snap(out.get('https://github.com/alice/omarchy-x-theme'));
		expect(s.headSha).toBe('a'.repeat(40));
		expect(s.meta).toMatchObject({
			id: 7,
			owner: 'alice',
			defaultBranch: 'main',
			stars: 3,
			sizeKb: 1636,
			license: 'MIT',
			topics: ['omarchy-theme'],
			missing: false,
			movedTo: null
		});
	});

	it('reports a renamed repo as moved', async () => {
		const { client } = fakeGraphql(() => ({ data: { r0: node('bob', 'omarchy-x-theme') } }));
		const out = await client.repos(['https://github.com/old-bob/omarchy-x-theme']);
		expect(snap(out.get('https://github.com/old-bob/omarchy-x-theme')).meta.movedTo).toBe(
			'https://github.com/bob/omarchy-x-theme'
		);
	});

	it('marks a repo GitHub cannot find as missing, not as an error', async () => {
		const { client } = fakeGraphql(() => ({
			data: { r0: null },
			errors: [{ type: 'NOT_FOUND', path: ['r0'], message: 'Could not resolve' }]
		}));
		const out = await client.repos(['https://github.com/x/gone']);
		expect(snap(out.get('https://github.com/x/gone')).meta.missing).toBe(true);
	});

	it('turns a failed request into an Error for every repo in it', async () => {
		const { client } = fakeGraphql(
			() => ({ errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] }),
			200
		);
		const out = await client.repos(['https://github.com/a/one', 'https://github.com/a/two']);
		expect(out.get('https://github.com/a/one')).toBeInstanceOf(Error);
		expect(out.get('https://github.com/a/two')).toBeInstanceOf(Error);
	});

	it('batches 50 repos per request and passes names as variables', async () => {
		const urls = Array.from({ length: 120 }, (_, i) => `https://github.com/o/r${i}`);
		const { client, calls } = fakeGraphql((v) => ({
			data: Object.fromEntries(
				Object.keys(v)
					.filter((k) => k.startsWith('o'))
					.map((k) => [`r${k.slice(1)}`, node(v[k]!, v[`n${k.slice(1)}`]!)])
			)
		}));
		const out = await client.repos(urls);
		expect(calls).toHaveLength(3);
		expect(calls[2]!.n19).toBe('r119');
		expect(snap(out.get('https://github.com/o/r119')).meta.name).toBe('r119');
	});

	it('gives an empty repo no HEAD', async () => {
		const { client } = fakeGraphql(() => ({
			data: { r0: node('a', 'empty', { defaultBranchRef: null, pushedAt: null }) }
		}));
		const s = snap(
			(await client.repos(['https://github.com/a/empty'])).get('https://github.com/a/empty')
		);
		expect(s.headSha).toBeNull();
		expect(s.meta.pushedAt).toBe('2026-08-01T00:00:00Z');
	});
});

describe('GithubClient.pendingSubmissions', () => {
	it('reads the entry of every open submit/<slug> pull request', async () => {
		const entry = (repo: string) => ({
			content: Buffer.from(JSON.stringify({ slug: 'x', repo })).toString('base64')
		});
		const fetchImpl = (async (url: string) => {
			const path = new URL(url).pathname + new URL(url).search;
			if (path.startsWith('/repos/o/r/pulls'))
				return Response.json([
					{ head: { ref: 'submit/nord' } },
					{ head: { ref: 'fix-typo' } },
					{ head: { ref: 'submit/gone' } }
				]);
			if (path === '/repos/o/r/contents/themes/nord.json?ref=submit%2Fnord')
				return Response.json(entry('https://github.com/a/omarchy-nord-theme'));
			return new Response('{}', { status: 404 });
		}) as typeof fetch;
		const pending = await new GithubClient({ token: 't', fetchImpl }).pendingSubmissions('o/r');
		expect([...pending]).toEqual([['nord', 'https://github.com/a/omarchy-nord-theme']]);
	});
});

describe('GithubClient helpers & concurrency', () => {
	it('dispatches multiple GraphQL chunks concurrently (up to 3)', async () => {
		const urls = Array.from({ length: 160 }, (_, i) => `https://github.com/o/r${i}`);
		let inFlight = 0;
		let maxInFlight = 0;
		const fetchImpl = (async (_url: string, init: RequestInit) => {
			inFlight++;
			maxInFlight = Math.max(maxInFlight, inFlight);
			await new Promise((r) => setTimeout(r, 15));
			const { variables } = JSON.parse(init.body as string) as {
				variables: Record<string, string>;
			};
			const data = Object.fromEntries(
				Object.keys(variables)
					.filter((k) => k.startsWith('o'))
					.map((k) => [`r${k.slice(1)}`, node(variables[k]!, variables[`n${k.slice(1)}`]!)])
			);
			inFlight--;
			return Response.json({ data });
		}) as typeof fetch;
		const out = await new GithubClient({ token: 't', fetchImpl }).repos(urls);
		expect(out.size).toBe(160);
		expect(maxInFlight).toBeGreaterThan(1);
		expect(maxInFlight).toBeLessThanOrEqual(3);
	});

	it('paginates and handles 204 mutate responses with api version header', async () => {
		const seen: { method: string; url: string; version: string | null }[] = [];
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			const method = init?.method ?? 'GET';
			const headers = new Headers(init?.headers);
			seen.push({ method, url, version: headers.get('x-github-api-version') });
			if (method === 'DELETE') return new Response(null, { status: 204 });
			const page = new URL(url).searchParams.get('page');
			return Response.json(page === '1' ? Array.from({ length: 100 }, (_, i) => i) : [100]);
		}) as typeof fetch;
		const client = new GithubClient({ token: 't', fetchImpl });
		const items = await client.paginate<number>('/repos/o/r/issues?state=open');
		expect(items).toHaveLength(101);
		expect(await client.mutate('DELETE', '/repos/o/r/issues/1/labels/x')).toBeUndefined();
		expect(seen.every((s) => s.version === '2022-11-28')).toBe(true);
	});

	it('does not retry mutating POST requests on 500 errors, while retrying GET', async () => {
		let postCalls = 0;
		let getCalls = 0;
		const fetchImpl = (async (_url: string, init?: RequestInit) => {
			const method = init?.method ?? 'GET';
			if (method === 'POST') {
				postCalls++;
				return new Response('boom', { status: 500 });
			}
			getCalls++;
			if (getCalls === 1) return new Response('boom', { status: 500 });
			return Response.json({ ok: true });
		}) as typeof fetch;
		const client = new GithubClient({ token: 't', fetchImpl });
		await expect(client.mutate('POST', '/repos/o/r/issues', { title: 'hi' })).rejects.toThrow();
		expect(postCalls).toBe(1);
		expect(await client.getJson<{ ok: boolean }>('/repos/o/r/issues')).toEqual({ ok: true });
		expect(getCalls).toBe(2);
	});
});
