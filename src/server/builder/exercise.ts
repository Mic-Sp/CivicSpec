import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { calibrationExercise } from "@/lib/builder";

const pickupStatus = z.enum(["available", "waitlist"]);
const pickupRules = z.strictObject({
  minimumOpenSlots: z.number().int().min(0).max(20),
  availableStatus: pickupStatus,
  fullStatus: pickupStatus,
});

const cases = [
  { openSlots: 0, expected: "waitlist", feedback: "When zero slots are open, return waitlist." },
  { openSlots: 1, expected: "available", feedback: "A pickup with exactly one open slot must be available." },
  { openSlots: 5, expected: "available", feedback: "A pickup with several open slots must be available." },
] as const;

export function checkCalibrationSolution(source: string) {
  let input: unknown;
  try {
    if (source.length <= calibrationExercise.maxLength) input = JSON.parse(source);
  } catch {
    // Return fixed feedback without reflecting submitted content.
  }

  const rules = pickupRules.safeParse(input);
  // The exact round trip rejects duplicate keys and hidden values overwritten by JSON.parse.
  if (!rules.success || JSON.stringify(input) !== source.replace(/[ \t\r\n]/g, "")) {
    return {
      passed: false, testsPassed: false, secretsClean: false, workflowValid: false, localSolutionDigest: null,
      failureReason: "Use just the three starter fields, a whole number from 0 to 20, and the two documented status values. Remove duplicate fields, extra content, and credentials.",
    };
  }

  const failures = cases.filter(({ openSlots, expected }) =>
    (openSlots >= rules.data.minimumOpenSlots ? rules.data.availableStatus : rules.data.fullStatus) !== expected);
  const testsPassed = failures.length === 0;
  return {
    passed: testsPassed,
    testsPassed,
    secretsClean: true,
    workflowValid: true,
    localSolutionDigest: createHash("sha256").update(JSON.stringify(rules.data)).digest("hex"),
    failureReason: testsPassed ? null : failures.map(({ feedback }) => feedback).join(" "),
  };
}
