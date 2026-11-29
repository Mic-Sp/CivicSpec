import type { AnonymousInput } from "../../src/server/publication/validation";
export const safeProfile: AnonymousInput = {
  publicTitle: "Shift checklist", sanitizedProblem: "Tasks are missed during shift changes.", sanitizedObjective: "Keep completed tasks visible to the next shift.",
  sanitizedScope: "A small checklist with saved task state.", sanitizedCriteria: "Checked tasks remain checked after reload.", communityImpact: "Volunteers spend less time repeating work.",
  dependenciesSummary: "No external services or personal records.", technicalStack: "TypeScript", publicCategory: "Workflow", publicSkills: ["TypeScript"], complexity: "FOUNDATIONAL", estimatedHoursMin: 4, estimatedHoursMax: 8,
};
