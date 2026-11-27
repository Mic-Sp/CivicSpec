# Intake review (Step 5A)

The reviewer queue and split-pane workbench use the requested /app/review
routes. Their interaction contracts correspond to UX-34 and UX-35 in the
current UX/UI spec. The queue shows submitted, assigned, clarification, and
AI-escalated requests with acknowledged discovery, plus eligibility records
awaiting a decision. Complexity is advisory. Queue summaries omit transcripts
and registration evidence.

Reviewers claim an unassigned request to access its workbench. The claim is
atomic and audited. Administrators can open any queued item for oversight.
The service checks roles on every request, limits transcripts to the assigned
reviewer or an administrator, and bars staff from reviewing their own request.
Eligibility decisions are a shared staff queue and reject applicants and
organization members, including members with an administrator role.

Eligibility checks use the current attestation under lock. Staff record a
decision and internal notes against the observed organization revision.
Commercial or unattested records can only be deferred. The audit receipt
records the actor and decision without copying the notes. Verification clears
when eligibility is changed through the owner attestation flow.

Specifications use submission-level Specification rows until child project
creation. The database enforces exactly one parent and prohibits approval fields
on submission-level drafts. Each save creates a new version of the specification
with new Requirement rows. Stakeholder requirements use actual RequirementSource
links to current, non-redacted answers in the same submission. Reviewer and
system constraints use an explicit origin and justification. Source links remain
unverified for later semantic and technical approval. Existing child-level
specifications retain their project relationship and versioning.

A reviewed draft requires a submitted request and verified noncommercial
eligibility. The server checks the current submission revision, template
availability, and source provenance before saving. Clarification writes an
audited owner-facing message and sets CLARIFICATION_REQUIRED. The owner can
revise discovery and resubmit through the existing gates. The assignment and
specification versions are preserved. This workflow stores drafts and
clarifications without creating children, repositories, or publication records.
