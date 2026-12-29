import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class HumanBlendApi implements ICredentialType {
	name = 'humanBlendApi';

	displayName = 'HumanBlend API';

	icon = { light: 'file:humanblend.svg', dark: 'file:humanblend.dark.svg' } as const;

	documentationUrl = 'https://github.com/dannoviqo/n8n-nodes-humanblend#set-up';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'Create a key on the Developers page of your HumanBlend account (app.humanblended.com/app/developers). Give it the scopes the workflow needs: read, humanize, detect, and webhooks for the HumanBlend Trigger.',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://api.humanblended.com/v1',
			description: 'Leave as it is unless HumanBlend support gave you another address',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl}}',
			url: '/account',
			method: 'GET',
		},
	};
}
