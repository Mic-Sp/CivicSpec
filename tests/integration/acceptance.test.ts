import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { createAcceptanceService, AcceptanceUnavailable, AcceptanceInputError } from "../../src/server/acceptance/service";
import { createPortfolioService } from "../../src/server/acceptance/portfolio";
import { authUserSelect, projectAuthUser } from "../../src/server/auth/user";
import { createDeliveryService } from "../../src/server/github/delivery";
import { createMockDeliveryAdapter } from "../../src/server/github/delivery-adapter";
import { createClaimService } from "../../src/server/routing/claims";
import { createAlertService } from "../../src/server/workspace/alerts";
import { acceptanceFixture } from "../fixtures/acceptance";

loadEnvConfig(process.cwd());

const approval = {
  decision: "APPROVE",
  rationale: "PRIVATE_TECHNICAL_RATIONALE",
  summary: { whatBuilt: "A checklist saves completed tasks.", howToReview: "Check a task and open the checklist again.", criteria: ["The completed task remains checked."] },
};

test("delivery acceptance persists exact-revision decisions, completion, and private portfolio evidence", async context => {
  const db = new PrismaClient();
  const fixture = await acceptanceFixture(db);
  const { ids } = fixture;
  const receipts: string[] = [];
  const user = (id: string) => async () => projectAuthUser(await db.user.findUniqueOrThrow({ where: { id }, select: authUserSelect }));
  let greenHead = "";
  const adapter = createMockDeliveryAdapter(pull => ({
    ...pull, ...(pull.headSha === greenHead ? { ci: { sha: greenHead, status: "PASSED" }, gitleaks: { sha: greenHead, status: "PASSED" } } : {}),
  }));
  let failMerge = false;
  const delivery = (id: string) => createDeliveryService(db, user(id), { adapterFor: () => adapter });
  const acceptance = (id: string) => createAcceptanceService(db, user(id), {
    reviewDelivery: async (tx, assignment) => {
      const result = await delivery(id).reviewDelivery(tx, assignment);
      return { ...result, merge: async (head, acceptedAt) => {
        if (failMerge) throw new Error("Synthetic merge outage");
        return result.merge(head, acceptedAt);
      } };
    },
    reconcileRelease: delivery(id).reconcileRelease,
  });
  const reviewer = acceptance(ids.reviewer);
  const owner = acceptance(ids.owner);
  const builder = delivery(ids.general);
  const claims = createClaimService(db, user(ids.general), { allowLocalSandbox: true });
  try {
    const project = await fixture.project();
    await db.project.update({ where: { id: project.id }, data: { hasDefectWindow: true } });
    await claims.claim(project.opaqueSlug, project.version, true);
    const assignment = await db.projectAssignment.findFirstOrThrow({ where: { projectId: project.id } });
    await builder.provision(assignment.id);
    await builder.sync(assignment.id, 1);
    const current = () => db.project.findUniqueOrThrow({ where: { id: project.id } });
    const pull = () => db.pullRequestReference.findUniqueOrThrow({ where: { assignmentId: assignment.id } });
    const initialHead = (await pull()).headSha;
    await builder.submit(assignment.id, initialHead);
    const alerts = (id: string) => createAlertService(db, user(id));
    const approve = async (sha: string) => reviewer.decideReview(project.id, (await current()).version, sha, approval);
    const revise = async (note: string) => owner.decideOwner(project.id, (await current()).version, { decision: "REVISE", note });

    await context.test("assigned review, owner and historical builder scopes are enforced", async () => {
      assert.ok((await reviewer.reviewQueue()).some(row => row.id === project.id));
      assert.ok((await alerts(ids.reviewer).read("REVIEWER")).items.some(item => item.id === `delivery:${project.id}`));
      await assert.rejects(owner.owner(project.id), AcceptanceUnavailable);
      await db.userRole.create({ data: { userId: ids.general, role: "ADMIN" } });
      await assert.rejects(acceptance(ids.general).review(project.id), AcceptanceUnavailable);
      await assert.rejects(acceptance(ids.general).decideReview(project.id, (await current()).version, initialHead, approval), AcceptanceUnavailable);
      await assert.rejects(acceptance(ids.partner).owner(project.id), AcceptanceUnavailable);
      assert.equal(await approve("7".repeat(40)), false);
      await assert.rejects(reviewer.decideReview(project.id, (await current()).version, initialHead, {
        ...approval, summary: { ...approval.summary, criteria: ["First", "Unexpected"] },
      }), AcceptanceInputError);
    });

    await context.test("both reviewers and owners can send work back, with private feedback and resubmission", async () => {
      assert.equal(await reviewer.decideReview(project.id, (await current()).version, initialHead, {
        decision: "CHANGES", criterion: 1, rationale: "The task was cleared.", nextStep: "Save changes before closing the checklist.",
      }), true);
      assert.equal((await current()).state, "CHANGES_REQUESTED");
      assert.match((await builder.read())?.changeFeedback ?? "", /Criterion 1/);
      assert.ok((await alerts(ids.general).read("DEVELOPER")).items.some(item => item.id === `revision:${assignment.id}`));
      assert.equal((await pull()).submittedHeadSha, null);
      assert.equal(await builder.submit(assignment.id, initialHead), true);
      assert.equal(await approve(initialHead), true);
      assert.ok((await alerts(ids.owner).read("PROBLEM_OWNER")).items.some(item => item.id === `delivery:${project.id}`));
      const page = await owner.owner(project.id);
      assert.equal(page.kind, "review");
      assert.doesNotMatch(JSON.stringify(page), /PRIVATE_|Gitleaks|github|rationale/);
      assert.equal(await revise("The list should keep the check mark when I open it again."), "REVISED");
      assert.match((await builder.read())?.changeFeedback ?? "", /keep the check mark/);
      assert.equal(await db.review.count({ where: { projectId: project.id, decision: "APPROVED", isInvalidated: false } }), 0);
      assert.equal(await builder.submit(assignment.id, initialHead), true);
      assert.equal(await approve(initialHead), true);
    });

    await context.test("a SHA change invalidates both gates even after owner acceptance was persisted", async () => {
      failMerge = true;
      assert.equal(await owner.decideOwner(project.id, (await current()).version, { decision: "ACCEPT", confirmed: true }), "PENDING");
      assert.equal(await db.contributionRecord.count({ where: { projectId: project.id } }), 0);
      const staleVersion = (await current()).version;
      const record = await pull();
      const repository = await db.repositoryReference.findUniqueOrThrow({ where: { projectId: project.id } });
      greenHead = "b".repeat(40);
      const receipt = randomUUID();
      receipts.push(receipt);
      await builder.webhook(receipt, "pull_request", {
        kind: "pull", repositoryId: repository.githubRepoId, pullId: record.githubPrId, number: 1,
        observation: { headSha: greenHead, state: "OPEN", draft: false }, updatedAt: new Date(),
      });
      assert.equal((await current()).state, "IN_PROGRESS");
      assert.equal(await db.acceptanceRecord.count({ where: { projectId: project.id, decision: "ACCEPTED", isInvalidated: true } }), 1);
      await assert.rejects(owner.decideOwner(project.id, staleVersion, { decision: "FINISH" }), AcceptanceUnavailable);
      assert.equal(await builder.submit(assignment.id, initialHead), false);
      assert.equal(await builder.submit(assignment.id, greenHead), true);
      assert.equal(await approve(greenHead), true);
      failMerge = false;
    });

    await context.test("confirmed merge completes once and records only neutral, opt-in portfolio evidence", async () => {
      const version = (await current()).version;
      const results = await Promise.allSettled([
        owner.decideOwner(project.id, version, { decision: "ACCEPT", confirmed: true }),
        owner.decideOwner(project.id, version, { decision: "ACCEPT", confirmed: true }),
      ]);
      assert.ok(results.some(result => result.status === "fulfilled" && result.value === "COMPLETED"));
      const completed = await current();
      assert.equal(completed.state, "COMPLETED");
      const claim = await db.projectAssignment.findUniqueOrThrow({ where: { id: assignment.id }, include: { accessGrant: true } });
      assert.equal(claim.status, "COMPLETED");
      assert.equal(claim.identityUnlocked, false);
      assert.equal(claim.accessGrant?.status, "REVOKED");
      assert.equal((await pull()).state, "MERGED");
      const records = await db.contributionRecord.findMany({ where: { projectId: project.id }, include: { milestones: true } });
      assert.equal(records.length, 1);
      const [record] = records;
      assert.equal(record.acceptedSha, greenHead);
      assert.match(record.mergeCommitSha ?? "", /^[0-9a-f]{40}$/);
      assert.ok(record.technicalReviewId && record.ownerAcceptanceId);
      assert.deepEqual(new Set(record.milestones.map(milestone => milestone.milestone)), new Set(["TECHNICAL_REVIEW_PASSED", "STAKEHOLDER_ACCEPTED"]));
      const handoff = await db.repositoryHandoff.findUniqueOrThrow({ where: { projectId: project.id } });
      assert.equal(handoff.defectWindowEndsAt?.getTime(), completed.completedAt!.getTime() + 14 * 86400000);
      assert.equal(await db.auditEvent.count({ where: { entityId: assignment.id, action: "DELIVERY_COMPLETED" } }), 1);
      const portfolio = createPortfolioService(db, user(ids.general));
      assert.equal((await portfolio.list())[0].synthetic, true);
      await assert.rejects(portfolio.setShare(record.id, true));
      assert.deepEqual(await createPortfolioService(db, user(ids.partner)).list(), []);
      await db.contributionRecord.update({ where: { id: record.id }, data: { synthetic: false } });
      await portfolio.setShare(record.id, true);
      const share = await db.verificationShare.findUniqueOrThrow({ where: { contributionId: record.id } });
      const view = await portfolio.verify(share.opaqueToken);
      assert.equal(view?.contribution.neutralTitle, "Shift checklist");
      assert.doesNotMatch(JSON.stringify(view), /PRIVATE_|github|acceptedSha|specVersion|prNumber|developerId/);
      await portfolio.setShare(record.id, false);
      assert.equal(await portfolio.verify(share.opaqueToken), null);
    });
  } finally {
    await db.processedWebhookEvent.deleteMany({ where: { deliveryId: { in: receipts } } });
    await fixture.cleanup();
    await db.$disconnect();
  }
});
