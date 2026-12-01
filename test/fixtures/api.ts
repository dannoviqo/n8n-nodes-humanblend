// Responses shaped like api.humanblended.com/v1 (docs/developer-api/README.md and the shared contract, plan 31.11).
export const account = {
	object: 'account',
	id: 'acc_1',
	plan: { kind: 'subscription', code: 'pro', name: 'Pro' },
	credits: { available: 120000, held: 0 },
	seo_articles: 12,
	limits: { max_words_per_request: 20000, max_concurrent_runs: 5 },
	key: { id: 'key_1', scopes: ['read', 'humanize', 'detect', 'webhooks'], monthly_credit_cap: null, used_this_month: 0 },
};

export const jobQueued = {
	id: 'job_1',
	object: 'job',
	status: 'queued',
	mode: 'default',
	words: 12,
	credits_held: 12,
	credits_charged: null,
	created_at: '2026-12-01T10:00:00.000Z',
	finished_at: null,
	source: 'api',
	batch_id: null,
	metadata: null,
	scores: null,
	error: null,
	content_deleted: false,
	callback_url: null,
	warnings: [],
};

export const jobSucceeded = {
	...jobQueued,
	status: 'succeeded',
	credits_charged: 12,
	finished_at: '2026-12-01T10:00:30.000Z',
	scores: {
		standard: { score: 0.04, verdict: 'human', label: 'Reads as human', status: 'done' },
		strict: { score: 0.11, verdict: 'human', label: 'Reads as human', status: 'done' },
	},
	output: 'A rewritten text that reads naturally.',
	output_words: 6,
	format: 'text',
	spelling: { used: 'us', auto: true },
};

export const jobFailed = {
	...jobQueued,
	status: 'failed',
	credits_charged: 0,
	error: { code: 'engine_failed', message: 'The run could not be completed.' },
};

export const detectionProcessing = {
	id: 'det_1',
	object: 'detection',
	status: 'processing',
	words: 40,
	credits: 4,
	created_at: '2026-12-01T10:00:00.000Z',
	finished_at: null,
	scores: { standard: null, strict: null },
	error: null,
};

export const detectionSucceeded = {
	...detectionProcessing,
	status: 'succeeded',
	finished_at: '2026-12-01T10:00:05.000Z',
	scores: {
		standard: { score: 0.91, verdict: 'ai', label: 'Looks AI-written', status: 'done' },
		strict: { score: 0.88, verdict: 'ai', label: 'Looks AI-written', status: 'done' },
	},
};

export const planRequired = {
	error: 'The API comes with every plan. Choose a plan to use it.',
	code: 'plan_required',
	details: {
		plans_url: 'https://app.humanblended.com/app/plans',
		trial: { days: 3, credits: 3000 },
	},
	request_id: 'req_123',
};

export const webhookCreated = {
	id: 'wh_1',
	url: 'https://n8n.example.com/webhook/abc/webhook',
	events: ['job.succeeded'],
	enabled: true,
	disabled_reason: null,
	created_at: '2026-12-01T10:00:00.000Z',
	rotated_at: null,
	failing_since: null,
	source: 'n8n',
	label: 'n8n: Demo (wf_1)',
	secret: 'whsec_testsecret',
};
