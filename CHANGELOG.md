# Changelog

## 0.1.2

- HumanBlend Trigger: deactivating a workflow no longer hides API errors. A 401, 403, 5xx or network failure while removing the webhook endpoint is now reported (and logged), and the endpoint id and signing secret are kept until the removal succeeds or the endpoint is already gone, so it can be removed on a later try.

## 0.1.1

- Published from GitHub Actions through npm trusted publishing (OIDC), with provenance. No change to the nodes.

## 0.1.0

- First release: HumanBlend node (Humanize, Humanize for SEO, Check for AI, runs and account) and HumanBlend Trigger (run finished, run failed, credits running low).
