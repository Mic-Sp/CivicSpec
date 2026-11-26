import "server-only";
import { analysisSchema, capturedSections, evidenceIds, type Analysis, type Profile } from "@/lib/project-profile";
import { outputReserve, prepareRequest, type Context, type DiscoveryProvider } from "./discovery-provider";

export type Failure = "CONTEXT_OVERFLOW" | "INVALID_ANALYSIS" | "PROVIDER_UNAVAILABLE" | "SENSITIVE_DATA";
type Outcome = { ok: true; result: Analysis } | { ok: false; reason: Failure };

export async function analyzeDiscovery(context: Context, provider: DiscoveryProvider, budget: number): Promise<Outcome> {
  const request = prepareRequest(context);
  if (budget <= outputReserve) return { ok: false, reason: "CONTEXT_OVERFLOW" };
  // Withhold recognizable credentials before sending any text to an external provider.
  if (provider.external && /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[\w-]{20,}|gh[pousr]_[\w]{20,})\b/i.test(request.input)) {
    return { ok: false, reason: "SENSITIVE_DATA" };
  }
  let generated: unknown;
  try {
    const count = await provider.countInput(request);
    if (!Number.isSafeInteger(count) || count < 0) return { ok: false, reason: "PROVIDER_UNAVAILABLE" };
    if (count + outputReserve > budget) return { ok: false, reason: "CONTEXT_OVERFLOW" };
    generated = await provider.generate(request);
  } catch {
    return { ok: false, reason: "PROVIDER_UNAVAILABLE" };
  }
  const validated = analysisSchema.safeParse(generated);
  if (!validated.success) return { ok: false, reason: "INVALID_ANALYSIS" };
  const available = evidenceIds(context.sources);
  const ungrounded = validated.data.claims.some(claim => {
    const ids = new Set(claim.sourceIds);
    const required = claim.status === "DISPUTED" ? 2 : 1;
    return ids.size !== claim.sourceIds.length || ids.size < required || [...ids].some(id => !available.has(id));
  });
  if (ungrounded) return { ok: false, reason: "INVALID_ANALYSIS" };
  return { ok: true, result: validated.data };
}

export function mergeAnalysis(before: Profile, result: Analysis): Profile {
  const confirmed = before.claims.filter(claim => claim.status === "CONFIRMED");
  const claims = [...confirmed, ...result.claims.filter(claim => !confirmed.some(item =>
    item.section === claim.section && item.statement === claim.statement))].slice(0, 60);
  const disputed = new Set(claims.filter(claim => claim.status === "DISPUTED").map(claim => claim.section));
  const captured = capturedSections({ ...before, claims: [...before.claims, ...claims] });
  const followUps = result.followUps.filter((item, index, list) =>
    (!captured.includes(item.section) || disputed.has(item.section)) &&
    list.findIndex(candidate => candidate.section === item.section) === index);
  return { format: "living-profile-v1", claims, followUps, advisory: result.advisory };
}
