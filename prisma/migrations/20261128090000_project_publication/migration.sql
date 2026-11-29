CREATE SEQUENCE "project_slug_seq";
SELECT setval('project_slug_seq', COALESCE((SELECT max(substring("opaqueSlug" from '^CS-([0-9]+)$')::bigint) FROM "Project"), 0) + 1, false);
CREATE FUNCTION next_project_slug() RETURNS text LANGUAGE plpgsql AS $$
DECLARE n text;
BEGIN
  n := nextval('project_slug_seq')::text;
  RETURN 'CS-' || lpad(n, greatest(3, length(n)), '0');
END $$;
ALTER TABLE "Project" ALTER COLUMN "opaqueSlug" SET DEFAULT next_project_slug();
ALTER TABLE "Project" ADD COLUMN "templateId" text, ADD COLUMN "sourceSpecificationId" text,
 ADD COLUMN "deploymentPlan" text, ADD COLUMN "handoffTerms" text,
 ADD CONSTRAINT "Project_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "RepositoryTemplate"("id") ON DELETE RESTRICT,
 ADD CONSTRAINT "Project_sourceSpecificationId_fkey" FOREIGN KEY ("sourceSpecificationId") REFERENCES "Specification"("id") ON DELETE RESTRICT;
ALTER TABLE "AnonymousProjectProfile" ADD COLUMN "publicCategory" text NOT NULL DEFAULT '',
 ADD COLUMN "publicSkills" text[] NOT NULL DEFAULT ARRAY[]::text[], ADD COLUMN "technicalStack" text NOT NULL DEFAULT '',
 ADD COLUMN "complexity" "ComplexityTier" NOT NULL DEFAULT 'FOUNDATIONAL',
 ADD COLUMN "estimatedHoursMin" integer, ADD COLUMN "estimatedHoursMax" integer, ADD COLUMN "publishedAt" timestamp(3);
ALTER TABLE "Specification" ADD COLUMN "ownerConfirmedById" text;
ALTER TABLE "Requirement" ADD COLUMN "derivedFromId" text,
 ADD CONSTRAINT "Requirement_derivedFromId_fkey" FOREIGN KEY ("derivedFromId") REFERENCES "Requirement"("id") ON DELETE RESTRICT;
ALTER TABLE "ReadinessChecklist" ADD COLUMN "signedRevision" integer, ADD COLUMN "snapshotHash" text, ADD COLUMN "evidence" jsonb;
ALTER TABLE "RepositoryReference" ADD COLUMN "verifiedAt" timestamp(3), ADD COLUMN "verificationEvidence" jsonb;
ALTER TABLE "RoutingPolicy" ADD CONSTRAINT "RoutingPolicy_sequential_windows" CHECK ("missionWindowOpens" < "partnerWindowOpens" AND "partnerWindowOpens" < "generalWindowOpens");
CREATE FUNCTION protect_publication_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."action" IN ('SPECIFICATION_APPROVED', 'PROJECT_READINESS_SIGNED_OFF', 'PROJECT_PUBLISHED', 'PROJECT_OWNER_CONFIRMED') THEN
    -- User deletion may anonymize the actor link; the event contents stay immutable.
    IF TG_OP = 'UPDATE' AND NEW."actorId" IS NULL AND (to_jsonb(NEW) - 'actorId') = (to_jsonb(OLD) - 'actorId') THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Publication audit events are append-only';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "AuditEvent_publication_immutable" BEFORE UPDATE OR DELETE ON "AuditEvent" FOR EACH ROW EXECUTE FUNCTION protect_publication_audit();
CREATE FUNCTION prevent_audit_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Audit events cannot be truncated'; END $$;
CREATE TRIGGER "AuditEvent_no_truncate" BEFORE TRUNCATE ON "AuditEvent" FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
