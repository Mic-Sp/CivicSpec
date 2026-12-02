-- Preserve the historical actor identifier when an account is deleted.
ALTER TABLE "AuditEvent" DROP CONSTRAINT "AuditEvent_actorId_fkey";
DROP TRIGGER "AuditEvent_publication_immutable" ON "AuditEvent";
DROP TRIGGER "AuditEvent_assignment_immutable" ON "AuditEvent";
DROP FUNCTION protect_publication_audit();
DROP FUNCTION protect_assignment_audit();

CREATE FUNCTION protect_audit_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Audit events are append-only';
END $$;
CREATE TRIGGER "AuditEvent_immutable" BEFORE UPDATE OR DELETE ON "AuditEvent"
FOR EACH STATEMENT EXECUTE FUNCTION protect_audit_event();

DROP INDEX "AuditEvent_createdAt_idx";
CREATE INDEX "AuditEvent_createdAt_id_idx" ON "AuditEvent"("createdAt", "id");
CREATE INDEX "AuditEvent_actorId_createdAt_id_idx" ON "AuditEvent"("actorId", "createdAt", "id");
CREATE INDEX "AuditEvent_action_createdAt_id_idx" ON "AuditEvent"("action", "createdAt", "id");

ALTER TABLE "PartnerReferral" ADD COLUMN "updatedAt" TIMESTAMP(3);
UPDATE "PartnerReferral" SET "updatedAt" = "createdAt";
ALTER TABLE "PartnerReferral" ALTER COLUMN "updatedAt" SET NOT NULL;
CREATE INDEX "PartnerReferral_userId_idx" ON "PartnerReferral"("userId");

CREATE TYPE "SafetyReportCategory" AS ENUM ('UNSAFE_WORK', 'EXPLOITATION', 'MISCONDUCT');
CREATE TYPE "SafetyReportStatus" AS ENUM ('OPEN', 'IN_REVIEW', 'RESOLVED');
CREATE TABLE "SafetyReport" (
  "id" TEXT NOT NULL,
  "reporterId" TEXT,
  "category" "SafetyReportCategory" NOT NULL,
  "details" TEXT NOT NULL,
  "status" "SafetyReportStatus" NOT NULL DEFAULT 'OPEN',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SafetyReport_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SafetyReport_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "SafetyReport_status_createdAt_idx" ON "SafetyReport"("status", "createdAt");

-- Imported and synthetic projects may already use an explicitly assigned code.
CREATE OR REPLACE FUNCTION next_project_slug() RETURNS text LANGUAGE plpgsql AS $$
DECLARE n text;
DECLARE candidate text;
BEGIN
  LOOP
    n := nextval('project_slug_seq')::text;
    candidate := 'CS-' || lpad(n, greatest(3, length(n)), '0');
    IF NOT EXISTS (SELECT 1 FROM "Project" WHERE "opaqueSlug" = candidate) THEN
      RETURN candidate;
    END IF;
  END LOOP;
END $$;
