import { describe, expect, it, vi } from 'vitest';
import { describeApiError, pollUntilDone, type ApiResponse } from '../nodes/HumanBlend/GenericFunctions';
import { planRequired } from './fixtures/api';

const answer = (status: string, headers: ApiResponse['headers'] = {}): ApiResponse => ({
	status: 200,
	headers,
	body: { status },
});
const done = (b: { status?: unknown }) => b.status === 'succeeded';

describe('pollUntilDone', () => {
	it('returns at once when the first answer is final', async () => {
		const sleepFn = vi.fn();
		const fetchOnce = vi.fn();
		const r = await pollUntilDone(answer('succeeded'), fetchOnce, done, { sleepFn });
		expect(r?.body.status).toBe('succeeded');
		expect(fetchOnce).not.toHaveBeenCalled();
		expect(sleepFn).not.toHaveBeenCalled();
	});

	it('backs off from 3 s to 15 s and stops when the run ends', async () => {
		const pauses: number[] = [];
		const answers = ['processing', 'processing', 'processing', 'processing', 'processing', 'processing', 'succeeded'];
		let n = 0;
		const r = await pollUntilDone(answer('queued'), async () => answer(answers[n++]), done, {
			sleepFn: async (ms) => void pauses.push(ms),
			now: () => 0,
		});
		expect(r?.body.status).toBe('succeeded');
		expect(pauses).toEqual([3000, 5000, 8000, 12000, 15000, 15000, 15000]);
	});

	it('never polls faster than Retry-After (capped at 15 s)', async () => {
		const pauses: number[] = [];
		let n = 0;
		await pollUntilDone(
			answer('queued', { 'retry-after': '10' }),
			async () => (n++ ? answer('succeeded') : answer('processing', { 'retry-after': '99' })),
			done,
			{ sleepFn: async (ms) => void pauses.push(ms), now: () => 0 },
		);
		expect(pauses).toEqual([10000, 15000]);
	});

	it('gives up with null after the time limit', async () => {
		let clock = 0;
		const r = await pollUntilDone(answer('queued'), async () => answer('processing'), done, {
			timeoutMs: 60_000,
			sleepFn: async (ms) => void (clock += ms),
			now: () => clock,
		});
		expect(r).toBeNull();
		expect(clock).toBeLessThanOrEqual(60_000);
	});
});

describe('describeApiError', () => {
	it('shows plan_required with the plans link and the trial', () => {
		const e = describeApiError(403, planRequired);
		expect(e.message).toBe('The API comes with every plan. Choose a plan to use it.');
		expect(e.description).toContain('https://app.humanblended.com/app/plans');
		expect(e.description).toContain('3000 credits for 3 days');
		expect(e.description).toContain('Request id: req_123');
	});
	it('shows plan_required when the trial has no credit figure or is null', () => {
		const withNull = describeApiError(403, { ...planRequired, details: { plans_url: 'https://x/y', trial: { days: 3, credits: null } } });
		expect(withNull.description).toContain('trial credits for 3 days');
		const noTrial = describeApiError(403, { ...planRequired, details: { plans_url: 'https://x/y', trial: null } });
		expect(noTrial.description).not.toContain('card trial');
		expect(noTrial.description).toContain('https://x/y');
	});
	it('explains the webhook endpoint limit', () => {
		const e = describeApiError(409, { error: 'Too many endpoints.', code: 'endpoint_limit', details: { limit: 50 } });
		expect(e.description).toContain('already has 50 webhook endpoints');
	});
	it('explains insufficient_credits with the shortfall', () => {
		const e = describeApiError(402, {
			error: 'Not enough credits.',
			code: 'insufficient_credits',
			details: { needed: 500, available: 120, short_by: 380 },
		});
		expect(e.description).toContain('needs 500 credits');
		expect(e.description).toContain('short by 380');
	});
	it('falls back to a plain sentence for an answer without a body', () => {
		expect(describeApiError(502, {}).message).toBe('HumanBlend answered with status 502.');
	});
});
