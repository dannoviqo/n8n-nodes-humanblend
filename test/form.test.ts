import { describe, expect, it } from 'vitest';
import type { INodeProperties } from 'n8n-workflow';

import { HumanBlend } from '../nodes/HumanBlend/HumanBlend.node';
import { HumanBlendTrigger } from '../nodes/HumanBlendTrigger/HumanBlendTrigger.node';

/** n8n's review rules for the form (UX guidelines): checked here so a new field cannot fail the review again. */
const TOP_LEVEL_OPTIONAL = new Set(['waitForResult', 'simplify', 'returnAll', 'limit', 'includeText']);
const nodes = [new HumanBlend(), new HumanBlendTrigger()];
const every = (list: INodeProperties[]): INodeProperties[] =>
	list.flatMap((p) => [p, ...(p.type === 'collection' ? every(p.options as INodeProperties[]) : [])]);

describe('the node forms follow the review rules of n8n', () => {
	it('an optional field is in a collection, not at the top level', () => {
		const loose = nodes.flatMap((n) =>
			n.description.properties
				.filter((p) => !p.required && !['collection', 'notice', 'options'].includes(p.type))
				.filter((p) => !TOP_LEVEL_OPTIONAL.has(p.name))
				.map((p) => p.name),
		);
		expect(loose).toEqual([]);
	});

	it('a notice carries no key, scope or plan requirement', () => {
		for (const n of nodes) {
			for (const p of n.description.properties.filter((x) => x.type === 'notice')) {
				expect(p.displayName).not.toMatch(/scope|api key|plan\b/i);
			}
		}
	});

	it('an example in a text field starts with "e.g."', () => {
		const odd = nodes
			.flatMap((n) => every(n.description.properties))
			.filter((p) => p.type === 'string' && p.placeholder && !p.placeholder.startsWith('='))
			.filter((p) => !p.placeholder!.startsWith('e.g. '))
			.map((p) => p.name);
		expect(odd).toEqual([]);
	});
});
