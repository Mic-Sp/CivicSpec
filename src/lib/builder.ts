export const calibrationExercise = {
  version: "pickup-slots-v1",
  maxLength: 512,
  starter: JSON.stringify({ minimumOpenSlots: 2, availableStatus: "available", fullStatus: "waitlist" }, null, 2),
} as const;

export const calibrationLabels = {
  NOT_STARTED: "Not started",
  IN_PROGRESS: "In progress",
  PASSED: "Passed",
  BYPASSED: "Bypassed via verified referral",
} as const;

export type BuilderFormState = { status: "idle" | "error" | "success"; message: string };

export const activeAssignmentStatuses = ["ACTIVE", "IN_PROGRESS", "SUBMITTED_FOR_VERIFICATION"];
export const builderProjectsPath = "/app/builder/projects";
export const builderDeliveryPath = "/app/builder/active";
export const builderContextPath = `${builderDeliveryPath}/context`;
