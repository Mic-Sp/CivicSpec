import "server-only";
import { Buffer } from "node:buffer";
import { z } from "zod";
import { maxRequirements } from "@/lib/intake-review";

const checkedText = (limit: number) => z.string().trim().max(limit).refine(value => !value.includes("\u0000"));
const required = (limit: number) => checkedText(limit).refine(value => value.length > 0);
const id = required(128);
const list = z.array(required(400)).max(12);
const version = z.number().int().positive().max(2147483646);

const requirement = z.discriminatedUnion("origin", [
  z.object({
    origin: z.literal("SOURCE"), statement: required(700),
    sourceIds: z.array(id).min(1).max(12).refine(ids => new Set(ids).size === ids.length),
    rationale: z.literal(""),
  }).strict(),
  z.object({
    origin: z.enum(["REVIEWER", "SYSTEM"]), statement: required(700),
    sourceIds: z.array(id).length(0), rationale: required(700),
  }).strict(),
]);

export const draftSchema = z.object({
  version, title: required(160), plainLanguageSummary: required(1000), problemStatement: checkedText(1000),
  objective: checkedText(1000), targetUsers: checkedText(700), technicalStack: required(350),
  testingRequirements: checkedText(700), securityNotes: checkedText(700), documentationReqs: checkedText(700),
  definitionOfDone: checkedText(700),
  scopeInclusions: list.min(1), scopeExclusions: list.min(1), acceptanceCriteria: list.min(1),
  technicalConstraints: list, deliverables: list, templateId: id.nullable(),
  requirements: z.array(requirement).min(1).max(maxRequirements),
}).strict().refine(input => Buffer.byteLength(JSON.stringify(input)) <= 12000);

export const clarificationSchema = z.object({ version, feedback: required(1500) }).strict();

export const eligibilityDecisionSchema = z.object({
  revision: z.iso.datetime(),
  decision: z.enum(["VERIFIED", "NEEDS_INFO", "REJECTED", "DEFERRED"]),
  notes: required(1500),
}).strict();

export function mayVerifyEligibility(category: string, attested: boolean) {
  return attested && ["NONPROFIT_501C3", "COMMUNITY_GROUP", "INDIVIDUAL_NONCOMMERCIAL"].includes(category);
}
