import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import {
	CREDENTIAL_NAME,
	humanBlendRequest,
	idempotencyKeyFor,
	waitForResult,
} from './GenericFunctions';

const textOnly = { resource: ['text'] };

/** The options every run shares. `withHumanizeFields` adds the ones that only a humanize run takes. */
function runOptions(operations: string[], withHumanizeFields: boolean): INodeProperties {
	const fields: INodeProperties[] = [
		{
			displayName: 'Callback URL',
			name: 'callbackUrl',
			type: 'string',
			default: '',
			placeholder: '={{ $execution.resumeUrl }}',
			description:
				'HumanBlend sends one POST to this address when the run ends, so a Wait node can carry on. Use it with "Wait for the Result" turned off. It must be a public https address.',
		},
		{
			displayName: 'Format',
			name: 'format',
			type: 'options',
			options: [
				{ name: 'Plain Text', value: 'text' },
				{ name: 'Markdown', value: 'markdown', description: 'Keeps headings, links and lists' },
			],
			default: 'text',
		},
		{
			displayName: 'Idempotency Key',
			name: 'idempotencyKey',
			type: 'string',
			default: '',
			description:
				'Sending the same key again returns the first run instead of starting a second one. Leave empty and the node makes one from the execution, the node and the input.',
		},
	];
	if (withHumanizeFields) {
		fields.push(
			{
				displayName: 'Metadata',
				name: 'metadata',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				placeholder: 'Add Label',
				default: {},
				description: 'Up to 10 short labels that come back on the run, for your own tracking',
				options: [
					{
						name: 'values',
						displayName: 'Label',
						values: [
							{ displayName: 'Name', name: 'key', type: 'string', default: '' },
							{ displayName: 'Value', name: 'value', type: 'string', default: '' },
						],
					},
				],
			},
			{
				displayName: 'Spelling',
				name: 'spelling',
				type: 'options',
				options: [
					{ name: 'Auto', value: 'auto', description: 'Follow the spelling the text already uses' },
					{ name: 'British', value: 'gb' },
					{ name: 'US', value: 'us' },
				],
				default: 'auto',
			},
		);
	}
	return {
		displayName: 'Options',
		name: operations.includes('checkAi') ? 'checkOptions' : 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: { resource: ['text'], operation: operations } },
		options: fields.sort((a, b) => a.displayName.localeCompare(b.displayName)),
	};
}

export class HumanBlend implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'HumanBlend',
		name: 'humanBlend',
		icon: { light: 'file:humanblend.svg', dark: 'file:humanblend.dark.svg' },
		group: ['transform'],
		version: [1],
		subtitle: '={{ $parameter["operation"] }}',
		description:
			'Make AI-assisted drafts read naturally while keeping their facts, and read how AI-like a text looks',
		defaults: { name: 'HumanBlend' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: CREDENTIAL_NAME, required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Account', value: 'account' },
					{ name: 'Run', value: 'run' },
					{ name: 'Text', value: 'text' },
				],
				default: 'text',
			},

			// ---- Text ----
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: textOnly },
				options: [
					{
						name: 'Check for AI',
						value: 'checkAi',
						description: 'Read how AI-like a text looks, with both detectors (costs credits per word)',
						action: 'Check a text for AI',
					},
					{
						name: 'Humanize',
						value: 'humanize',
						description: 'Rewrite a text so it reads naturally, keeping its meaning',
						action: 'Humanize a text',
					},
					{
						name: 'Humanize for SEO',
						value: 'humanizeSeo',
						description: 'Humanize an article of at least 300 words around a target keyword',
						action: 'Humanize a text for SEO',
					},
				],
				default: 'humanize',
			},
			{
				displayName: 'Text',
				name: 'text',
				type: 'string',
				typeOptions: { rows: 8 },
				required: true,
				default: '',
				displayOptions: { show: textOnly },
				description: 'The text to work on',
			},
			{
				displayName: 'Keyword',
				name: 'keyword',
				type: 'string',
				required: true,
				default: '',
				displayOptions: { show: { resource: ['text'], operation: ['humanizeSeo'] } },
				description: 'The main keyword the article is written for',
			},
			{
				displayName: 'Location',
				name: 'location',
				type: 'string',
				default: '',
				placeholder: 'United States',
				displayOptions: { show: { resource: ['text'], operation: ['humanizeSeo'] } },
				description: 'The place the article is written for. Leave empty for the United States.',
			},
			{
				displayName: 'Secondary Keywords',
				name: 'secondaryKeywords',
				type: 'string',
				default: '',
				placeholder: 'running shoes, trail shoes',
				displayOptions: { show: { resource: ['text'], operation: ['humanizeSeo'] } },
				description: 'Up to 19 more keywords, separated by commas',
			},
			{
				displayName: 'Wait for the Result',
				name: 'waitForResult',
				type: 'boolean',
				default: true,
				displayOptions: { show: textOnly },
				description:
					'Whether to wait until the run has ended and return its result (up to 10 minutes). Turn off to get the run back at once, then use a Wait node with a callback URL or Get Run later.',
			},
			runOptions(['humanize', 'humanizeSeo'], true),
			runOptions(['checkAi'], false),

			// ---- Run ----
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['run'] } },
				options: [
					{
						name: 'Get',
						value: 'get',
						description: 'Get a run, with its text and scores once it has finished',
						action: 'Get a run',
					},
				],
				default: 'get',
			},
			{
				displayName: 'Run ID',
				name: 'runId',
				type: 'string',
				required: true,
				default: '',
				displayOptions: { show: { resource: ['run'], operation: ['get'] } },
				description: 'The ID that Humanize or Check for AI returned',
			},
			{
				displayName: 'Run Type',
				name: 'runType',
				type: 'options',
				displayOptions: { show: { resource: ['run'], operation: ['get'] } },
				options: [
					{ name: 'AI Check', value: 'detections' },
					{ name: 'Humanize Run', value: 'jobs' },
				],
				default: 'jobs',
			},

			// ---- Account ----
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['account'] } },
				options: [
					{
						name: 'Get',
						value: 'get',
						description: 'Get the plan, credits available, limits and this key’s scopes',
						action: 'Get the account',
					},
				],
				default: 'get',
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				let result: IDataObject;

				if (resource === 'account') {
					result = (await humanBlendRequest.call(this, 'GET', '/account')).body;
				} else if (resource === 'run') {
					const kind = this.getNodeParameter('runType', i) as 'jobs' | 'detections';
					const runId = (this.getNodeParameter('runId', i) as string).trim();
					if (!runId) throw new NodeOperationError(this.getNode(), 'Run ID is empty.', { itemIndex: i });
					result = (await humanBlendRequest.call(this, 'GET', `/${kind}/${encodeURIComponent(runId)}`)).body;
				} else {
					result = await runText.call(this, operation, i);
				}

				returnData.push({ json: result, pairedItem: { item: i } });
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}
		return [returnData];
	}
}

/** Humanize, Humanize for SEO and Check for AI: start the run, then wait for it unless asked not to. */
async function runText(this: IExecuteFunctions, operation: string, i: number): Promise<IDataObject> {
	const node = this.getNode();
	const text = this.getNodeParameter('text', i) as string;
	if (!text.trim()) throw new NodeOperationError(node, 'Text is empty.', { itemIndex: i });

	const wait = this.getNodeParameter('waitForResult', i, true) as boolean;
	const options = this.getNodeParameter(
		operation === 'checkAi' ? 'checkOptions' : 'options',
		i,
		{},
	) as IDataObject;

	const body: IDataObject = { text };
	if (options.format) body.format = options.format;
	if (options.callbackUrl) body.callback_url = options.callbackUrl;

	if (operation !== 'checkAi') {
		if (options.spelling) body.spelling = options.spelling;

		const labels = ((options.metadata as IDataObject | undefined)?.values ?? []) as IDataObject[];
		const metadata: IDataObject = {};
		for (const label of labels) if (label.key) metadata[String(label.key)] = String(label.value ?? '');
		if (Object.keys(metadata).length > 0) {
			if (Object.keys(metadata).length > 10) {
				throw new NodeOperationError(node, 'Metadata can have up to 10 labels.', { itemIndex: i });
			}
			body.metadata = metadata;
		}
	}

	if (operation === 'humanizeSeo') {
		const keyword = (this.getNodeParameter('keyword', i) as string).trim();
		if (!keyword) throw new NodeOperationError(node, 'Keyword is empty.', { itemIndex: i });
		const seo: IDataObject = { keyword };
		const location = (this.getNodeParameter('location', i, '') as string).trim();
		if (location) seo.location = location;
		const more = (this.getNodeParameter('secondaryKeywords', i, '') as string)
			.split(',')
			.map((k) => k.trim())
			.filter(Boolean);
		if (more.length > 19) {
			throw new NodeOperationError(node, 'Use at most 19 secondary keywords.', { itemIndex: i });
		}
		if (more.length > 0) seo.keywords = more;
		body.seo = seo;
	}

	const kind = operation === 'checkAi' ? 'detections' : 'jobs';
	const started = await humanBlendRequest.call(this, 'POST', operation === 'checkAi' ? '/detect' : '/humanize', {
		body,
		idempotencyKey: idempotencyKeyFor(this, body, options.idempotencyKey as string | undefined),
	});
	if (!wait) return started.body;
	return await waitForResult.call(this, kind, started, i);
}
