BEGIN;
ALTER TABLE "Review" ADD COLUMN "pullRequestId" TEXT, ADD COLUMN "ownerSummary" JSONB;
ALTER TABLE "AcceptanceRecord" ADD COLUMN "pullRequestId" TEXT, ADD COLUMN "reviewId" TEXT,
    ADD COLUMN "decision" TEXT NOT NULL DEFAULT 'ACCEPTED';
ALTER TABLE "ContributionRecord" ADD COLUMN "assignmentId" TEXT, ADD COLUMN "technicalReviewId" TEXT,
    ADD COLUMN "ownerAcceptanceId" TEXT, ADD COLUMN "mergeCommitSha" TEXT, ADD COLUMN "synthetic" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "ContributionRecord_assignmentId_key" ON "ContributionRecord" ("assignmentId");
CREATE INDEX "Review_live_delivery_idx" ON "Review" ("projectId", "pullRequestId", "deliveredSha") WHERE NOT "isInvalidated";
CREATE INDEX "AcceptanceRecord_live_delivery_idx" ON "AcceptanceRecord" ("projectId", "pullRequestId", "deliveredSha") WHERE NOT "isInvalidated";
COMMIT;
