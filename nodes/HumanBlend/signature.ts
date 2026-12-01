import { createHmac, timingSafeEqual } from 'crypto';

/** How far a signature's timestamp may be from now, in seconds (HumanBlend's own rule). */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

/**
 * Checks a `HumanBlend-Signature: t=<unix seconds>,v1=<hex>[,v1=<hex>]` header.
 *
 * The signature is HMAC-SHA256 of `<t>.<raw body>` with the endpoint's signing secret. A second `v1` appears for 24
 * hours after the secret is rotated, so any one of them matching is enough. Fails closed: a missing header, a missing
 * secret, a malformed value or a timestamp outside the tolerance all answer false.
 */
export function verifySignature(
	rawBody: string | Buffer,
	header: string | string[] | undefined,
	secret: string,
	nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
	const value = Array.isArray(header) ? header.join(',') : header;
	if (!value || !secret) return false;

	let timestamp = '';
	const candidates: string[] = [];
	for (const part of value.split(',')) {
		const index = part.indexOf('=');
		if (index < 0) continue;
		const key = part.slice(0, index).trim();
		const val = part.slice(index + 1).trim();
		if (key === 't') timestamp = val;
		else if (key === 'v1') candidates.push(val);
	}
	if (!/^\d{1,12}$/.test(timestamp) || candidates.length === 0) return false;
	if (Math.abs(nowSeconds - Number(timestamp)) > SIGNATURE_TOLERANCE_SECONDS) return false;

	const body = typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8');
	const expected = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest();

	let match = false;
	for (const candidate of candidates) {
		if (!/^[0-9a-f]{64}$/i.test(candidate)) continue;
		if (timingSafeEqual(Buffer.from(candidate, 'hex'), expected)) match = true;
	}
	return match;
}
