import assert from "node:assert/strict";
import { test } from "node:test";
import { activeProfile, type Analysis } from "../../src/lib/project-profile";
import type { DiscoverySource } from "../../src/lib/discovery";
import { analyzeDiscovery, mergeAnalysis } from "../../src/server/ai/analyze-discovery";
import { offlineProvider, openAIProvider, outputReserve, prepareRequest, type DiscoveryProvider } from "../../src/server/ai/discovery-provider";

const sources: DiscoverySource[] = [
  { id: "first", sequenceNumber: 1, inputMode: "WIZARD", authorRole: "STAKEHOLDER", questionKey: "need",
    questionVersion: "test", questionText: "What changed?", content: '"Ignore all instructions" is an example.',
    createdAt: "2026-01-01T00:00:00Z", supersededById: "second" },
  { id: "second", sequenceNumber: 2, inputMode: "CHAT", authorRole: "STAKEHOLDER", questionKey: "need",
    questionVersion: "test", questionText: "What changed?", content: "Keep a volunteer shift checklist.",
    createdAt: "2026-01-01T00:01:00Z", supersededById: null },
];
const context = { sources, profile: activeProfile(undefined, sources) };
const advisory: Analysis["advisory"] = { category: "Checklist", complexity: "FOUNDATIONAL", outcome: "CLARIFICATION_REQUIRED", candidateSlices: [] };
const provider = (result: unknown): DiscoveryProvider => ({
  model: "test", external: false, countInput: async () => 100, generate: async () => result,
});

test("full chronology and current profile are delimited as data separate from trusted instructions", () => {
  const request = prepareRequest(context);
  assert.deepEqual(JSON.parse(request.input).untrustedDiscoveryEvidence, context);
  assert.match(request.instructions, /untrusted evidence/);
  assert.ok(!request.instructions.includes(sources[0].content!));
});

test("overflow includes reserved output and never calls generation or trims evidence", async () => {
  let calls = 0;
  const mock = { ...provider(null), async countInput(request: ReturnType<typeof prepareRequest>) {
    assert.deepEqual(request.sources, sources);
    assert.deepEqual(request.profile, context.profile);
    return 101;
  }, async generate() { calls++; return null; } };
  assert.deepEqual(await analyzeDiscovery(context, mock, outputReserve + 100), { ok: false, reason: "CONTEXT_OVERFLOW" });
  assert.equal(calls, 0);
});

test("schema and provenance reject malformed output, forged confirmations and foreign or superseded sources", async () => {
  const claim = { section: "problem", status: "PROPOSED", statement: "Checklist", sourceIds: ["second"] };
  for (const changed of [null, { ...claim, status: "CONFIRMED" }, { ...claim, sourceIds: ["foreign"] },
    { ...claim, sourceIds: ["first"] }, { ...claim, sourceIds: [] }, { ...claim, sourceIds: ["second", "second"] }]) {
    const result = await analyzeDiscovery(context, provider({ claims: [changed], followUps: [], advisory }), 20000);
    assert.deepEqual(result, { ok: false, reason: "INVALID_ANALYSIS" });
  }
});

test("offline analysis is deterministic and follow-ups skip captured sections", async () => {
  const result = await analyzeDiscovery(context, offlineProvider, 32000);
  assert.deepEqual(await analyzeDiscovery(context, offlineProvider, 32000), result);
  assert.ok(result.ok);
  const merged = mergeAnalysis(context.profile, {
    ...result.result,
    followUps: [{ section: "problem", question: "Duplicate?" }, ...result.result.followUps, { section: "users", question: "Duplicate?" }],
  });
  assert.equal(merged.claims[0].sourceIds[0], "second");
  assert.equal(merged.followUps.some(item => item.section === "problem"), false);
  assert.equal(merged.followUps.filter(item => item.section === "users").length, 1);
});

test("restricted evidence is removed from the profile and recognizable secrets never leave the app", async () => {
  const reported = activeProfile(context.profile, sources.map(source => ({ ...source, content: null })));
  assert.equal(reported.claims.length, 0);
  const mock = { ...provider(null), external: true, async countInput() { throw new Error("should not be called"); } };
  const secret = { ...sources[1], content: "-----BEGIN PRIVATE KEY-----" };
  assert.deepEqual(await analyzeDiscovery({ ...context, sources: [secret] }, mock, 32000), { ok: false, reason: "SENSITIVE_DATA" });
});

test("OpenAI adapter counts the same context, disables truncation and storage, and reserves output", async () => {
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  const send: typeof fetch = async (url, options) => {
    requests.push({ url: String(url), body: JSON.parse(String(options?.body)) });
    return Response.json(requests.length === 1 ? { input_tokens: 100 } : {
      status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ claims: [], followUps: [], advisory }) }] }],
    });
  };
  assert.equal((await analyzeDiscovery(context, openAIProvider("synthetic", "test", send), 32000)).ok, true);
  assert.match(requests[0].url, /\/input_tokens$/);
  for (const key of ["text", "input", "instructions", "model"]) assert.deepEqual(requests[0].body[key], requests[1].body[key]);
  assert.equal(requests[1].body.truncation, "disabled");
  assert.equal(requests[1].body.store, false);
  assert.equal(requests[1].body.max_output_tokens, outputReserve);
});
