import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { pullChecks } from "../../src/server/github/delivery-adapter";
import { checkEvidenceId, createLiveDeliveryAdapter } from "../../src/server/github/live-delivery";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const head = "a".repeat(40), base = "b".repeat(40), workflow = "c".repeat(40);
const context = {
  assignmentId: "test", identity: { id: "44", handle: "builder" },
  repository: { id: "99", owner: "approved-org", name: "project" }, workflowSha: workflow,
};
const fork = { id: "55", owner: "builder", name: "project" };
const path = "/repos/approved-org/project";

test("live adapter uses a repository-scoped App token and verifies a private personal fork with effective read access", async () => {
  const builder = { id: 44, login: "builder", type: "User" };
  const personalFork = { id: 55, name: "project", owner: builder, private: true, fork: true };
  const pr = {
    id: 11, number: 1, state: "open", draft: false, merged: false, user: builder,
    updated_at: "2026-12-01T18:00:00Z", base: { ref: "main", sha: base, repo: { id: 99, private: true } },
    head: { sha: head, repo: personalFork },
  };
  const expected = checkEvidenceId(context, 1, fork.id, head);
  const check = { external_id: expected, head_sha: head, status: "completed", conclusion: "success", app: { id: 15 } };
  let evidence = [{ ...check, id: 2, name: "Gitleaks" }, { ...check, id: 3, name: "CI" }];
  let workflowSha = workflow;
  let permission = "none";
  let invited = false;
  let invitationPermission = "read";
  let linkedFork = personalFork;
  let invitations = 0;
  let mergedBy = "delivery-app[bot]";
  let merged = false;
  let mergeCalls = 0;
  const adapter = createLiveDeliveryAdapter({
    appId: "12", checkAppId: "15", organization: "approved-org", privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    fetch: async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.origin, "https://api.github.com");
      const method = init?.method;
      assert.equal(init?.redirect, "error");
      const key = url.pathname;
      if (key === `${path}/installation`) return Response.json({ id: 6, app_slug: "delivery-app" });
      if (key === "/app/installations/6/access_tokens") {
        const headers = new Headers(init?.headers);
        assert.match(headers.get("authorization")!, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
        const scoped = JSON.parse(String(init?.body));
        assert.deepEqual(scoped.repository_ids, [99]);
        if (scoped.permissions.contents === "write") {
          assert.deepEqual(scoped.permissions, { contents: "write", pull_requests: "read" });
          return Response.json({ token: "test-merge-token", expires_at: new Date(Date.now() + 600000).toISOString() });
        }
        assert.equal(scoped.permissions.contents, "read");
        assert.equal(scoped.permissions.checks, "read");
        return Response.json({ token: "test-installation-token", expires_at: new Date(Date.now() + 600000).toISOString() });
      }
      const authorization = new Headers(init?.headers).get("authorization");
      if (key.endsWith("/pulls/1/merge")) {
        assert.equal(authorization, "Bearer test-merge-token");
        assert.equal(method, "PUT");
        assert.deepEqual(JSON.parse(String(init?.body)), { sha: head, merge_method: "merge" });
        mergeCalls++;
        merged = true;
        return Response.json({ merged: true, sha: "e".repeat(40) });
      }
      if (key.endsWith("/pulls/1") && authorization === "Bearer test-merge-token") return Response.json(merged
        ? { ...pr, state: "closed", merged: true, merged_at: "2026-12-01T18:01:00Z", merged_by: { login: mergedBy, type: "Bot" }, merge_commit_sha: "e".repeat(40) }
        : pr);
      assert.equal(authorization, "Bearer test-installation-token");
      if (key === "/users/builder") return Response.json(builder);
      if (key === path) return Response.json({ id: 99, private: true, allow_forking: true, default_branch: "main", fork: false, archived: false, disabled: false });
      if (key.endsWith("/permission")) return Response.json({
        permission, user: { id: 44, permissions: { pull: permission !== "none", push: permission === "write", admin: false } },
      });
      if (key.endsWith("/invitations")) return Response.json(invited ? [{ id: 63, invitee: builder, permissions: invitationPermission }] : []);
      if (key.endsWith("/collaborators/builder") && method === "PUT") {
        assert.deepEqual(JSON.parse(String(init?.body)), { permission: "pull" });
        invited = true;
        invitations++;
        return Response.json({ id: 63, invitee: builder }, { status: 201 });
      }
      if (key.endsWith("/collaborators/builder") && method === "DELETE") {
        permission = "none";
        return new Response(null, { status: 204 });
      }
      if (key.endsWith("/forks")) return Response.json([linkedFork]);
      if (key.endsWith("/fork-pr-workflows-private-repos")) return Response.json({
        run_workflows_from_fork_pull_requests: true, send_write_tokens_to_workflows: false, send_secrets_and_variables: false,
      });
      if (key.endsWith("/pulls/1")) return Response.json(pr);
      if (key.includes("/contents/")) return Response.json({ sha: url.searchParams.get("ref") === head ? workflowSha : workflow });
      if (key.endsWith("/check-runs")) return Response.json({ check_runs: evidence });
      assert.fail(`Unexpected API route ${key}`);
    },
  });
  assert.equal(adapter.kind, "github");
  if (adapter.kind !== "github") return;
  assert.equal(await adapter.access(context), "NONE");
  assert.equal(await adapter.invite(context), true);
  assert.equal(await adapter.access(context), "INVITED");
  invitationPermission = "write";
  await assert.rejects(adapter.access(context), /read-only upstream invitation/);
  invitationPermission = "read";
  assert.equal(await adapter.invite(context), false);
  assert.equal(invitations, 1);
  permission = "read";
  invited = false;
  assert.deepEqual(await adapter.provision(context), fork);
  linkedFork = { ...personalFork, private: false };
  await assert.rejects(adapter.provision(context));
  linkedFork = personalFork;
  assert.equal(pullChecks(await adapter.readPull(context, fork, 1, null), null).verifiedHeadSha, head);
  evidence = [{ ...check, id: 4, name: "Gitleaks", app: { id: 71 } }, { ...check, id: 5, name: "CI", external_id: expected + ":different" }];
  assert.equal(pullChecks(await adapter.readPull(context, fork, 1, null), null).verifiedHeadSha, null);
  evidence = [{ ...check, id: 6, name: "Gitleaks", conclusion: "failure" }, { ...check, id: 7, name: "CI" }];
  assert.equal(pullChecks(await adapter.readPull(context, fork, 1, null), null).gitleaksStatus, "FAILED");
  workflowSha = "d".repeat(40);
  assert.equal(pullChecks(await adapter.readPull(context, fork, 1, null), null).ciStatus, "FAILED");
  const acceptedAt = new Date("2026-12-01T18:00:00Z");
  await assert.rejects(adapter.merge!(context, fork, 1, "11", "0".repeat(40), acceptedAt));
  assert.equal(await adapter.merge!(context, fork, 1, "11", head, acceptedAt), "e".repeat(40));
  assert.equal(await adapter.merge!(context, fork, 1, "11", head, acceptedAt), "e".repeat(40));
  assert.equal(mergeCalls, 1);
  mergedBy = "unrelated-automation[bot]";
  await assert.rejects(adapter.merge!(context, fork, 1, "11", head, acceptedAt));
  permission = "write";
  await assert.rejects(adapter.access(context), /read-only/);
  await assert.rejects(adapter.revoke(context), /read-only/);
  permission = "read";
  await adapter.revoke(context);
  assert.equal(await adapter.access(context), "NONE");
});
