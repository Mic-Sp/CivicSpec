BEGIN;

ALTER TABLE "ProjectAssignment" ADD COLUMN "specificationVersion" INTEGER;
ALTER TABLE "RepositoryAccessGrant" ADD COLUMN "assignmentId" TEXT;
CREATE UNIQUE INDEX "RepositoryAccessGrant_assignmentId_key" ON "RepositoryAccessGrant" ("assignmentId");
ALTER TABLE "RepositoryAccessGrant" ADD CONSTRAINT "RepositoryAccessGrant_assignmentId_fkey"
    FOREIGN KEY ("assignmentId") REFERENCES "ProjectAssignment" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RepositoryReference" ADD CONSTRAINT "RepositoryReference_templateId_fkey"
    FOREIGN KEY ("templateId") REFERENCES "RepositoryTemplate" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DROP INDEX "ProjectAssignment_one_active_per_developer";
CREATE UNIQUE INDEX "ProjectAssignment_one_active_per_developer" ON "ProjectAssignment" ("developerId")
    WHERE "status" IN ('ACTIVE', 'IN_PROGRESS', 'SUBMITTED_FOR_VERIFICATION');
CREATE UNIQUE INDEX "ProjectAssignment_one_active_per_project" ON "ProjectAssignment" ("projectId")
    WHERE "status" IN ('ACTIVE', 'IN_PROGRESS', 'SUBMITTED_FOR_VERIFICATION');

CREATE FUNCTION protect_assignment_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."action" IN ('PROJECT_CLAIMED', 'PROJECT_CLAIM_RELEASED', 'IDENTITY_DISCLOSED', 'IDENTITY_ACCESS_REVOKED') THEN
    IF TG_OP = 'UPDATE' AND NEW."actorId" IS NULL AND NOT EXISTS (SELECT 1 FROM "User" WHERE "id" = OLD."actorId")
      AND (to_jsonb(NEW) - 'actorId') = (to_jsonb(OLD) - 'actorId') THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Assignment audit events are append-only';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "AuditEvent_assignment_immutable" BEFORE UPDATE OR DELETE ON "AuditEvent"
    FOR EACH ROW EXECUTE FUNCTION protect_assignment_audit();

COMMIT;
