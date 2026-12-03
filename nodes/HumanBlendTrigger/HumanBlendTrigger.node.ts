import type {
	IDataObject,
	JsonObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes } from 'n8n-workflow';

import { CREDENTIAL_NAME, humanBlendRequest } from '../HumanBlend/GenericFunctions';
import { verifySignature } from '../HumanBlend/signature';

const sameUrl = (a: string, b: string): boolean => {
	try {
		return new URL(a).toString() === new URL(b).toString();
	} catch {
		return a === b;
	}
};

const sameEvents = (a: unknown, b: string[]): boolean =>
	Array.isArray(a) && [...a].sort().join(',') === [...b].sort().join(',');

export class HumanBlendTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'HumanBlend Trigger',
		name: 'humanBlendTrigger',
		icon: { light: 'file:humanblend.svg', dark: 'file:humanblend.dark.svg' },
		group: ['trigger'],
		version: [1],
		subtitle: '={{ $parameter["events"].join(", ") }}',
		description: 'Starts a workflow when a HumanBlend run, AI check or batch ends',
		defaults: { name: 'HumanBlend Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: CREDENTIAL_NAME, required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName:
					'The API key needs the "webhooks" scope. When the workflow is activated, the trigger adds a webhook endpoint to your HumanBlend account, and removes it when the workflow is deactivated.',
				name: 'notice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				options: [
					{ name: 'AI Check Finished', value: 'detection.completed' },
					{ name: 'Batch Finished', value: 'batch.completed' },
					{ name: 'Credits Running Low', value: 'credits.low' },
					{ name: 'Run Cancelled', value: 'job.cancelled' },
					{ name: 'Run Failed', value: 'job.failed' },
					{ name: 'Run Finished', value: 'job.succeeded' },
				],
				default: ['job.succeeded'],
				description: 'The events that start the workflow',
			},
			{
				displayName: 'Include the Result Text',
				name: 'includeText',
				type: 'boolean',
				default: true,
				description:
					'Whether to add the text of a finished run to the event. HumanBlend does not send text in a webhook, so the trigger reads it with your key.',
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				const url = this.getNodeWebhookUrl('default') as string;
				const events = this.getNodeParameter('events') as string[];

				const list = (await humanBlendRequest.call(this, 'GET', '/webhooks')).body.data as IDataObject[];
				const mine = list.find((e) => e.id === data.webhookId);
				if (
					mine &&
					data.secret &&
					mine.enabled !== false &&
					typeof mine.url === 'string' &&
					sameUrl(mine.url, url) &&
					sameEvents(mine.events, events)
				) {
					return true;
				}

				// An endpoint that is ours but unusable (no secret kept, other events, or another address) would keep
				// sending to this workflow, so it goes before create() adds a fresh one.
				for (const endpoint of list) {
					const stale =
						endpoint.id === data.webhookId ||
						(typeof endpoint.url === 'string' && sameUrl(endpoint.url, url));
					if (stale) {
						await humanBlendRequest.call(this, 'DELETE', `/webhooks/${String(endpoint.id)}`);
					}
				}
				delete data.webhookId;
				delete data.secret;
				return false;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				const workflow = this.getWorkflow();
				const label = `n8n: ${workflow.name ?? 'workflow'} (${workflow.id ?? 'no id'})`.slice(0, 100);

				const created = await humanBlendRequest.call(this, 'POST', '/webhooks', {
					body: {
						url: this.getNodeWebhookUrl('default') as string,
						events: this.getNodeParameter('events') as string[],
						source: 'n8n',
						label,
					},
				});
				data.webhookId = created.body.id as string;
				data.secret = created.body.secret as string;
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				const id = data.webhookId as string | undefined;
				if (!id) {
					delete data.secret;
					return true;
				}
				try {
					await humanBlendRequest.call(this, 'DELETE', `/webhooks/${encodeURIComponent(id)}`);
				} catch (error) {
					// Already gone is what we wanted. Anything else (401, 403, 5xx, network) is reported to n8n, and the
					// id and secret are kept so the endpoint can still be removed on the next deactivation or activation.
					const httpCode = (error as { httpCode?: string }).httpCode;
					if (httpCode !== '404') {
						this.logger.warn(`HumanBlend: could not remove webhook endpoint ${id}`, { error });
						throw new NodeApiError(this.getNode(), error as JsonObject, {
							message: `Could not remove the HumanBlend webhook endpoint ${id}. It is kept and removed on the next try.`,
							description: (error as { description?: string; message?: string }).description ?? (error as Error).message,
							...(httpCode ? { httpCode } : {}),
						});
					}
				}
				delete data.webhookId;
				delete data.secret;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const request = this.getRequestObject();
		const response = this.getResponseObject();
		const data = this.getWorkflowStaticData('node');

		const raw = request.rawBody ?? Buffer.from(JSON.stringify(this.getBodyData()));
		const header = this.getHeaderData()['humanblend-signature'];

		if (!verifySignature(raw, header, String(data.secret ?? ''))) {
			response.status(401).json({ error: 'Invalid signature' });
			return { noWebhookResponse: true };
		}

		const event = this.getBodyData();
		const payload = event.data as IDataObject | undefined;

		if (
			event.type === 'job.succeeded' &&
			payload &&
			typeof payload.id === 'string' &&
			(this.getNodeParameter('includeText', true) as boolean)
		) {
			const job = (await humanBlendRequest.call(this, 'GET', `/jobs/${encodeURIComponent(payload.id)}`)).body;
			event.data = { ...payload, ...job };
		}

		return { workflowData: [this.helpers.returnJsonArray([event])] };
	}
}
