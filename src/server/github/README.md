# GitHub delivery

## Live delivery on GitHub Free

Set `GITHUB_GOVERNANCE_MODE=FREE_FORK_CI` and `GITHUB_ORG` to the upstream organization. Configure `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, and `GITHUB_DELIVERY_CHECK_APP_ID` on the server. Install the delivery App on the intended upstream repositories with repository Administration (write), Actions (read), Checks (read), Contents (read), and Pull requests (read). Enable private forking and read-only, secret-free fork PR workflows. Subscribe the App to pull request, check run, and workflow run events at `/api/github/webhooks`.

Builders accept upstream Read access and create the private fork in their personal GitHub account. CivicSpec verifies the fork in the upstream fork network, binds it to the builder's verified GitHub account, and accepts PRs from that fork against upstream `main`. Invitations are reconciled separately from existing access. The builder's current claim and exact specification version remain the authority in CivicSpec.

For completion the App also needs repository Contents (write). CivicSpec requests that permission on a separate, repository-scoped merge token after independent technical verification and owner acceptance have been recorded. Enable merge commits on the upstream repository. The merge request pins the accepted head SHA. A retry can reconcile a merge attributed to the configured App after acceptance.

## Check evidence

`GITHUB_DELIVERY_CHECK_APP_ID` is the deployment's trusted check publisher. The verifier runs Gitleaks and the pinned baseline tests in an isolated environment without production credentials and keeps its check-signing credential separate from contributor code. Its GitHub App publishes two check runs named `Gitleaks` and `CI` on the upstream repository for the PR's exact head SHA. Both runs use this `external_id`:

```text
civicspec:<upstream repository ID>:<PR number>:<personal fork repository ID>:<head SHA>
```

CivicSpec checks the provider App ID, PR and fork identity, approved workflow blob, exact head SHA, and latest check conclusions before accepting delivery. Webhook payloads signal state changes and refreshes. The authenticated GitHub API supplies check evidence.

## Local testing

Use a loopback development `APP_URL` with the seeded synthetic projects. After claiming a synthetic project, open **Active delivery** and set up the synthetic fork. Register PR `1` for green checks, `2` for failed Gitleaks, `3` for failed CI, or `4` for pending checks. Set a local webhook secret if exercising signed deliveries. Browser tests generate one automatically. The synthetic adapter records local evidence without calling GitHub.
