import type { SafetyReportCategory, SafetyReportStatus, VerificationStatus } from "@prisma/client";

export const adminUsersPath = "/app/admin/users";
export const adminAuditPath = "/app/admin/audit";
export const adminReportsPath = "/app/admin/reports";
export const safetyReportPath = "/app/report";

export const verificationLabels: Record<VerificationStatus, string> = {
  PENDING: "Pending", NEEDS_INFO: "Needs information", VERIFIED: "Verified",
  REJECTED: "Rejected or revoked", DEFERRED: "Deferred",
};

export const safetyCategories: Record<SafetyReportCategory, string> = {
  UNSAFE_WORK: "Unsafe work", EXPLOITATION: "Exploitation", MISCONDUCT: "Misconduct",
};

export const safetyStatuses: Record<SafetyReportStatus, string> = {
  OPEN: "Open", IN_REVIEW: "In review", RESOLVED: "Resolved",
};
