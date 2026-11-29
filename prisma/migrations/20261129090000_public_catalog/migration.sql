ALTER TABLE "AnonymousProjectProfile" ADD COLUMN "catalogAvailableAt" timestamp(3);
CREATE INDEX "AnonymousProjectProfile_catalogAvailableAt_idx" ON "AnonymousProjectProfile"("catalogAvailableAt");

-- Keep the materialized boundary synchronized when an authorized routing policy
-- changes or disappears. Public reads never join this confidential table.
CREATE FUNCTION sync_catalog_release() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE "AnonymousProjectProfile" SET "catalogAvailableAt" = NULL WHERE "projectId" = OLD."projectId";
    RETURN OLD;
  END IF;
  UPDATE "AnonymousProjectProfile" SET "catalogAvailableAt" = NEW."generalWindowOpens" WHERE "projectId" = NEW."projectId";
  RETURN NEW;
END $$;
CREATE TRIGGER "RoutingPolicy_catalog_release" AFTER INSERT OR UPDATE OR DELETE ON "RoutingPolicy"
FOR EACH ROW EXECUTE FUNCTION sync_catalog_release();

-- Materialize only the public release boundary, never tier policies or eligibility.
-- Missing routing/approval evidence deliberately leaves a profile undiscoverable.
UPDATE "AnonymousProjectProfile" AS a
SET "catalogAvailableAt" = r."generalWindowOpens", "publishedAt" = p."publishedAt"
FROM "Project" AS p JOIN "RoutingPolicy" AS r ON r."projectId" = p.id
WHERE a."projectId" = p.id AND p.state = 'PUBLISHED'
  AND p."publishedAt" IS NOT NULL AND a."anonymizedAt" IS NOT NULL;

-- Explicit safe metadata for the existing synthetic fixture only. Never copy
-- arbitrary private Project/Specification text into the anonymous projection.
UPDATE "AnonymousProjectProfile" SET
 "publicCategory" = 'Inventory tools',
 "publicSkills" = ARRAY['TypeScript', 'Next.js', 'PostgreSQL'],
 "technicalStack" = 'TypeScript, Next.js, PostgreSQL',
 "estimatedHoursMin" = 6, "estimatedHoursMax" = 10
WHERE "projectId" = 'seed_civicspec_mvp_project'
 AND "publicTitle" = 'Low-Stock Inventory Helper (synthetic example)'
 AND "publicCategory" = '' AND "technicalStack" = '';
