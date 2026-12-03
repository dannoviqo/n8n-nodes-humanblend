import { createHmac } from 'crypto';
import { describe, expect, it } from 'vitest';
import { HumanBlendTrigger } from '../nodes/HumanBlendTrigger/HumanBlendTrigger.node';
import { jobSucceeded, webhookCreated } from './fixtures/api';
import { BASE, fakeContext, type Router } from './helpers';

const trigger = new HumanBlendTrigger();
const hooks = trigger.webhookMethods.default;
const URL_ = 'https://n8n.example.com/webhook/abc/webhook';

describe('HumanBlend Trigger: activate and deactivate', () => {
	it('create registers the endpoint with source n8n and a label, and keeps the secret', async () => {
		const router: Router = () => ({ statusCode: 201, body: webhookCreated });
		const ctx = fakeContext({ params: { events: ['job.succeeded', 'job.failed'] }, router, workflow: { id: 'wf_9', name: 'Humanize drafts' } });
		expect(await hooks.create.call(ctx as never)).toBe(true);
		expect(ctx.calls[0]).toMatchObject({ method: 'POST', url: `${BASE}/webhooks` });
		expect(ctx.calls[0].body).toEqual({ url: URL_, events: ['job.succeeded', 'job.failed'], source: 'n8n', label: 'n8n: Humanize drafts (wf_9)' });
		expect(ctx.calls[0].headers['Idempotency-Key']).toBeTruthy();
		expect(ctx.staticData).toEqual({ webhookId: 'wh_1', secret: 'whsec_testsecret' });
	});

	it('create keeps the label within 100 characters', async () => {
		const router: Router = () => ({ statusCode: 201, body: webhookCreated });
		const ctx = fakeContext({ params: { events: ['job.succeeded'] }, router, workflow: { id: 'wf_9', name: 'x'.repeat(300) } });
		await hooks.create.call(ctx as never);
		expect((ctx.calls[0].body!.label as string).length).toBe(100);
	});

	it('checkExists is true when our endpoint is listed with the same address and events', async () => {
		const router: Router = () => ({ statusCode: 200, body: { object: 'list', data: [webhookCreated] } });
		const ctx = fakeContext({ params: { events: ['job.succeeded'] }, router, staticData: { webhookId: 'wh_1', secret: 'whsec_testsecret' } });
		expect(await hooks.checkExists.call(ctx as never)).toBe(true);
		expect(ctx.calls).toHaveLength(1);
	});

	it('checkExists removes a leftover endpoint whose secret was lost, then says false', async () => {
		const router: Router = (c) => (c.method === 'GET' ? { statusCode: 200, body: { object: 'list', data: [webhookCreated] } } : { statusCode: 204, body: '' });
		const ctx = fakeContext({ params: { events: ['job.succeeded'] }, router, staticData: {} });
		expect(await hooks.checkExists.call(ctx as never)).toBe(false);
		expect(ctx.calls.map((c) => `${c.method} ${c.url}`)).toEqual([`GET ${BASE}/webhooks`, `DELETE ${BASE}/webhooks/wh_1`]);
	});

	it('checkExists replaces an endpoint whose events changed', async () => {
		const router: Router = (c) => (c.method === 'GET' ? { statusCode: 200, body: { object: 'list', data: [webhookCreated] } } : { statusCode: 204, body: '' });
		const ctx = fakeContext({ params: { events: ['job.failed'] }, router, staticData: { webhookId: 'wh_1', secret: 's' } });
		expect(await hooks.checkExists.call(ctx as never)).toBe(false);
		expect(ctx.calls[1].method).toBe('DELETE');
		expect(ctx.staticData).toEqual({});
	});

	it('checkExists leaves other endpoints alone', async () => {
		const other = { ...webhookCreated, id: 'wh_other', url: 'https://example.com/hook' };
		const router: Router = () => ({ statusCode: 200, body: { object: 'list', data: [other] } });
		const ctx = fakeContext({ params: { events: ['job.succeeded'] }, router, staticData: {} });
		expect(await hooks.checkExists.call(ctx as never)).toBe(false);
		expect(ctx.calls).toHaveLength(1);
	});

	it('delete removes the endpoint and the kept secret', async () => {
		const router: Router = () => ({ statusCode: 204, body: '' });
		const ctx = fakeContext({ params: {}, router, staticData: { webhookId: 'wh_1', secret: 's' } });
		expect(await hooks.delete.call(ctx as never)).toBe(true);
		expect(ctx.calls[0]).toMatchObject({ method: 'DELETE', url: `${BASE}/webhooks/wh_1` });
		expect(ctx.staticData).toEqual({});
	});

	it('delete treats an endpoint that is already gone as done', async () => {
		const router: Router = () => ({ statusCode: 404, body: { error: 'Not found.', code: 'not_found' } });
		const ctx = fakeContext({ params: {}, router, staticData: { webhookId: 'wh_1', secret: 's' } });
		expect(await hooks.delete.call(ctx as never)).toBe(true);
		expect(ctx.staticData).toEqual({});
	});

	it.each([401, 403, 500])('delete reports a %i and keeps the id and secret for a later retry', async (statusCode) => {
		const router: Router = () => ({ statusCode, body: { error: 'Nope.', code: 'nope' } });
		const ctx = fakeContext({ params: {}, router, staticData: { webhookId: 'wh_1', secret: 's' } });
		await expect(hooks.delete.call(ctx as never)).rejects.toMatchObject({ httpCode: String(statusCode) });
		expect(ctx.staticData).toEqual({ webhookId: 'wh_1', secret: 's' });
	});

	it('delete reports a network failure and keeps the id and secret', async () => {
		const router: Router = () => { throw new Error('socket hang up'); };
		const ctx = fakeContext({ params: {}, router, staticData: { webhookId: 'wh_1', secret: 's' } });
		await expect(hooks.delete.call(ctx as never)).rejects.toThrow('Could not remove the HumanBlend webhook endpoint wh_1');
		expect(ctx.staticData).toEqual({ webhookId: 'wh_1', secret: 's' });
	});

	it('delete with no endpoint kept makes no call', async () => {
		const router: Router = () => ({ statusCode: 204, body: '' });
		const ctx = fakeContext({ params: {}, router, staticData: { secret: 's' } });
		expect(await hooks.delete.call(ctx as never)).toBe(true);
		expect(ctx.calls).toHaveLength(0);
		expect(ctx.staticData).toEqual({});
	});
});

describe('HumanBlend Trigger: incoming calls', () => {
	const secret = 'whsec_testsecret';
	const event = { id: 'evt_1', type: 'job.succeeded', created_at: '2026-12-01T10:00:30Z', data: { id: 'job_1', object: 'job', status: 'succeeded' } };
	const raw = JSON.stringify(event);
	const sign = (t: number, body = raw) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
	const nowS = () => Math.floor(Date.now() / 1000);

	const call = (over: { header?: string; includeText?: boolean; raw?: string } = {}) => {
		const router: Router = () => ({ statusCode: 200, body: jobSucceeded });
		const body = over.raw ?? raw;
		const ctx = fakeContext({
			params: { includeText: over.includeText ?? true },
			router,
			staticData: { webhookId: 'wh_1', secret },
			headers: over.header === undefined ? { 'humanblend-signature': sign(nowS()) } : { 'humanblend-signature': over.header },
			rawBody: Buffer.from(body),
			body: JSON.parse(body),
		});
		return { ctx, result: trigger.webhook.call(ctx as never) };
	};

	it('passes a correctly signed event on, with the run\'s text added', async () => {
		const { ctx, result } = call();
		const out = await result;
		expect(out.workflowData![0][0].json).toMatchObject({ id: 'evt_1', type: 'job.succeeded' });
		expect((out.workflowData![0][0].json.data as { output: string }).output).toBe('A rewritten text that reads naturally.');
		expect(ctx.calls[0].url).toBe(`${BASE}/jobs/job_1`);
	});

	it('leaves the text out when asked to', async () => {
		const { ctx, result } = call({ includeText: false });
		const out = await result;
		expect((out.workflowData![0][0].json.data as { output?: string }).output).toBeUndefined();
		expect(ctx.calls).toHaveLength(0);
	});

	it('rejects a wrong signature with 401 and starts nothing', async () => {
		const { ctx, result } = call({ header: `t=${nowS()},v1=${'0'.repeat(64)}` });
		const out = await result;
		expect(out.workflowData).toBeUndefined();
		expect(out.noWebhookResponse).toBe(true);
		expect(ctx.response.status).toHaveBeenCalledWith(401);
		expect(ctx.calls).toHaveLength(0);
	});

	it('rejects a body that was changed after signing', async () => {
		const tampered = raw.replace('job_1', 'job_2');
		const { ctx, result } = call({ raw: tampered, header: sign(nowS(), raw) });
		const out = await result;
		expect(out.workflowData).toBeUndefined();
		expect(ctx.response.status).toHaveBeenCalledWith(401);
	});

	it('rejects an old signature (replay)', async () => {
		const { ctx, result } = call({ header: sign(nowS() - 600) });
		const out = await result;
		expect(out.workflowData).toBeUndefined();
		expect(ctx.response.status).toHaveBeenCalledWith(401);
	});

	it('rejects everything when no secret is kept', async () => {
		const ctx = fakeContext({
			params: { includeText: true },
			router: () => ({ statusCode: 200, body: {} }),
			staticData: {},
			headers: { 'humanblend-signature': sign(nowS()) },
			rawBody: Buffer.from(raw),
			body: event,
		});
		const out = await trigger.webhook.call(ctx as never);
		expect(out.workflowData).toBeUndefined();
	});

	it('passes other events (credits.low) on without a lookup', async () => {
		const low = JSON.stringify({ id: 'evt_2', type: 'credits.low', created_at: '2026-12-01T10:00:30Z', data: { available: 100 } });
		const ctx = fakeContext({
			params: { includeText: true },
			router: () => ({ statusCode: 200, body: {} }),
			staticData: { webhookId: 'wh_1', secret },
			headers: { 'humanblend-signature': sign(nowS(), low) },
			rawBody: Buffer.from(low),
			body: JSON.parse(low),
		});
		const out = await trigger.webhook.call(ctx as never);
		expect(out.workflowData![0][0].json.type).toBe('credits.low');
		expect(ctx.calls).toHaveLength(0);
	});
});
