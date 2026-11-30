ALTER TABLE "SandboxCalibration"
    ALTER COLUMN "evaluatedAt" DROP NOT NULL,
    ADD COLUMN "localExerciseVersion" TEXT,
    ADD COLUMN "localSolutionDigest" TEXT;

CREATE UNIQUE INDEX "ProjectAssignment_one_active_per_developer"
    ON "ProjectAssignment" ("developerId") WHERE "status" = 'ACTIVE';
