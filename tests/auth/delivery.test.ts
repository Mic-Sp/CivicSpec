import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { createMockDeliveryAdapter, pullChecks } from "../../src/server/github/delivery-adapter";
import { parseDeliveryWebhook, readWebhookBytes, verifyGitHubSignature } from "../../src/server/github/webhook";

const context = {
  assignmentId: "fixture", identity: { id: "synthetic:builder", handle: "synthetic-builder" },
  repository: { id: "synthetic:fixture", owner: "synthetic.invalid", name: "fixture" },
};

test("webhook signatures authenticate the exact raw bytes and reject malformed digests", async () => {
  const secret = "synthetic-test-signing-key";
  const body = Buffer.from('{ "delivery": "a" }');
  const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  assert.equal(verifyGitHubSignature(body, signature, secret), true);
  assert.equal(verifyGitHubSignature(Buffer.from('{"delivery":"a"}'), signature, secret), false);
  for (const invalid of [null, "sha1=invalid", "sha256=" + "a".repeat(63), signature.toUpperCase(), signature + ", invalid"]) {
    assert.equal(verifyGitHubSignature(body, invalid, secret), false);
  }
  assert.equal(verifyGitHubSignature(body, signature, ""), false);
  assert.equal(await readWebhookBytes(new Request("http://localhost", { method: "POST", body: "x".repeat(1024 * 1024 + 1) })), null);
});

test("webhook parsing normalizes identities and treats check conclusions as notification hints only", () => {
  const date = "2026-12-01T18:00:00Z";
  const sha = "1".repeat(40);
  assert.deepEqual(parseDeliveryWebhook("pull_request", {
    action: "synchronize", repository: { id: 12 }, pull_request: { id: 13, number: 6, state: "open", head: { sha }, updated_at: date },
  }), {
    kind: "pull", repositoryId: "12", pullId: "13", number: 6, observation: { headSha: sha, state: "OPEN", draft: false }, updatedAt: new Date(date),
  });
  assert.deepEqual(parseDeliveryWebhook("check_run", {
    action: "completed", repository: { id: 12 }, check_run: { head_sha: sha, conclusion: "success" },
  }), { kind: "check", repositoryId: "12", headSha: sha });
  assert.equal(parseDeliveryWebhook("push", {}), null);
  assert.throws(() => parseDeliveryWebhook("pull_request", { action: "synchronize" }));
});

test("both accepted checks must prove the exact current head, including drafts and newer observations", async () => {
  const adapter = createMockDeliveryAdapter();
  const fork = await adapter.provision(context);
  const green = await adapter.readPull(context, fork, 1, null);
  assert.deepEqual(green, await adapter.readPull(context, fork, 1, null));
  assert.equal(pullChecks(green, null).verifiedHeadSha, green.headSha);
  assert.equal(pullChecks(green, "2".repeat(40)).verifiedHeadSha, null);
  assert.equal(pullChecks({ ...green, draft: true }, null).verifiedHeadSha, null);
  assert.equal(pullChecks({ ...green, state: "CLOSED" }, null).verifiedHeadSha, null);
  assert.equal(pullChecks({ ...green, ci: { ...green.ci, sha: "3".repeat(40) } }, null).ciStatus, "PENDING");
  assert.equal(pullChecks(await adapter.readPull(context, fork, 2, null), null).gitleaksStatus, "FAILED");
  assert.equal(pullChecks(await adapter.readPull(context, fork, 3, null), null).ciStatus, "FAILED");
});
