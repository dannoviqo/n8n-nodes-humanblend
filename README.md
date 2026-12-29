# n8n-nodes-humanblend

n8n nodes for [HumanBlend](https://humanblended.com), the tool content and SEO teams use to make AI-assisted drafts read naturally while keeping their facts.

- **HumanBlend** node: Humanize, Humanize for SEO, Check for AI, Get Run, Get Account.
- **HumanBlend Trigger** node: start a workflow when a run, an AI check or a batch ends, or when credits run low.

The nodes call the [HumanBlend API](https://humanblended.com/developers) with your own API key. Runs are charged to your plan's credits exactly as in the app.

## Install

**n8n Cloud and self-hosted, from the editor:** open **Settings, Community nodes, Install**, enter `n8n-nodes-humanblend`, accept the notice and install. On n8n Cloud the node shows in the nodes panel once n8n has verified it.

**Self-hosted, from the command line:**

```bash
cd ~/.n8n/nodes
npm install n8n-nodes-humanblend
```

Restart n8n afterwards. More in n8n's [community nodes guide](https://docs.n8n.io/integrations/community-nodes/installation/).

## Set up

You need a HumanBlend account on a plan (the API comes with every plan).

1. Open the Developers page in HumanBlend (app.humanblended.com/app/developers) and create an API key. Give it the scopes the workflow needs:
   - `read` for Get Run and Get Account (always).
   - `humanize` for Humanize and Humanize for SEO.
   - `detect` for Check for AI.
   - `webhooks` for the HumanBlend Trigger.
2. Copy the key. It is shown once.
3. In n8n, add a **HumanBlend API** credential and paste the key. Leave Base URL as it is. Save: n8n tests the key by calling `GET /v1/account`.

## HumanBlend node

| Resource | Operation | What it does |
|---|---|---|
| Text | **Humanize** | Rewrites a text so it reads naturally, keeping its meaning. |
| Text | **Humanize for SEO** | The same, around a target keyword. Location and up to 19 secondary keywords are under Options. Needs at least 300 words. |
| Text | **Check for AI** | Reads the text with both detectors and returns `scores.standard` and `scores.strict`. Costs credits per word. |
| Run | **Get** | Fetches a run (or an AI check) by its ID, with the text and scores once it has finished. |
| Account | **Get** | Your plan, credits available, limits and this key's scopes. Works on an account with no plan, and says so. |

Options on Humanize, Humanize for SEO and Check for AI: format (plain text or Markdown), spelling (not on Check for AI: auto, US or British), up to 10 metadata labels that come back on the run, an Idempotency Key and a Callback URL.

### Text length

Humanize and Check for AI need at least 40 words, and a run is limited by your plan (Pro: up to 2,000 words). Humanize for SEO needs at least 300 words. Too short or too long is reported with HumanBlend's own message.

### Wait for the result

A run takes from about 15 seconds to a few minutes. **Wait for the Result** is on by default: the node starts the run and polls `GET /v1/jobs/{id}` with a growing pause (3 seconds up to 15) for up to 10 minutes, then returns the finished run, text included. If the run is still going after 10 minutes the node stops with an error that carries the run ID, and the run is not cancelled: fetch it later with **Run, Get**.

With the option off, the node returns the queued run at once (its `id` and `status`). Use that with the Wait node below, or with the HumanBlend Trigger.

### Output

Humanize returns the run: `id`, `status`, `output` (the new text), `output_words`, `scores.standard` and `scores.strict` (how AI-like the result reads), `credits_held`, `credits_charged`, `spelling` and your `metadata`. Check for AI returns the check with both scores. Both are the API's own objects, see the [API reference](https://humanblended.com/developers).

### Long texts: the Wait node pattern

For long articles, or many items at once, do not keep the node waiting. Start the run with **Wait for the Result** off and the **Callback URL** set to `{{ $execution.resumeUrl }}`, then put a **Wait** node (Resume: On Webhook Call, method POST) after it. When the run ends HumanBlend sends one POST to that address and the workflow carries on. Then use **Run, Get** with `{{ $json.body.id }}` to read the finished text. Example 2 below is exactly this.

The callback carries no text and no scores. It only says "the run has ended" (`{ object, type, id, status }`), and you read the result with your own key. It can arrive up to about a minute after the run ends.

### Retries and double charges

Every Humanize and Check for AI call sends an `Idempotency-Key` built from the execution, the node and the input. n8n's **Retry On Fail** therefore returns the first run instead of starting (and paying for) a second one, while a new execution starts a new run. Set the Idempotency Key option to use your own.

### Errors

HumanBlend's own sentence is shown, with what to do about it:

- `plan_required`: the account has no plan. The error carries the link to choose one (`details.plans_url`) and, when the account can start the card trial, what it includes.
- `endpoint_limit` (Trigger): the account has reached its cap of webhook endpoints (50 for integrations, 5 for hand-made ones).
- `insufficient_credits`: how many credits the run needs, how many you have, and the shortfall.
- `key_cap_reached`, `insufficient_scope`, `invalid_api_key`, `rate_limited` and `concurrency_limit` (the node waits for the `Retry-After` and retries a rate limit up to three times).
- A run that failed, was cancelled or expired stops the workflow with the reason and the run ID. With **Continue On Fail**, the error comes out as an item instead.

## HumanBlend Trigger

Starts a workflow when something ends in your HumanBlend account.

| Event | When |
|---|---|
| Run Finished | `job.succeeded` |
| Run Failed | `job.failed` |
| Run Cancelled | `job.cancelled` |
| AI Check Finished | `detection.completed` |
| Batch Finished | `batch.completed` |
| Credits Running Low | `credits.low` |

How it works:

- **Activate** the workflow and the trigger adds a webhook endpoint to your HumanBlend account (`POST /v1/webhooks`, with `source: "n8n"` and the workflow's name as its label). **Deactivate** it and the endpoint is deleted. The signing secret is kept in the workflow, never shown.
- **Every call is checked.** The trigger verifies the `HumanBlend-Signature` header (HMAC-SHA256 over `timestamp.body` with the endpoint's secret) and rejects a wrong signature, a changed body or a timestamp older than 5 minutes with a 401. Nothing starts.
- **Include the Result Text** (on by default): HumanBlend never sends text in a webhook, so for `job.succeeded` the trigger reads the run with your key and adds `output`, the scores and the credits to `data`.
- The endpoint address must be a public https address, so n8n needs a public URL (n8n Cloud has one; self-hosted needs `WEBHOOK_URL` set). The trigger needs a key with the `webhooks` scope. Endpoints made by integrations count against their own cap of 50 per account, and one that stays switched off for 30 days is deleted by HumanBlend.
- If you rotate the endpoint's secret in HumanBlend, deactivate and activate the workflow so the trigger makes a new one.

Each event arrives as `{ id, type, created_at, data }`.

## Example workflows

Import any of these with **Workflow menu, Import from file**, then pick your HumanBlend API credential on the HumanBlend nodes.

1. [`examples/01-humanize-and-check.json`](examples/01-humanize-and-check.json): humanize a draft, then check the result.
2. [`examples/02-long-article-wait-node.json`](examples/02-long-article-wait-node.json): Humanize with the callback URL and a Wait node, then read the finished text.
3. [`examples/03-run-finished-trigger.json`](examples/03-run-finished-trigger.json): the HumanBlend Trigger on finished runs, failed runs and low credits, split by what happened.

## Using the node as an AI tool

The HumanBlend node can be used as a tool by an n8n AI Agent. Keep Wait for the Result on so the agent gets the finished text.

## Development

```bash
npm install
npm run lint     # n8n-node lint
npm test         # unit tests against recorded API responses
npm run build
npm run scan     # build, then @n8n/scan-community-package on this folder
npm run dev      # local n8n with the node loaded
```

The unit tests run the nodes against a fake n8n context and responses shaped like the API's (`test/fixtures/api.ts`), including the signature check, the polling backoff and the activate and deactivate calls.

## Release

Releases are published to npm from GitHub Actions with provenance, as n8n requires for verified nodes. Push a tag that matches the version in `package.json` (for example `0.1.0`) and the `Publish` workflow lints, tests, scans and publishes. It needs the `NPM_TOKEN` repository secret.

## Licence and support

MIT. Questions about the nodes: open an issue here. Questions about your account or the API: support@humanblended.com.
