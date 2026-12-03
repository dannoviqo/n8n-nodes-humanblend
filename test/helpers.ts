import { vi } from 'vitest';
import type { IDataObject } from 'n8n-workflow';

export interface RecordedCall {
	method: string;
	url: string;
	body?: IDataObject;
	headers: Record<string, string>;
}
export interface FakeResponse {
	statusCode: number;
	headers?: Record<string, string>;
	body: unknown;
}
export type Router = (call: RecordedCall, calls: RecordedCall[]) => FakeResponse;

export const BASE = 'https://api.humanblended.com/v1';

/** A minimal stand-in for the context n8n gives a node: the API is answered by `router`, and every call is recorded. */
export function fakeContext(opts: {
	params?: Record<string, unknown>;
	router: Router;
	staticData?: IDataObject;
	executionId?: string;
	continueOnFail?: boolean;
	webhookUrl?: string;
	headers?: Record<string, string>;
	rawBody?: Buffer;
	body?: IDataObject;
	workflow?: { id: string; name: string };
}) {
	const calls: RecordedCall[] = [];
	const staticData = opts.staticData ?? {};
	const status = vi.fn().mockReturnThis();
	const json = vi.fn().mockReturnThis();
	const ctx = {
		calls,
		staticData,
		response: { status, json },
		getNode: () => ({ id: 'node-1', name: 'HumanBlend', type: 'n8n-nodes-humanblend.humanBlend', typeVersion: 1, position: [0, 0], parameters: {} }),
		getInputData: () => [{ json: {} }],
		getExecutionId: () => opts.executionId ?? 'exec-1',
		continueOnFail: () => opts.continueOnFail ?? false,
		getCredentials: async () => ({ apiKey: 'hb_test_key', baseUrl: BASE }),
		getNodeParameter: (name: string, indexOrDefault?: unknown, maybeDefault?: unknown) => {
			if (opts.params && name in opts.params) return opts.params[name];
			if (maybeDefault !== undefined) return maybeDefault;
			if (indexOrDefault !== undefined && typeof indexOrDefault !== 'number') return indexOrDefault;
			throw new Error(`parameter ${name} not set in the test`);
		},
		logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
		getWorkflowStaticData: () => staticData,
		getWorkflow: () => opts.workflow ?? { id: 'wf_1', name: 'Demo' },
		getNodeWebhookUrl: () => opts.webhookUrl ?? 'https://n8n.example.com/webhook/abc/webhook',
		getRequestObject: () => ({ rawBody: opts.rawBody }),
		getResponseObject: () => ({ status, json }),
		getBodyData: () => opts.body ?? {},
		getHeaderData: () => opts.headers ?? {},
		helpers: {
			returnJsonArray: (items: IDataObject[]) => items.map((json) => ({ json })),
			httpRequestWithAuthentication: async (_credential: string, request: Record<string, unknown>) => {
				const call: RecordedCall = {
					method: String(request.method),
					url: String(request.url),
					body: request.body as IDataObject | undefined,
					headers: (request.headers ?? {}) as Record<string, string>,
				};
				calls.push(call);
				const answer = opts.router(call, calls);
				return { statusCode: answer.statusCode, headers: answer.headers ?? {}, body: answer.body };
			},
		},
	};
	return ctx;
}
