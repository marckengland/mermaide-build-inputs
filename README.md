# Publish the reviewed graph build inputs

This is a local publication proposal. No repository, release, Pages site or workflow run has been created. The kit uses Node 24, built-in modules, the runner's GitHub CLI and three action commits already approved by Mermaide. It adds no dependency or signing key.

The proposed public repository is `marckengland/mermaide-build-inputs`. Its Actions-backed Pages site serves this fixed base URL:

```text
https://marckengland.github.io/mermaide-build-inputs/graph/9f2ce57ae2634a4a/
```

The existing Mermaide fetcher can use that URL unchanged. Each of five target directories contains `mermaide-graph` or `mermaide-graph.exe`, `graph-receipt.json` and `graph-notices.txt`. The trusted `inputs-manifest.json` records every exact size and SHA-256. Existing tracked receipts remain the independent authority for consumers.

## Review the concrete publication

The 15 input files total **315,792,312 bytes**. The manifest adds **3,888 bytes**, for **315,796,200 bytes** across 16 public files. The manifest SHA-256 is `96303a13130e3252da99339abe618fb03c0372409f6acfcdf8859c934db6084e`.

The five targets are Darwin ARM64, Linux ARM64, Linux x64, Windows ARM64 and Windows x64. Darwin x64 is outside this proposal. The dedicated bootstrap release tag is `graph-inputs-9f2ce57ae2634a4a`. Assets use the manifest's flat names, such as `linux-arm64--mermaide-graph`. This is a graph-input release, separate from an application release.

The already prepared sibling directory `graph-bootstrap-assets/` contains exactly the 16 files. It is outside this kit and must remain outside Git. The public repository contains only this kit's small code, workflow and manifest. Original graph receipt and notice texts are included in the public asset set.

## Authorized operator steps

Execute these only after explicit approval of the repository, public files, settings and runner scope:

1. Create the dedicated public repository and publish the reviewed kit to `main`. Preserve the separate signed registry repository and its existing Pages branch, domain and workflows.
2. Enable Pages with `build_type: workflow`. Use its default `github.io` address, with no DNS or custom-domain changes. Configure the `github-pages` environment to permit `main` only. Keep repository token permissions read-only by default.
3. Create the dedicated bootstrap release at the reviewed kit commit. Upload exactly the 16 prepared assets, including the manifest. Do not mark it as an application release or the latest application version. Do not replace existing assets or tags.
4. Dispatch `publish.yml` once on `main`. The workflow downloads only the pinned release names after checking all metadata sizes, validates every byte, stages the target directories and creates `artifact.tar`. Its existing pinned upload action uploads that one tar file.
5. The deployment job verifies that the uploaded artifact belongs to this run, attempt and commit. It obtains an OIDC token, posts one Pages deployment, waits for `succeed`, then verifies every public input and the manifest without credentials or redirects. A queued build or successful POST alone is insufficient.
6. Record the exact run, deployment, kit commit, manifest digest and verified URL before supplying that URL as `graph_builds` to application workflows. Application CI dispatch needs its own approved runner scope.

The build job has `contents: read`. The deployment job additionally has `actions: read`, `pages: write` and `id-token: write`, within `github-pages`. Tokens remain in memory and are never included in reports. No personal access token or signing secret is created.

One publication run has a 10-minute preparation limit and a 15-minute deployment limit: at most **25 configured Linux runner minutes** before GitHub overhead. The uploaded Pages artifact is retained for one day. A separate secret-free publication journal artifact is retained for 90 days; preserve a durable local copy before it expires. The public release and site files remain available until an operator changes them. Actual duration, compressed artifact size, billing allowance and charges are unverified. No scheduled or push trigger is enabled.

## Test and inspect

```sh
node --test test/*.test.mjs
```

Local fixture tests cover complete staging, missing/extra/changed/linked files, release metadata, stale artifact identity, publication context, OIDC refusal, deployment failure, deadline expiry and public-byte mismatch. Real source bytes were separately staged and rehashed locally. No real GitHub deployment has been exercised.

API polling and all public byte checks share one ten-minute deadline, within the deployment job's fifteen-minute limit. The deployment POST is never retried. A lost response or timeout requires inspecting the existing deployment before another attempt. A failed local stage removes only its newly created output directory.

This initial kit publishes one reviewed namespace. Future graph versions need a new reviewed manifest and a plan to retain existing version paths; the current staging command does not carry older sites forward. Automatic publication, account creation, signing, remote CI qualification and app releases are outside this kit. The bounded operator inverse is described below.

## Protocol evidence

The [Pages REST API](https://docs.github.com/en/rest/pages/pages#create-a-github-pages-deployment) documents `artifact_id`, `pages_build_version`, `oidc_token` and deployment-status polling. The driver uses those public endpoints directly.

The [official Pages upload action](https://github.com/actions/upload-pages-artifact/blob/5f327015a708106f6f1b7c9a633901af30fe80cb/action.yml) creates one `artifact.tar` and uploads it with exactly the same `actions/upload-artifact` commit used here. The [official deployment transport](https://github.com/actions/deploy-pages/blob/368f82528645a54fb793d4d04e342629a3f51346/src/internal/api-client.js) corroborates the documented REST fields. Its implementation was not copied, and no new action or SDK was added.

## Bounded operator rollback

The antidote is implemented locally by `rollback.mjs`; no rollback has run against GitHub. Its before-state capture refuses a preexisting repository or ambiguous access. A read-only lookup on December 7, 2026 at 22:31:23 UTC returned 404 for the proposed dedicated repository. Recheck immediately before approved creation.

Keep creation responses, the final publication journal and the owned-resource receipt outside the public repository. They contain IDs and hashes, not credentials. Capture the baseline before creating anything:

```sh
node rollback.mjs capture-before before.json
```

After successful creation and the completed publication run, prepare `created.json` from the original creation responses and journal. It must contain numeric `repositoryId`, `workflowId`, `releaseId`, `runId` and `runAttempt`, the dedicated repository's forty-character `sourceSha`, and the observed `pagesDeploymentId`. These IDs do not exist yet. Never substitute IDs inferred solely from a later lookup.

```sh
node rollback.mjs capture-owned before.json created.json owned.json
```

The capture verifies the exact repository, source, workflow bytes, Pages configuration, release tag and complete asset IDs/sizes/digests. Stop if creation was interrupted before sufficient identity evidence was recorded. Do not adopt an existing resource to fill a missing receipt.

Before an inverse, the owner must freeze publication and obtain an exclusive operator window. No run may remain active. The script refuses repository, source, workflow, configuration, public-manifest, release-asset or Actions run/attempt drift. Its automatic inverse disables only the recorded workflow, cancels only the recorded pending deployment, and removes only the unchanged recorded release. It retains the repository, Git history, tag, Actions history and local audit records.

```sh
node rollback.mjs rollback owned.json
```

A succeeded Pages site stays online with that command. After the operator confirms exclusive ownership of this dedicated site, this explicit choice also removes its Pages configuration:

```sh
node rollback.mjs rollback owned.json --confirm-disable-dedicated-site
```

The fixed endpoint is only `DELETE /repos/marckengland/mermaide-build-inputs/pages`. Missing Pages or release resources are no-ops on a repeated inverse. A 403 or unexpected state aborts. No other repository or release is selected by broad filters.

These metadata and known-public-file checks are practical guards. They do not prove the absence of concurrent administrator changes or enumerate the site's complete current contents. The explicit site-disable option requires operator review and an exclusive window; do not use it as an unattended cleanup. The operator credential needs Actions write for workflow disabling, Contents write for the owned release, and Pages/Administration permissions for disabling the dedicated site. This administrative transport is separate from the narrower publication workflow and creates no credential.

After a lost deployment POST, preserve `publication-receipt.jsonl`. Its fsynced `dispatching` event retains the artifact ID/digest, commit and run identity before the request, without the OIDC token. This command only reads the recorded commit's Pages status:

```sh
node rollback.mjs reconcile publication-receipt.jsonl
```

Reconciliation does not resolve ownership or authorize repeating the POST. Inspect GitHub's original operation before recording a deployment ID or attempting an inverse. Do not erase receipts, delete the repository, rewrite history, overwrite tags, remove unrelated user assets or rerun an uncertain mutation blindly.

Fixture round-trips observed active workflow/site/release changing to disabled/absent/absent, then a second inverse making zero writes. The repository and audit remain, and the unrelated repository stays unchanged. Drift and unknown access abort before any inverse. Public copies that others already downloaded and CDN caches cannot be recalled by this rollback.
