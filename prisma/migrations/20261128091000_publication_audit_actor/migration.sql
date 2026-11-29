CREATE OR REPLACE FUNCTION protect_publication_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."action" IN ('SPECIFICATION_APPROVED', 'PROJECT_READINESS_SIGNED_OFF', 'PROJECT_PUBLISHED', 'PROJECT_OWNER_CONFIRMED') THEN
    IF TG_OP = 'UPDATE' AND NEW."actorId" IS NULL AND NOT EXISTS (SELECT 1 FROM "User" WHERE "id" = OLD."actorId")
      AND (to_jsonb(NEW) - 'actorId') = (to_jsonb(OLD) - 'actorId') THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Publication audit events are append-only';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
ALTER TABLE "Specification" ADD CONSTRAINT "Specification_owner_confirmation_child_only" CHECK ("ownerConfirmedById" IS NULL OR "projectId" IS NOT NULL);
