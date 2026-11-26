import { z } from "zod";
import { currentAnswers, isResolved, type DiscoverySource, type QuestionKey } from "./discovery";

export const sections = {
  problem: "Problem and desired outcome",
  users: "Users and accessibility",
  workflow: "Current workflow",
  constraints: "Scope and constraints",
  success: "Success criteria",
  maintenance: "Maintenance and handoff",
} as const;
const keys = ["problem", "users", "workflow", "constraints", "success", "maintenance"] as const;
export const sectionSchema = z.enum(keys);
export type Section = z.infer<typeof sectionSchema>;
export const sectionKeys = keys;
export const sectionQuestions: Record<Section, string> = {
  problem: "What problem should this address, and what outcome would help?",
  users: "Who will use the solution, and what access or accessibility needs should we account for?",
  workflow: "How is this work done today?",
  constraints: "What must stay out of scope, and what constraints apply?",
  success: "What would you observe or test to know it works?",
  maintenance: "Who will maintain the result, and what will they need at handoff?",
};
const text = z.string().min(1).max(4000).refine(value => Boolean(value.trim()) && !value.includes("\u0000"));
const evidence = z.array(z.string().min(1).max(128)).max(12);
const baseClaim = {
  section: sectionSchema,
  statement: text,
  sourceIds: evidence,
};
export const claimSchema = z.object({
  ...baseClaim,
  status: z.enum(["CONFIRMED", "INFERRED", "PROPOSED", "DISPUTED", "UNRESOLVED"]),
}).strict();
const followUpSchema = z.object({ section: sectionSchema, question: z.string().min(1).max(400) }).strict();
const advisorySchema = z.object({
  category: z.string().min(1).max(120),
  complexity: z.enum(["FOUNDATIONAL", "INTERMEDIATE", "ADVANCED", "UNKNOWN"]),
  outcome: z.enum(["READY_FOR_SPECIFICATION", "CLARIFICATION_REQUIRED", "DECOMPOSITION_REQUIRED", "MANUAL_REVIEW", "POTENTIALLY_UNSUITABLE"]),
  candidateSlices: z.array(z.string().min(1).max(240)).max(4),
}).strict();
export const analysisSchema = z.object({
  claims: z.array(z.object({ ...baseClaim, status: z.enum(["PROPOSED", "INFERRED", "DISPUTED", "UNRESOLVED"]) }).strict()).max(24),
  followUps: z.array(followUpSchema).max(6),
  advisory: advisorySchema,
}).strict();
const profileSchema = z.object({
  format: z.literal("living-profile-v1"),
  claims: z.array(claimSchema).max(60),
  followUps: z.array(followUpSchema).max(6),
  advisory: advisorySchema.nullable(),
}).strict();
export type Profile = z.infer<typeof profileSchema>;
export type Analysis = z.infer<typeof analysisSchema>;
export type Claim = z.infer<typeof claimSchema>;

const legacyClaims = z.object({
  claims: z.array(z.object({ statement: text, status: claimSchema.shape.status, sourceIds: evidence })).max(60),
});
const legacySections: Record<string, Section> = {
  need: "problem", workflow: "workflow", scope: "constraints", handoff: "success",
  "inventory.problem": "problem", "inventory.scope": "constraints", "inventory.acceptance": "success",
};
const answerKeys: Partial<Record<Section, QuestionKey>> = { problem: "need", workflow: "workflow", constraints: "scope", success: "handoff" };

export function evidenceIds(sources: DiscoverySource[]) {
  return new Set(sources.filter(source => source.authorRole === "STAKEHOLDER" && source.content && !source.supersededById)
    .map(source => source.id));
}

export function manualClaims(sources: DiscoverySource[]): Claim[] {
  const current = currentAnswers(sources);
  const claims: Claim[] = [];
  for (const section of keys) {
    const detail = sources.findLast(source => source.questionKey === `profile.${section}` && source.authorRole === "STAKEHOLDER" && !source.supersededById);
    const key = answerKeys[section];
    const answer = detail ?? (key && current.get(key));
    if (answer && isResolved(answer)) {
      claims.push({ section, statement: answer.content!, status: detail ? "CONFIRMED" : "PROPOSED", sourceIds: [answer.id] });
    }
  }
  return claims;
}

export function activeProfile(raw: unknown, sources: DiscoverySource[]): Profile {
  const current = profileSchema.safeParse(raw);
  const available = evidenceIds(sources);
  const usable = (claim: Claim) => claim.sourceIds.length > 0 && claim.sourceIds.every(id => available.has(id));
  if (current.success) {
    const claims = current.data.claims.filter(usable);
    const advisory = !sources.some(source => source.content === null)
      && claims.length === current.data.claims.filter(claim => claim.sourceIds.length > 0).length ? current.data.advisory : null;
    return {
      ...current.data, claims: [...claims, ...manualClaims(sources).filter(claim => !claims.some(item => item.section === claim.section))].slice(0, 60),
      advisory, followUps: advisory ? current.data.followUps : [],
    };
  }
  const legacy = legacyClaims.safeParse(raw);
  const claims: Claim[] = [];
  if (legacy.success) {
    for (const claim of legacy.data.claims) {
      const key = sources.find(source => source.id === claim.sourceIds[0])?.questionKey;
      const section = key && legacySections[key];
      if (section && usable({ ...claim, section })) claims.push({ ...claim, section });
    }
  }
  return {
    format: "living-profile-v1", advisory: null, followUps: [],
    claims: [...claims, ...manualClaims(sources).filter(claim => !claims.some(item => item.section === claim.section))],
  };
}

export function capturedSections(profile: Profile) {
  return sectionKeys.filter(section => profile.claims.some(claim =>
    claim.section === section && !["DISPUTED", "UNRESOLVED"].includes(claim.status)));
}
