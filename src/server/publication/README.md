# Step 5B: child specifications and fail-closed publication

The assigned intake reviewer or an administrator decomposes a reviewed parent in
`/app/review/:submissionId`. Organization owners/members, unassigned staff, and
any current or historical builder on the child cannot approve or publish it.
Mutations recheck current roles, lock the parent/child and dependent evidence,
and reject stale project or parent revisions.

Creating a child allocates a database-sequence opaque CS slug and copies selected
parent requirements into a new child specification. `derivedFromId` preserves
the original requirement; source links keep their original discovery IDs.
Technical approval explicitly verifies semantics and marks those copied links
human-reviewed. Parent draft editing freezes after decomposition. Each child can
be revised or cancelled independently before publication. A revision preserves
old content, creates a new specification, and invalidates anonymous review,
repository proof, owner confirmation, and readiness. Published scope is frozen.

Owners confirm the exact technically approved specification and participation
terms through their project task or `/app/owner/projects`; confirmation is
version checked. Owner DTOs exclude repositories, routing policy, priority
eligibility, partner referrals, and internal readiness evidence.

## Anonymous gate

All anonymous text fields and skills are scanned before saving and again during
sign-off and publication. Checks normalize Unicode, accents, case, punctuation,
zero-width characters, and common Latin lookalikes. Known owner/member names,
organization names, email/domain identifiers, website hosts, and registration
identifiers are denied. Patterns also reject emails/obfuscated contacts, URLs,
handles, phone numbers, postal/street addresses, coordinates, sensitive numeric
identifiers, credential terms, markup, and encoded/hidden content. Messages name
the affected field and category without echoing the private identifier.

Technical metadata must match the child scope. No automatic copy of private
scope into public text occurs. Human review for indirect/distinctive identity
clues remains mandatory: deterministic detection cannot prove anonymity.
`anonymousDto` is a strict allowlist for Step 5C; there is no public catalog route
in this increment and no public join to restricted project/source tables.

## Repository prerequisite

This increment verifies a **pre-provisioned private** neutral repository named
`<cs-slug>-workspace`, created from the selected versioned catalog template.
It does not create GitHub repositories or make them public. Configure server-only
`GITHUB_REPOSITORY_READ_TOKEN`, `GITHUB_ORG`, and comma-separated
`GITHUB_REVIEW_MAINTAINERS` (authorized writer logins). Credentials need read access
to repository metadata, content, collaborators, and organization governance settings.
Missing credentials, partial pagination, API errors, or unsupported governance
fail closed. No browser input can set verified control booleans.

The read-only verifier checks private status, neutral name, selected template and
license, organization private-fork settings, read/none base permission, and the
writer allowlist. It fetches the workflow and runbook at a pinned commit, requires
an exact match to the versioned template security workflow, mandatory pinned
Gitleaks and test steps, pull-request triggers without privileged or conditional
filters, read-only workflow permissions, and runbook sections for Setup, Tests,
Deployment, Maintenance, and Handoff. Evidence stores SHAs and a controls hash,
never the token or raw file contents. Publication repeats live verification and
requires unchanged proof. It does not assert that a future PR's CI has passed;
SHA-pinned delivery review belongs to the later implementation workflow.

GitHub API field contracts: https://docs.github.com/en/rest/orgs/orgs#get-an-organization
and https://docs.github.com/en/rest/repos/repos#get-a-repository.

## Readiness, routing, and audit

Every checklist item requires a checked attestation and explicit evidence. The
server independently checks current noncommercial eligibility/purpose, approved
and owner-confirmed scope, current grounded provenance, anonymous validation,
active template, documented terms, and actual repository proof. Reserved reviewer
capacity is an explicit human attestation, bound to an active staff signatory.
Sign-off records a fingerprint and project revision. Publication repeats the
checks under lock; changed identity, evidence, template, controls, eligibility,
signatory availability, or revision blocks it.

Routing has no assumed default durations. Reviewers explicitly enter positive
mission and partner durations (1–720 hours each) and a policy rationale. A single
transaction sets PUBLISHED, timestamps the anonymous projection, creates strictly
sequential server-anchored routing windows, and writes the publication audit.
Concurrent publication can succeed once. Routing does not query or expose any
individual's confidential priority/referral records.

Approval, owner confirmation, readiness, and publication events are protected
against UPDATE/DELETE by PostgreSQL triggers; audit TRUNCATE is prohibited.
Deleting an actor can only null its foreign-key link, preserving event contents.
Tests retain these synthetic immutable ledger events and remove their linked
synthetic entities; there is no production cleanup bypass.

Unit, database, and browser coverage use the existing npm scripts. Browser tests
preload a test-only fetch fixture into their production test server for GitHub
responses; production code contains no mock flag or verification bypass.
