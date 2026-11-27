import type { RoleType, SubmissionState } from "@prisma/client";

export function hasIntakeReviewRole(roles: readonly RoleType[]) {
  return roles.includes("REVIEWER") || roles.includes("ADMIN");
}

export function ownerCanEditDiscovery(state: SubmissionState) {
  return state === "DRAFT" || state === "CLARIFICATION_REQUIRED";
}

export const specificationFields = {
  title: "Specification title",
  plainLanguageSummary: "Plain-language summary",
  problemStatement: "Problem statement",
  objective: "Objective",
  targetUsers: "Target users",
  technicalStack: "Technical stack",
  testingRequirements: "Testing requirements",
  securityNotes: "Security and privacy notes",
  documentationReqs: "Documentation and handoff",
  definitionOfDone: "Definition of done",
} as const;

export const boundedListFields = {
  scopeInclusions: "In scope",
  scopeExclusions: "Out of scope",
  acceptanceCriteria: "Acceptance criteria",
  technicalConstraints: "Technical constraints",
  deliverables: "Deliverables",
} as const;

export type DraftRequirement = {
  statement: string;
  origin: "SOURCE" | "REVIEWER" | "SYSTEM";
  sourceIds: string[];
  rationale: string;
};

export type ReviewDraftInput = Record<keyof typeof specificationFields, string>
  & Record<keyof typeof boundedListFields, string[]> & {
    version: number;
    templateId: string | null;
    requirements: DraftRequirement[];
  };

export const maxRequirements = 16;
