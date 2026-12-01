import { createHash, randomUUID } from 'crypto';
import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	INode,
	IWebhookFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError, sleep } from 'n8n-workflow';

export const CREDENTIAL_NAME = 'humanBlendApi';
export const DEFAULT_BASE_URL = 'https://api.humanblended.com/v1';

/** How long a node waits for a run before it gives up (the run itself carries on). */
export const MAX_WAIT_MS = 10 * 60 * 1000;
/** Pauses between polls: they grow from 3 s to 15 s. */
const BACKOFF_MS = [3000, 5000, 8000, 12000, 15000];
const RETRY_AFTER_CAP_S = 15;
const MAX_RATE_LIMIT_RETRIES = 3;

export type ApiContext = IExecuteFunctions | IHookFunctions | IWebhookFunctions;

export interface ApiResponse {
	status: number;
	headers: Record<string, string | string[] | undefined>;
	body: IDataObject;
}

export interface RequestOptions {
	body?: IDataObject;
	qs?: IDataObject;
	idempotencyKey?: string;
}

const FINAL_JOB_STATUSES = ['succeeded', 'failed', 'cancelled', 'expired'];
const FINAL_DETECTION_STATUSES = ['succeeded', 'failed'];

export const isFinalStatus = (kind: 'jobs' | 'detections', status: unknown): boolean =>
	(kind === 'jobs' ? FINAL_JOB_STATUSES : FINAL_DETECTION_STATUSES).includes(String(status));

const isObject = (value: unknown): value is IDataObject =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const headerValue = (headers: ApiResponse['headers'], name: string): string | undefined => {
	const raw = headers[name.toLowerCase()];
	return Array.isArray(raw) ? raw[0] : raw;
};

/** The error the user sees: HumanBlend's own sentence first, then what to do about it. */
export function describeApiError(status: number, body: IDataObject): { message: string; description: string } {
	const code = typeof body.code === 'string' ? body.code : '';
	const details = isObject(body.details) ? body.details : {};
	const message =
		typeof body.error === 'string' && body.error ? body.error : `HumanBlend answered with status ${status}.`;
	const lines: string[] = [];

	switch (code) {
		case 'plan_required': {
			if (typeof details.plans_url === 'string') lines.push(`Choose a plan here: ${details.plans_url}`);
			if (isObject(details.trial)) {
				const credits = details.trial.credits === null ? 'trial credits' : `${String(details.trial.credits)} credits`;
				lines.push(`A card trial is available: ${credits} for ${String(details.trial.days)} days.`);
			}
			break;
		}
		case 'insufficient_credits':
			lines.push(
				`This needs ${String(details.needed)} credits and the account has ${String(details.available)} (short by ${String(details.short_by)}). Add credits or change plan in HumanBlend.`,
			);
			break;
		case 'endpoint_limit':
			lines.push(
				`The account already has ${String(details.limit)} webhook endpoints. Delete unused ones on the Developers page, or deactivate workflows that no longer need them.`,
			);
			break;
		case 'key_cap_reached':
			lines.push('This API key has used its monthly credit cap. Raise the cap on the Developers page.');
			break;
		case 'insufficient_scope':
			lines.push(
				`This API key does not have the "${String(details.required)}" scope. Create a key with it on the Developers page.`,
			);
			break;
		case 'missing_api_key':
		case 'invalid_api_key':
			lines.push('Check the API key in your HumanBlend API credential. It may be revoked or expired.');
			break;
		case 'rate_limited':
		case 'concurrency_limit':
			lines.push('Too many requests or runs at once. Wait a moment, or add a Wait node between items.');
			break;
		default:
			break;
	}
	if (code) lines.push(`Code: ${code}`);
	if (typeof body.request_id === 'string') lines.push(`Request id: ${body.request_id}`);
	return { message, description: lines.join('\n') };
}

/** One call to the HumanBlend API. Retries a 429 after its Retry-After; turns other errors into a NodeApiError. */
export async function humanBlendRequest(
	this: ApiContext,
	method: IHttpRequestMethods,
	path: string,
	options: RequestOptions = {},
): Promise<ApiResponse> {
	const credentials = await this.getCredentials(CREDENTIAL_NAME);
	const baseUrl = String(credentials.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');

	const request: IHttpRequestOptions = {
		method,
		url: `${baseUrl}${path}`,
		json: true,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
		headers: { Accept: 'application/json' },
	};
	if (options.qs) request.qs = options.qs;
	if (options.body) request.body = options.body;
	if (method === 'POST') request.headers!['Idempotency-Key'] = options.idempotencyKey ?? randomUUID();

	for (let attempt = 0; ; attempt++) {
		const response = (await this.helpers.httpRequestWithAuthentication.call(
			this,
			CREDENTIAL_NAME,
			request,
		)) as { statusCode: number; headers: ApiResponse['headers']; body: unknown };

		const status = response.statusCode;
		const body = isObject(response.body) ? response.body : {};

		if (status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
			const wait = Number(headerValue(response.headers, 'retry-after')) || 5;
			await sleep(Math.min(Math.max(wait, 1), 30) * 1000);
			continue;
		}
		if (status >= 400) {
			const { message, description } = describeApiError(status, body);
			throw new NodeApiError(this.getNode(), body as JsonObject, {
				message,
				description,
				httpCode: String(status),
			});
		}
		return { status, headers: response.headers, body };
	}
}

export interface PollOptions {
	timeoutMs?: number;
	sleepFn?: (ms: number) => Promise<void>;
	now?: () => number;
}

/**
 * Starting from `first` (the answer to the call that began the run), asks `fetchOnce` until `isDone` says the run has
 * ended. Pauses between asks, 3 s growing to 15 s and never shorter than HumanBlend's Retry-After (up to 15 s).
 * Resolves to the last answer, or null when the time ran out.
 */
export async function pollUntilDone(
	first: ApiResponse,
	fetchOnce: () => Promise<ApiResponse>,
	isDone: (body: IDataObject) => boolean,
	options: PollOptions = {},
): Promise<ApiResponse | null> {
	const timeoutMs = options.timeoutMs ?? MAX_WAIT_MS;
	const pause = options.sleepFn ?? sleep;
	const now = options.now ?? Date.now;
	const start = now();

	let response = first;
	for (let round = 0; ; round++) {
		if (isDone(response.body)) return response;

		const retryAfter = Math.min(Number(headerValue(response.headers, 'retry-after')) || 0, RETRY_AFTER_CAP_S);
		const delay = Math.max(BACKOFF_MS[Math.min(round, BACKOFF_MS.length - 1)], retryAfter * 1000);
		if (now() - start + delay > timeoutMs) return null;
		await pause(delay);
		response = await fetchOnce();
	}
}

/** The final answer for a job or an AI check, waiting for it when it has not ended yet. */
export async function waitForResult(
	this: ApiContext,
	kind: 'jobs' | 'detections',
	started: ApiResponse,
	itemIndex: number,
	poll: PollOptions = {},
): Promise<IDataObject> {
	const id = String(started.body.id);
	const node = this.getNode();
	const done = (body: IDataObject) => isFinalStatus(kind, body.status);
	const fetchOnce = () => humanBlendRequest.call(this, 'GET', `/${kind}/${encodeURIComponent(id)}`);

	let finished: ApiResponse | null;
	if (done(started.body)) {
		// A job's answer to POST has no text: read it once more. An AI check's answer is already complete.
		finished = kind === 'jobs' ? await fetchOnce() : started;
	} else {
		finished = await pollUntilDone(started, fetchOnce, done, poll);
	}
	if (!finished) {
		throw new NodeOperationError(node, 'The run is still going after 10 minutes.', {
			itemIndex,
			description: `It was not cancelled. Fetch it later with Get Run and the id ${id}, or turn off "Wait for the Result" and use a Wait node with the callback URL (see the README).`,
		});
	}
	return ensureSucceeded(node, finished.body, itemIndex);
}

/** Throws for a run that failed, was cancelled or expired; otherwise returns it. */
export function ensureSucceeded(node: INode, body: IDataObject, itemIndex: number): IDataObject {
	if (body.status === 'succeeded') return body;
	const error = isObject(body.error) ? body.error : {};
	const reason = typeof error.message === 'string' && error.message ? error.message : `The run ${String(body.status)}.`;
	throw new NodeOperationError(node, reason, {
		itemIndex,
		description: [
			`Status: ${String(body.status)}`,
			typeof error.code === 'string' ? `Code: ${error.code}` : '',
			`Run id: ${String(body.id)}`,
		]
			.filter(Boolean)
			.join('\n'),
	});
}

/**
 * A key that is the same for a retry of the same step on the same input, and new for a new execution, so n8n's
 * "Retry On Fail" can never start a second paid run.
 */
export function idempotencyKeyFor(
	ctx: Pick<IExecuteFunctions, 'getExecutionId' | 'getNode'>,
	body: IDataObject,
	override?: string,
): string {
	if (override) return override;
	const execution = ctx.getExecutionId() || randomUUID();
	const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 24);
	return `n8n-${execution}-${ctx.getNode().id}-${digest}`.slice(0, 255);
}
