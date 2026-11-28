# Owner intake and discovery

The owner service protects eligibility records, submission lists, and individual
submission projections using the current authenticated PROBLEM_OWNER role.
Administrator status alone grants no owner access. Every resource query includes
the shared direct-owner-or-organization-membership scope. Foreign and missing submission
IDs produce the same unavailable response. Pages also check the role before
reading data; the shared shell never receives organization or submission records.

Eligibility details use Organization/OrganizationMember, including individual
noncommercial requests (a request name is sufficient; no legal personal name is
required). Owners can add records or update records they belong to, but cannot
set verification decisions, reviewer notes, or verification timestamps. Commercial
categories and absent noncommercial attestation result in DEFERRED. Other new or
changed attestations are PENDING; unchanged details preserve a human decision.
An updatedAt revision prevents stale overwrites. Writes and their minimal audit
receipts are atomic. Internal reviewer notes and verification actor IDs are never
included in the owner DTO.

Following UX section 6, attested noncommercial PENDING/NEEDS_INFO records may
support private drafts. VERIFIED records also qualify. REJECTED, DEFERRED,
commercial, or unattested records cannot create drafts. Each new request must
separately acknowledge a noncommercial project purpose, including no commercial
beneficiaries, exploitation, unreasonable obligations, or substitution of paid
work. **A private draft is not approval:** future AI, review, and publication
increments must recheck current organization and project suitability, and require
verification for live approval/publication. Step 4A performs no AI processing,
publication, interviews, or GitHub operations.

The recording notice covers original chat messages, wizard answers, follow-ups,
saved state, and sharing with authorized reviewers/assigned builders. Both modes
require the same versioned acknowledgment before the first persistent draft write.
Decline is an ordinary navigation link; typing or changing entry controls does
not autosave. No raw entry text is included in audit metadata. The approved
privacy/retention policy route remains outside this increment; no unapproved
retention duration or policy is invented here.

Draft creation locks and rereads the account and organization, checks membership,
role, suspension, and eligibility, then writes one DRAFT ProblemSubmission,
DiscoveryDraftState, acknowledgment timestamp, and audit receipt in a transaction.
A random UUID signed for the current actor is the per-form retry key. Repeated
or parallel submissions of the same valid token return the existing owned draft.
Tampered/cross-account tokens fail; a client cannot select an existing unrelated
submission ID. Each independently opened new-request form can create a new draft.

Server Actions require the configured APP_URL origin, strict bounded Zod input,
current role, and the shared account throttle (30 mutations per ten minutes).
An eligibility form's expectedUserId must match the actual session actor; it
only detects delayed cross-account requests and never supplies authentication.
Client-supplied identity overrides, verification, and unknown fields are rejected. Auth and
unexpected failures return generic errors without database or resource details.
Forms retain values on validation errors and theme changes; field errors are
linked to labels and an accessible, focused summary.

The submissions list is paged in batches of 20. DTOs include parent state, saved
time, mode, and child state/opaque identifier/public title only. Original sources,
repository details, confidential builder eligibility, and referrals are excluded.
The request status page uses the owner service. The interview uses its own
scoped authorization, described below.

## Interactive interview (Step 4B)

Both modes use one versioned question catalog. Chat asks the first unanswered
section based on saved chat and guided answers. "I don’t know yet" advances
the interview while keeping that section unresolved for review. The guided
form saves four answer sections plus a review step. The draft stores the current
mode and wizard position. Mode changes with unsaved text require a decision.

The interview saves chat questions and verbatim answers with server-owned
question context in the same chronological source table. A correction appends
an answer and links the previous record to it. A manual profile revision stores
section status and source IDs. The interface derives its live view from the
authorized, redaction-aware source projection.

Writes use the submission version to reject stale edits. A transaction locks
the user, submission, and eligibility record, and saves the latest command
receipt with draft progress. Retrying that exact command returns its existing
result. Older retries fail the version check without adding records.

Owners edit their own acknowledged and eligible drafts. Administrators can read
acknowledged history for intake oversight. Reviewer access requires a future
submission-level authorization assignment. The reviewer role alone is
insufficient. Completing both the answers and owner verification lets the
owner submit for human review. Submitted requests are read-only in discovery.

Tests run through the existing commands:

```sh
npm test
npm run test:auth:db
npm run build
npm run test:auth:browser
```

Integration/browser fixtures use isolated synthetic users and clean up only their
own records. The seeded verified owner is inspected without changing its records.
Tests cover role and cross-owner denial, injected verification fields, commercial
and consent gates, stale decisions, atomic rollback, duplicate retries, both modes,
state projections, 44px controls, reflow, and Light/Dark axe accessibility checks.

## Discovery analysis and review (Step 4C)

Owners run analysis from the Living Project Profile. This requires a draft
with recorded privacy acknowledgment and verified noncommercial eligibility.
The default offline provider requires no credentials or network. It organizes
saved answers as proposals and asks about gaps. To send eligible draft context
to OpenAI, set `AI_PROVIDER=openai` and `OPENAI_API_KEY`. Set `AI_MODEL` to select
a compatible Responses API model. The default is `gpt-4.1-mini`. Other provider
settings currently use offline analysis. Browser tests force offline mode.

The request sends the full authorized chronological source history and latest
safe profile projection as untrusted JSON data, separate from instructions. It
includes superseded wording and excludes restricted records. The context limit
is `AI_MAX_CONTEXT_TOKENS` (default 32000) with 4096 tokens reserved for output.
OpenAI counts the full input before generation. Offline analysis checks a
conservative UTF-8 byte count. Overflow flags the draft for human assistance
with its original evidence intact. Provider errors and invalid output preserve
saved answers and profile revisions. The audit event records the model, prompt
version, outcome, and originating revisions without the prompt or raw output.

A revision and context digest check prevents late output from replacing newer
work. Claims reference current, non-redacted stakeholder evidence. Owners can
confirm a proposal, document a correction, answer a follow-up, or request human
help. Corrections append a dedicated source record. Later corrections of that
section link to the prior owner correction, while earlier mixed-topic answers
and profile revisions remain available. Proposed categories, complexity, and
candidate project slices are guidance for human review.

The request overview shows consent, eligibility, required answers, captured
profile sections, original history, and existing child projects. The interview
and overview share one server-side gate for submission. Owners can request
review once the four discovery answers are captured and noncommercial
eligibility is verified. The transition creates an audit receipt and leaves
discovery read-only. Model recommendations do not approve or publish projects.

## Reviewer clarification handoff

While CLARIFICATION_REQUIRED, the overview, interview, and profile display the
latest owner-facing reviewer request and a direct response form. Owners can
save a response, correct a discovery answer, or combine either with resubmission.
Saving alone leaves the blocker active. Resubmission requires recorded consent,
verified noncommercial eligibility, four resolved answers, and a saved owner
response or correction since the latest clarification request. The same checks
apply to the existing overview/interview submit controls.

Direct responses append verbatim stakeholder records with author, mode, sequence,
timestamp, the exact reviewer question, and `review-clarification-v1` provenance.
Their question key links to the requesting audit event. Direct response forms
record WIZARD input mode, including corrections, while preserving the preferred
chat/wizard interview mode; they never synthesize assistant chat turns. Editing a saved response
appends another record and sets only the previous record's supersession pointer.
Answer corrections retain the existing question catalog and profile revision
behavior. All writes, audit receipts, lineage pointers, draft progress, and
optional SUBMITTED transition share the existing locked, version-checked,
retry-safe transaction. A `DISCOVERY_CLARIFICATION_SUBMITTED` receipt distinguishes
the returned review task. Existing specification revisions are unchanged, and no
child projects, anonymization, or publication work is performed.

Owner submission lists, alerts, overview/profile/interview reads, and discovery writes use `ownerSubmissionScope`. Organization membership permits an authorized PROBLEM_OWNER to respond on behalf of that organization. Writes lock and recheck membership; membership loss removes owner access. Reviewer queues and writes exclude these organization-owned requests from self review.
