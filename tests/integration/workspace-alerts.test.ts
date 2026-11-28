import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { loadEnvConfig } from "@next/env";
import { PrismaClient, type RoleType } from "@prisma/client";
import { questions } from "../../src/lib/discovery";
import { createInterviewService } from "../../src/server/discovery/interview";
import { createReviewService } from "../../src/server/review/service";
import { createAlertService } from "../../src/server/workspace/alerts";
import { createOwnerService } from "../../src/server/discovery/owner-service";
import { createDraftTokens } from "../../src/server/discovery/draft-token";
import { createProfileService } from "../../src/server/discovery/project-profile";

loadEnvConfig(process.cwd());

test("live actionable alerts and immutable clarification responses in PostgreSQL", async context => {
  const db = new PrismaClient();
  const [owner, stranger, reviewer, otherReviewer, admin, builder] = Array.from({ length: 6 }, () => randomUUID());
  const users: string[] = [owner, stranger, reviewer, otherReviewer, admin, builder];
  const roles: RoleType[][] = [["PROBLEM_OWNER"], ["PROBLEM_OWNER"], ["REVIEWER"], ["REVIEWER"], ["ADMIN"], ["DEVELOPER"]];
  const [org, needsInfo, pending] = Array.from({ length: 3 }, () => randomUUID());
  const [id, escalation, foreign, noConsent, ownReview] = Array.from({ length: 5 }, () => randomUUID());
  const submissions = [id, escalation, foreign, noConsent, ownReview];
  const resolve = (id: string, currentRoles?: RoleType[]) => async () => ({ id, email: `${id}@civicspec.local`, displayName: "Synthetic Alert Test", roles: currentRoles ?? roles[users.indexOf(id)] });
  const alerts = (id: string) => createAlertService(db, resolve(id));
  const review = createReviewService(db, resolve(reviewer));
  const interview = createInterviewService(db, resolve(owner));
  try {
    for (const [index, userId] of users.entries()) await db.user.create({ data: {
      id: userId, email: `${userId}@civicspec.local`, displayName: "Synthetic Alert Test", roles: { create: roles[index].map(role => ({ role })) },
      priorityEligibility: { create: { attestationNote: "PRIVATE_PRIORITY_SENTINEL" } },
      partnerReferrals: { create: { partnerOrgName: "PRIVATE_REFERRAL_SENTINEL" } },
    } });
    for (const organizationId of [org, needsInfo, pending]) await db.organization.create({ data: {
      id: organizationId, legalName: "PRIVATE_ORGANIZATION_SENTINEL", category: "COMMUNITY_GROUP", noncommercialAttest: true,
      eligibilityStatus: organizationId === org ? "VERIFIED" : organizationId === needsInfo ? "NEEDS_INFO" : "PENDING",
      members: { create: { userId: organizationId === pending ? stranger : owner } },
    } });
    for (const submissionId of submissions) await db.problemSubmission.create({ data: {
      id: submissionId, ownerId: submissionId === foreign ? stranger : submissionId === ownReview ? reviewer : owner,
      organizationId: org, title: submissionId === foreign ? "FOREIGN_TITLE_SENTINEL" : "Synthetic actionable request",
      privacyNoticeAckAt: submissionId === noConsent ? null : new Date(),
      state: submissionId === escalation ? "DRAFT" : "SUBMITTED", aiEscalationReason: submissionId === escalation ? "CONTEXT_OVERFLOW" : null,
      sourceRecords: { create: questions.map((question, i) => ({ sequenceNumber: i + 1, inputMode: "WIZARD", authorRole: "STAKEHOLDER",
        authorUserId: owner, content: "PRIVATE_SOURCE_SENTINEL", questionKey: question.key, questionText: question.text, questionVersion: "original-v1" })) },
    } });

    await context.test("staff alerts omit transcripts, identities, confidential records, self reviews, and unacknowledged drafts", async () => {
      const staff = await alerts(reviewer).read();
      for (const requestId of [id, escalation, foreign]) assert.ok(staff.items.some(item => item.id === `review:${requestId}`));
      assert.ok(staff.items.some(item => item.id === `attestation:${pending}`));
      assert.ok(!staff.items.some(item => item.id === `review:${noConsent}` || item.id === `review:${ownReview}`));
      assert.ok(!/PRIVATE_|FOREIGN_TITLE|PriorityEligibility|PartnerReferral/.test(JSON.stringify(staff)));
      const unclaimed = staff.items.find(item => item.id === `review:${id}`)!;
      assert.equal(unclaimed.href, `/app/review?request=${id}`);
      assert.deepEqual((await review.queue(1, id)).requests.map(row => row.id), [id]);
      assert.deepEqual(await alerts(builder).read(), { role: "DEVELOPER", items: [], total: 0 });
    });

    await context.test("owner alerts are scoped; staff assignment and latest feedback control the handoff", async () => {
      await review.claim(id);
      await review.clarify(id, { version: (await review.read(id)).version, feedback: "Who maintains the checklist?" });
      const ownerAlerts = await alerts(owner).read();
      const clarification = ownerAlerts.items.find(item => item.id === `owner:${id}`)!;
      assert.match(clarification.title, /Synthetic actionable request/);
      assert.equal(clarification.preview, "Who maintains the checklist?");
      assert.equal(clarification.href, `/app/submissions/${id}#clarification-response`);
      assert.ok(ownerAlerts.items.some(item => item.id === `eligibility:${needsInfo}`));
      assert.ok(!/FOREIGN_|PRIVATE_|priorityEligibility|partnerReferral/.test(JSON.stringify(ownerAlerts)));
      assert.ok(!(await alerts(stranger).read()).items.some(item => item.id === `owner:${id}`));
      assert.ok(!(await alerts(reviewer).read()).items.some(item => item.id === `review:${id}`));
      await assert.rejects(createInterviewService(db, resolve(stranger)).change(id, {
        requestId: randomUUID(), revision: 3, mode: "WIZARD", step: 5, clarification: "Unauthorized",
      }));
    });

    await context.test("saved responses append verbatim records, retry once, preserve blockers, and supersede explicitly", async () => {
      const view = await interview.read(id);
      assert.equal(view.clarification?.feedback, "Who maintains the checklist?");
      const input = { requestId: randomUUID(), revision: view.revision, mode: view.mode, step: view.step, responseForm: true, clarification: "  The coordinator.\nOriginal wording.  " };
      const saved = await interview.change(id, input);
      const replay = await interview.change(id, input);
      assert.equal(saved.sources.length, 5); assert.equal(replay.sources.length, 5);
      assert.equal(saved.state, "CLARIFICATION_REQUIRED");
      assert.equal(saved.mode, view.mode);
      assert.equal(saved.sources.at(-1)?.inputMode, "WIZARD");
      assert.equal(saved.sources.at(-1)?.content, input.clarification);
      assert.equal(saved.sources.at(-1)?.questionText, view.clarification?.feedback);
      assert.equal(saved.sources.at(-1)?.questionVersion, "review-clarification-v1");
      assert.ok((await alerts(owner).read()).items.some(item => item.id === `owner:${id}`));
      await assert.rejects(interview.change(id, { ...input, requestId: randomUUID(), clarification: "Stale" }), /changed in another session/);
      const revised = await interview.change(id, { ...input, requestId: randomUUID(), revision: saved.revision, clarification: "The shift lead maintains it." });
      assert.equal(revised.sources.at(-2)?.content, input.clarification);
      assert.equal(revised.sources.at(-2)?.supersededById, revised.sources.at(-1)?.id);
      const response = await db.discoverySourceRecord.findUniqueOrThrow({ where: { id: revised.sources.at(-1)!.id } });
      assert.equal(response.authorUserId, owner);
    });

    await context.test("failed eligibility and missing fields roll back; a combined correction and resubmission clears the owner alert", async () => {
      const view = await interview.read(id);
      const first = view.sources[0];
      const payload = { requestId: randomUUID(), revision: view.revision, mode: view.mode, step: view.step, responseForm: true,
        clarification: "The lead maintains it after handoff.", answer: { key: "need", content: "A shift checklist for volunteers.", replaces: first.id }, submit: true };
      await db.organization.update({ where: { id: org }, data: { eligibilityStatus: "NEEDS_INFO" } });
      await assert.rejects(interview.change(id, payload), /must be verified/);
      assert.equal((await interview.read(id)).sources.length, view.sources.length);
      await db.organization.update({ where: { id: org }, data: { eligibilityStatus: "VERIFIED" } });
      await assert.rejects(interview.change(id, { ...payload, answer: { ...payload.answer, content: "I don’t know yet." } }), /unanswered sections/);
      const results = await Promise.all([interview.change(id, payload), interview.change(id, payload)]);
      assert.ok(results.every(result => result.state === "SUBMITTED"));
      const saved = results[0];
      assert.equal(saved.mode, view.mode);
      assert.equal(saved.sources.find(source => source.content === "A shift checklist for volunteers.")?.inputMode, "WIZARD");
      assert.equal(saved.sources.find(source => source.id === first.id)?.content, "PRIVATE_SOURCE_SENTINEL");
      assert.ok(saved.sources.find(source => source.id === first.id)?.supersededById);
      assert.equal((await alerts(owner).read()).items.some(item => item.id === `owner:${id}`), false);
      const reviewerAlert = (await alerts(reviewer).read()).items.find(item => item.id === `review:${id}`)!;
      assert.equal(reviewerAlert.title, "Owner clarification received");
      assert.equal(reviewerAlert.href, `/app/review/${id}`);
      assert.equal((await alerts(otherReviewer).read()).items.some(item => item.id === `review:${id}`), false);
      assert.ok((await alerts(admin).read()).items.some(item => item.id === `review:${id}`));
      assert.equal(await db.auditEvent.count({ where: { entityId: id, action: "DISCOVERY_CLARIFICATION_SUBMITTED" } }), 1);
      assert.equal(await db.project.count({ where: { submissionId: id } }), 0);
    });

    await context.test("resolution and revoked privileges update alerts immediately", async () => {
      await db.organization.update({ where: { id: needsInfo }, data: { eligibilityStatus: "PENDING" } });
      assert.ok(!(await alerts(owner).read()).items.some(item => item.id === `eligibility:${needsInfo}`));
      await db.userRole.deleteMany({ where: { userId: reviewer } });
      assert.deepEqual(await alerts(reviewer).read(), { role: null, items: [], total: 0 });
      await db.user.update({ where: { id: owner }, data: { isSuspended: true } });
      await assert.rejects(alerts(owner).read());
    });
  } finally {
    await db.auditEvent.deleteMany({ where: { entityId: { in: [...submissions, org, needsInfo, pending] } } });
    await db.problemSubmission.deleteMany({ where: { id: { in: submissions } } });
    await db.organization.deleteMany({ where: { id: { in: [org, needsInfo, pending] } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  }
});

test("organization members and direct owners share one actionable scope, with active-role isolation", async () => {
  const db = new PrismaClient();
  const users: string[] = Array.from({ length: 4 }, () => randomUUID());
  const [author, member, reviewer, outsider] = users;
  const [organizationId, externalOrg] = [randomUUID(), randomUUID()];
  const ids = Array.from({ length: 4 }, () => randomUUID());
  const [shared, direct, unclaimed, assigned] = ids;
  const roles: RoleType[][] = [["PROBLEM_OWNER"], ["PROBLEM_OWNER", "REVIEWER", "ADMIN"], ["REVIEWER"], ["PROBLEM_OWNER"]];
  const resolve = (id: string) => async () => ({ id, email: `${id}@civicspec.local`, displayName: "Synthetic Organization Member", roles: roles[users.indexOf(id)] });
  const alertService = createAlertService(db, resolve(member));
  try {
    for (const [i, id] of users.entries()) await db.user.create({ data: { id, email: `${id}@civicspec.local`, displayName: "Synthetic Organization Member",
      roles: { create: roles[i].map(role => ({ role })) }, preference: { create: { activeRole: roles[i][0] } } } });
    for (const [id, userId] of [[organizationId, member], [externalOrg, outsider]]) await db.organization.create({ data: {
      id, legalName: "Synthetic shared organization", category: "COMMUNITY_GROUP", noncommercialAttest: true, eligibilityStatus: "VERIFIED", members: { create: { userId } },
    } });
    for (const id of ids) await db.problemSubmission.create({ data: {
      id, title: id === shared ? "Website shared with an organization" : `Synthetic ${id}`,
      ownerId: id === direct ? member : id === shared ? author : outsider,
      organizationId: id === shared ? organizationId : id === direct ? null : externalOrg,
      privacyNoticeAckAt: new Date(), state: id === direct ? "CLARIFICATION_REQUIRED" : id === shared ? "SUBMITTED" : "SPECIFICATION_REVIEW",
      intakeReviewerId: id === assigned ? reviewer : null,
      sourceRecords: { create: questions.map((question, i) => ({ sequenceNumber: i + 1, authorRole: "STAKEHOLDER", authorUserId: author,
        inputMode: "WIZARD", questionKey: question.key, questionText: question.text, content: "A saved noncommercial discovery answer." })) },
    } });
    const review = createReviewService(db, resolve(reviewer));
    await review.claim(shared);
    await review.clarify(shared, { version: (await review.read(shared)).version, feedback: "Which pages should the Website include?" });
    const owner = createOwnerService(db, resolve(member), createDraftTokens("synthetic-alert-regression-secret-123456789"));
    const ownerAlerts = await alertService.read();
    assert.equal(ownerAlerts.role, "PROBLEM_OWNER");
    assert.deepEqual(new Set(ownerAlerts.items.map(item => item.id)), new Set([`owner:${shared}`, `owner:${direct}`]));
    assert.ok((await owner.list()).submissions.some(item => item.id === shared));
    assert.equal((await owner.get(shared)).id, shared);
    assert.match(ownerAlerts.items.find(item => item.id === `owner:${shared}`)!.preview, /Which pages/);
    assert.equal((await createProfileService(db, resolve(member)).read(shared)).editable, true);
    assert.ok(!(await createAlertService(db, resolve(outsider)).read()).items.some(item => item.id === `owner:${shared}`));
    await assert.rejects(alertService.read("DEVELOPER"));
    const reviewerAlerts = await alertService.read("REVIEWER");
    assert.equal(reviewerAlerts.role, "REVIEWER");
    assert.ok(reviewerAlerts.items.some(item => item.id === `review:${unclaimed}`));
    assert.ok(!reviewerAlerts.items.some(item => item.id === `review:${assigned}` || item.id === `review:${shared}` || item.id.startsWith("owner:")));
    assert.ok((await alertService.read("ADMIN")).items.some(item => item.id === `review:${assigned}`));
    await assert.rejects(createReviewService(db, resolve(member)).claim(shared));
    const interview = createInterviewService(db, resolve(member));
    const before = await interview.read(shared);
    const result = await interview.change(shared, { requestId: randomUUID(), revision: before.revision, mode: before.mode, step: before.step,
      responseForm: true, clarification: "The Website needs a home page and a contact page.", submit: true });
    assert.equal(result.state, "SUBMITTED");
    assert.equal(result.sources.at(-1)?.content, "The Website needs a home page and a contact page.");
    assert.ok(!(await alertService.read()).items.some(item => item.id === `owner:${shared}`));
    await db.organizationMember.deleteMany({ where: { organizationId, userId: member } });
    await assert.rejects(owner.get(shared));
    assert.equal((await interview.read(shared)).canEdit, false);
    await assert.rejects(createProfileService(db, resolve(member)).read(shared));
    await assert.rejects(interview.change(shared, { requestId: randomUUID(), revision: result.revision, mode: before.mode, step: before.step }));
  } finally {
    await db.auditEvent.deleteMany({ where: { entityId: { in: ids } } });
    await db.problemSubmission.deleteMany({ where: { id: { in: ids } } });
    await db.organization.deleteMany({ where: { id: { in: [organizationId, externalOrg] } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  }
});
