CREATE TYPE "RequirementConstraintOrigin" AS ENUM ('REVIEWER', 'SYSTEM');

ALTER TABLE "ProblemSubmission" ADD COLUMN "intakeReviewerId" TEXT;
ALTER TABLE "Specification"
  ALTER COLUMN "projectId" DROP NOT NULL,
  ADD COLUMN "submissionId" TEXT,
  ADD COLUMN "draftedById" TEXT,
  ADD COLUMN "templateId" TEXT,
  ADD COLUMN "technicalStack" TEXT,
  ADD CONSTRAINT "Specification_exactly_one_parent" CHECK (
    ("projectId" IS NULL) <> ("submissionId" IS NULL)
  ),
  ADD CONSTRAINT "Specification_submission_draft_only" CHECK (
    "submissionId" IS NULL OR
    (NOT "isActiveApproved" AND "ownerConfirmedAt" IS NULL AND "techApprovedById" IS NULL AND "techApprovedAt" IS NULL)
  );
ALTER TABLE "Requirement"
  ADD COLUMN "constraintOrigin" "RequirementConstraintOrigin",
  ADD COLUMN "constraintRationale" TEXT,
  ADD CONSTRAINT "Requirement_constraint_has_rationale" CHECK (
    ("constraintOrigin" IS NULL AND "constraintRationale" IS NULL) OR
    ("constraintOrigin" IS NOT NULL AND "constraintRationale" IS NOT NULL AND length(trim("constraintRationale")) > 0)
  );

CREATE INDEX "ProblemSubmission_state_intakeReviewerId_idx" ON "ProblemSubmission"("state", "intakeReviewerId");
CREATE UNIQUE INDEX "Specification_submissionId_versionNumber_key" ON "Specification"("submissionId", "versionNumber");
ALTER TABLE "ProblemSubmission" ADD CONSTRAINT "ProblemSubmission_intakeReviewerId_fkey"
  FOREIGN KEY ("intakeReviewerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Specification" ADD CONSTRAINT "Specification_submissionId_fkey"
  FOREIGN KEY ("submissionId") REFERENCES "ProblemSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Specification" ADD CONSTRAINT "Specification_templateId_fkey"
  FOREIGN KEY ("templateId") REFERENCES "RepositoryTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
