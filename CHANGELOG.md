# Changelog

## 0.1.3

- Humanize for SEO: **Location** and **Secondary Keywords** moved into **Options**. If a workflow you made before used them, set them again there.
- HumanBlend Trigger: the notice no longer carries the key's scope. It is in the README and in the credential's API key description.
- Shorter action names, and examples in the fields start with "e.g.".

## 0.1.2

- HumanBlend Trigger: deactivating a workflow no longer hides API errors. A 401, 403, 5xx or network failure while removing the webhook endpoint is now reported (and logged), and the endpoint id and signing secret are kept until the removal succeeds or the endpoint is already gone, so it can be removed on a later try.

## 0.1.1

- Published from GitHub Actions through npm trusted publishing (OIDC), with provenance. No change to the nodes.

## 0.1.0

- First release: HumanBlend node (Humanize, Humanize for SEO, Check for AI, runs and account) and HumanBlend Trigger (run finished, run failed, credits running low).
