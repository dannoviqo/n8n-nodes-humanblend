import { describe, expect, it, vi } from 'vitest';

vi.mock('n8n-workflow', async (importOriginal) => ({
	...(await importOriginal<typeof import('n8n-workflow')>()),
	sleep: vi.fn(async () => undefined),
}));

import { HumanBlend } from '../nodes/HumanBlend/HumanBlend.node';
import {
	account,
	detectionProcessing,
	detectionSucceeded,
	jobFailed,
	jobQueued,
	jobSucceeded,
	planRequired,
} from './fixtures/api';
import { BASE, fakeContext, type Router } from './helpers';

const run = (ctx: ReturnType<typeof fakeContext>) =>
	new HumanBlend().execute.call(ctx as never);

const humanizeParams = {
	resource: 'text',
	operation: 'humanize',
	text: 'An AI draft that needs work.',
	waitForResult: true,
	options: {},
};

describe('HumanBlend node', () => {
	it('Humanize: starts the run, waits, and returns the finished run with its text', async () => {
		let polls = 0;
		const router: Router = (c) => {
			if (c.method === 'POST') return { statusCode: 202, headers: { 'retry-after': '10' }, body: jobQueued };
			return { statusCode: 200, body: ++polls < 3 ? { ...jobQueued, status: 'processing' } : jobSucceeded };
		};
		const ctx = fakeContext({ params: humanizeParams, router });
		const [out] = await run(ctx);

		expect(out[0].json.output).toBe('A rewritten text that reads naturally.');
		expect(out[0].json.status).toBe('succeeded');
		expect(ctx.calls[0]).toMatchObject({ method: 'POST', url: `${BASE}/humanize` });
		expect(ctx.calls[0].body).toEqual({ text: 'An AI draft that needs work.' });
		expect(ctx.calls[0].headers['Idempotency-Key']).toMatch(/^n8n-exec-1-node-1-[0-9a-f]{24}$/);
		expect(ctx.calls.filter((c) => c.method === 'GET').map((c) => c.url)).toEqual(Array(3).fill(`${BASE}/jobs/job_1`));
	});

	it('Humanize: the same step and input always send the same Idempotency-Key, a new execution a new one', async () => {
		const router: Router = (c) => ({ statusCode: c.method === 'POST' ? 202 : 200, body: jobSucceeded });
		const a = fakeContext({ params: humanizeParams, router, executionId: '100' });
		const b = fakeContext({ params: humanizeParams, router, executionId: '100' });
		const c = fakeContext({ params: humanizeParams, router, executionId: '101' });
		await Promise.all([run(a), run(b), run(c)]);
		expect(a.calls[0].headers['Idempotency-Key']).toBe(b.calls[0].headers['Idempotency-Key']);
		expect(a.calls[0].headers['Idempotency-Key']).not.toBe(c.calls[0].headers['Idempotency-Key']);
	});

	it('Humanize: reads the text once when a replayed key answers with a finished run', async () => {
		const router: Router = (c) =>
			c.method === 'POST' ? { statusCode: 200, body: { ...jobSucceeded, output: undefined } } : { statusCode: 200, body: jobSucceeded };
		const ctx = fakeContext({ params: humanizeParams, router });
		const [out] = await run(ctx);
		expect(out[0].json.output).toBeTruthy();
		expect(ctx.calls.map((c) => c.method)).toEqual(['POST', 'GET']);
	});

	it('Humanize without waiting returns the queued run at once', async () => {
		const router: Router = () => ({ statusCode: 202, body: jobQueued });
		const ctx = fakeContext({
			params: { ...humanizeParams, waitForResult: false, options: { callbackUrl: 'https://n8n.example.com/webhook-waiting/1' } },
			router,
		});
		const [out] = await run(ctx);
		expect(out[0].json.status).toBe('queued');
		expect(ctx.calls).toHaveLength(1);
		expect(ctx.calls[0].body).toEqual({ text: 'An AI draft that needs work.', callback_url: 'https://n8n.example.com/webhook-waiting/1' });
	});

	it('Humanize sends format, spelling, metadata and an idempotency key override', async () => {
		const router: Router = () => ({ statusCode: 202, body: jobQueued });
		const ctx = fakeContext({
			params: {
				...humanizeParams,
				waitForResult: false,
				options: {
					format: 'markdown',
					spelling: 'gb',
					idempotencyKey: 'my-own-key-0001',
					metadata: { values: [{ key: 'post', value: '42' }, { key: '', value: 'ignored' }] },
				},
			},
			router,
		});
		await run(ctx);
		expect(ctx.calls[0].body).toEqual({ text: humanizeParams.text, format: 'markdown', spelling: 'gb', metadata: { post: '42' } });
		expect(ctx.calls[0].headers['Idempotency-Key']).toBe('my-own-key-0001');
	});

	it('Humanize for SEO sends the keyword block', async () => {
		const router: Router = () => ({ statusCode: 202, body: jobQueued });
		const ctx = fakeContext({
			params: {
				...humanizeParams,
				operation: 'humanizeSeo',
				waitForResult: false,
				keyword: 'trail running shoes',
				options: { location: 'Denver', secondaryKeywords: 'best trail shoes, , trail shoe guide' },
			},
			router,
		});
		await run(ctx);
		expect(ctx.calls[0].body).toEqual({
			text: humanizeParams.text,
			seo: { keyword: 'trail running shoes', location: 'Denver', keywords: ['best trail shoes', 'trail shoe guide'] },
		});
	});

	it('Humanize for SEO refuses more than 19 secondary keywords before calling the API', async () => {
		const ctx = fakeContext({
			params: {
				...humanizeParams,
				operation: 'humanizeSeo',
				keyword: 'k1',
				options: { secondaryKeywords: Array.from({ length: 20 }, (_, i) => `keyword ${i}`).join(',') },
			},
			router: () => ({ statusCode: 202, body: jobQueued }),
		});
		await expect(run(ctx)).rejects.toThrow('at most 19');
		expect(ctx.calls).toHaveLength(0);
	});

	it('Check for AI waits on the detection and returns both scores', async () => {
		let polls = 0;
		const router: Router = (c) =>
			c.method === 'POST'
				? { statusCode: 202, body: detectionProcessing }
				: { statusCode: 200, body: ++polls < 2 ? detectionProcessing : detectionSucceeded };
		const ctx = fakeContext({
			params: { resource: 'text', operation: 'checkAi', text: 'Some text to read.', waitForResult: true, checkOptions: {} },
			router,
		});
		const [out] = await run(ctx);
		expect(ctx.calls[0].url).toBe(`${BASE}/detect`);
		expect(ctx.calls[1].url).toBe(`${BASE}/detections/det_1`);
		expect((out[0].json.scores as Record<string, { score: number }>).standard.score).toBe(0.91);
	});

	it('a failed run stops the workflow with HumanBlend\'s own message', async () => {
		const router: Router = (c) => ({ statusCode: c.method === 'POST' ? 202 : 200, body: c.method === 'POST' ? jobQueued : jobFailed });
		const ctx = fakeContext({ params: humanizeParams, router });
		await expect(run(ctx)).rejects.toThrow('The run could not be completed.');
	});

	it('Continue On Fail returns the error as an item', async () => {
		const router: Router = () => ({ statusCode: 403, body: planRequired });
		const ctx = fakeContext({ params: humanizeParams, router, continueOnFail: true });
		const [out] = await run(ctx);
		expect(out[0].json.error).toBe('The API comes with every plan. Choose a plan to use it.');
	});

	it('plan_required shows the plans link', async () => {
		const router: Router = () => ({ statusCode: 403, body: planRequired });
		const ctx = fakeContext({ params: humanizeParams, router });
		const error = (await run(ctx).catch((e: unknown) => e)) as { message: string; description: string };
		expect(error.message).toBe('The API comes with every plan. Choose a plan to use it.');
		expect(error.description).toContain('https://app.humanblended.com/app/plans');
	});

	it('gives up with the run id after 10 minutes and leaves the run going', async () => {
		let clock = 0;
		const real = Date.now;
		Date.now = () => clock;
		const { sleep } = await import('n8n-workflow');
		vi.mocked(sleep).mockImplementation(async (ms: number) => void (clock += ms));
		try {
			const router: Router = (c) => ({ statusCode: c.method === 'POST' ? 202 : 200, body: { ...jobQueued, status: 'processing' } });
			const ctx = fakeContext({ params: humanizeParams, router });
			const error = (await run(ctx).catch((e: unknown) => e)) as { message: string; description: string };
			expect(error.message).toContain('still going after 10 minutes');
			expect(error.description).toContain('job_1');
			expect(clock).toBeLessThanOrEqual(10 * 60 * 1000);
			expect(clock).toBeGreaterThan(9 * 60 * 1000);
		} finally {
			Date.now = real;
			vi.mocked(sleep).mockImplementation(async () => undefined);
		}
	});

	it('retries a 429 after its Retry-After, with the same Idempotency-Key', async () => {
		let n = 0;
		const router: Router = (c) => {
			if (c.method === 'POST') {
				return n++ === 0
					? { statusCode: 429, headers: { 'retry-after': '2' }, body: { error: 'Too many runs at once.', code: 'concurrency_limit' } }
					: { statusCode: 202, body: jobQueued };
			}
			return { statusCode: 200, body: jobSucceeded };
		};
		const ctx = fakeContext({ params: humanizeParams, router });
		await run(ctx);
		const posts = ctx.calls.filter((c) => c.method === 'POST');
		expect(posts).toHaveLength(2);
		expect(posts[0].headers['Idempotency-Key']).toBe(posts[1].headers['Idempotency-Key']);
	});

	it('Get Run reads a job, and an AI check when asked', async () => {
		const router: Router = (c) => ({ statusCode: 200, body: c.url.includes('/detections/') ? detectionSucceeded : jobSucceeded });
		const job = fakeContext({ params: { resource: 'run', operation: 'get', runId: ' job_1 ', runType: 'jobs' }, router });
		const det = fakeContext({ params: { resource: 'run', operation: 'get', runId: 'det_1', runType: 'detections' }, router });
		const [a] = await run(job);
		const [b] = await run(det);
		expect(job.calls[0].url).toBe(`${BASE}/jobs/job_1`);
		expect(a[0].json.output).toBeTruthy();
		expect(det.calls[0].url).toBe(`${BASE}/detections/det_1`);
		expect(b[0].json.object).toBe('detection');
	});

	it('Get Account returns the account', async () => {
		const ctx = fakeContext({ params: { resource: 'account', operation: 'get' }, router: () => ({ statusCode: 200, body: account }) });
		const [out] = await run(ctx);
		expect(ctx.calls[0]).toMatchObject({ method: 'GET', url: `${BASE}/account` });
		expect(out[0].json.plan).toEqual(account.plan);
		expect(ctx.calls[0].headers['Idempotency-Key']).toBeUndefined();
	});
});
