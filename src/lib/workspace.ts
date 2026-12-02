import type { RoleType } from "@prisma/client";
import { builderDeliveryPath, builderProjectsPath } from "./builder";
import { contributionsPath, verificationQueuePath } from "./acceptance";
import { adminAuditPath, adminReportsPath, adminUsersPath } from "./governance";

export const workspaceRoles: readonly RoleType[] = ["ADMIN", "REVIEWER", "PROBLEM_OWNER", "DEVELOPER"];
export const roleNames: Record<RoleType, string> = { ADMIN: "Administrator", REVIEWER: "Reviewer", PROBLEM_OWNER: "Problem owner", DEVELOPER: "Builder" };

export function selectWorkspaceRole(authorized: readonly RoleType[], requested: RoleType | null): RoleType | null {
  return requested && authorized.includes(requested) ? requested : workspaceRoles.find(role => authorized.includes(role)) ?? null;
}

// Presentation-only descriptions. No private data, permissions, or live counts.
export const workspaceContent: Record<RoleType, { title: string; introduction: string; next: string; sections: readonly { name: string; description: string; href?: string }[] }> = {
  PROBLEM_OWNER: {
    title: "Problem owner dashboard", introduction: "A place to turn community needs into bounded, human-reviewed projects.",
    next: "Check your noncommercial eligibility, then start a private request in chat or the guided form.",
    sections: [{ name: "Owner eligibility", description: "Submit or review your noncommercial-purpose attestation.", href: "/app/owner/eligibility" }, { name: "My submissions", description: "Resume drafts and inspect requests and child micro-projects.", href: "/app/submissions" }, { name: "New request", description: "Review the privacy notice and choose a starting discovery mode.", href: "/app/submissions/new" }, { name: "My projects", description: "Confirm child scope and follow independent project progress.", href: "/app/owner/projects" }],
  },
  DEVELOPER: {
    title: "Builder dashboard", introduction: "A place to contribute your skills and build meaningful experience.",
    next: "Check your GitHub connection, sandbox calibration, and availability for a micro-project.",
    sections: [{ name: "Readiness", description: "Review your micro-project prerequisites.", href: "/app/builder" }, { name: "Sandbox Calibration", description: "Practice a bounded change with synthetic data.", href: "/app/builder/calibration" }, { name: "Builder projects", description: "Find opportunities and manage your active claim.", href: builderProjectsPath }, { name: "Active delivery", description: "Set up your fork, track checks, and submit your deliverable.", href: builderDeliveryPath }, { name: "Contributions", description: "Inspect evidence from completed, independently reviewed work.", href: contributionsPath }],
  },
  REVIEWER: {
    title: "Reviewer dashboard", introduction: "A place for independent review and clear, actionable feedback.",
    next: "Open the specification queue to review requests, eligibility attestations, and source evidence.",
    sections: [{ name: "Specification queue", description: "Review scope, criteria, and source-supported requirements.", href: "/app/review" }, { name: "Implementation queue", description: "Review implementation evidence for the exact delivered revision.", href: verificationQueuePath }, { name: "Review history", description: "Follow your review decisions and feedback." }],
  },
  ADMIN: {
    title: "Administrator dashboard", introduction: "A place to support safe, accountable pilot operations.",
    next: "Review access changes, safety reports, and repository governance for the pilot.",
    sections: [{ name: "Specification queue", description: "Oversee intake reviews and eligibility decisions.", href: "/app/review" }, { name: "Implementation queue", description: "Verify submitted revisions against the approved scope.", href: verificationQueuePath }, { name: "People and roles", description: "Manage platform roles and confidential eligibility.", href: adminUsersPath }, { name: "Audit and governance", description: "Review consequential events and repository access cleanup.", href: adminAuditPath }, { name: "Safety reports", description: "Review private reports of unsafe work, exploitation, or misconduct.", href: adminReportsPath }],
  },
};
