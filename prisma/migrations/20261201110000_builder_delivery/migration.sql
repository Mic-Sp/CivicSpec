BEGIN;

CREATE TYPE "DeliveryCheckStatus" AS ENUM ('PENDING', 'PASSED', 'FAILED');
ALTER TABLE "RepositoryAccessGrant"
    ADD COLUMN "forkRepoId" TEXT, ADD COLUMN "forkOwner" TEXT, ADD COLUMN "forkRepoName" TEXT,
    ADD COLUMN "managedRead" BOOLEAN, ADD COLUMN "readGrantStartedAt" TIMESTAMP(3);
ALTER TABLE "PullRequestReference"
    ADD COLUMN "assignmentId" TEXT,
    ADD COLUMN "isDraft" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "gitleaksStatus" "DeliveryCheckStatus" NOT NULL DEFAULT 'PENDING',
    ADD COLUMN "ciStatus" "DeliveryCheckStatus" NOT NULL DEFAULT 'PENDING',
    ADD COLUMN "verifiedHeadSha" TEXT,
    ADD COLUMN "observedHeadSha" TEXT,
    ADD COLUMN "providerUpdatedAt" TIMESTAMP(3),
    ADD COLUMN "submittedHeadSha" TEXT,
    ADD COLUMN "submittedAt" TIMESTAMP(3),
    ADD CONSTRAINT "PullRequestReference_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "ProjectAssignment" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE UNIQUE INDEX "PullRequestReference_assignmentId_key" ON "PullRequestReference" ("assignmentId");
CREATE INDEX "PullRequestReference_projectId_prNumber_idx" ON "PullRequestReference" ("projectId", "prNumber");
ALTER TABLE "AcceptanceRecord" ADD COLUMN "isInvalidated" BOOLEAN NOT NULL DEFAULT false;

COMMIT;
