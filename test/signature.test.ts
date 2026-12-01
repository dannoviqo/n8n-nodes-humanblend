import { createHmac } from 'crypto';
import { describe, expect, it } from 'vitest';
import { verifySignature } from '../nodes/HumanBlend/signature';

const secret = 'whsec_abc';
const body = '{"id":"evt_1","type":"job.succeeded","created_at":"2026-12-01T10:00:00Z","data":{"id":"job_1"}}';
const sign = (t: number, s = secret, b = body) => createHmac('sha256', s).update(`${t}.${b}`).digest('hex');
const now = 1_790_000_000;

describe('verifySignature', () => {
	it('accepts a correct signature', () => {
		expect(verifySignature(body, `t=${now},v1=${sign(now)}`, secret, now)).toBe(true);
	});
	it('accepts a Buffer body', () => {
		expect(verifySignature(Buffer.from(body), `t=${now},v1=${sign(now)}`, secret, now)).toBe(true);
	});
	it('accepts either signature during a secret rotation', () => {
		const old = sign(now, 'whsec_old');
		expect(verifySignature(body, `t=${now},v1=${old},v1=${sign(now)}`, secret, now)).toBe(true);
	});
	it('rejects a body that was changed', () => {
		expect(verifySignature(body + ' ', `t=${now},v1=${sign(now)}`, secret, now)).toBe(false);
	});
	it('rejects another secret', () => {
		expect(verifySignature(body, `t=${now},v1=${sign(now, 'whsec_other')}`, secret, now)).toBe(false);
	});
	it('rejects a timestamp older than 5 minutes, and one from the future', () => {
		expect(verifySignature(body, `t=${now - 301},v1=${sign(now - 301)}`, secret, now)).toBe(false);
		expect(verifySignature(body, `t=${now + 301},v1=${sign(now + 301)}`, secret, now)).toBe(false);
		expect(verifySignature(body, `t=${now - 299},v1=${sign(now - 299)}`, secret, now)).toBe(true);
	});
	it('rejects a timestamp that was edited after signing', () => {
		expect(verifySignature(body, `t=${now + 1},v1=${sign(now)}`, secret, now)).toBe(false);
	});
	it('fails closed on a missing or malformed header or an empty secret', () => {
		expect(verifySignature(body, undefined, secret, now)).toBe(false);
		expect(verifySignature(body, '', secret, now)).toBe(false);
		expect(verifySignature(body, 'garbage', secret, now)).toBe(false);
		expect(verifySignature(body, `t=${now}`, secret, now)).toBe(false);
		expect(verifySignature(body, `v1=${sign(now)}`, secret, now)).toBe(false);
		expect(verifySignature(body, `t=${now},v1=nothex`, secret, now)).toBe(false);
		expect(verifySignature(body, `t=${now},v1=${sign(now)}`, '', now)).toBe(false);
	});
});
