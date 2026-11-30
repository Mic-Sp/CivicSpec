import assert from "node:assert/strict";
import { test } from "node:test";
import { calibrationExercise } from "../../src/lib/builder";
import { checkCalibrationSolution } from "../../src/server/builder/exercise";
import { localBuilderSandboxEnabled } from "../../src/server/builder/service";

const solution = '{"minimumOpenSlots":1,"availableStatus":"available","fullStatus":"waitlist"}';

test("calibration checks the zero, one, and several slot cases and records a canonical fingerprint", () => {
  const passing = checkCalibrationSolution(solution);
  assert.deepEqual(passing, {
    passed: true, testsPassed: true, secretsClean: true, workflowValid: true, failureReason: null,
    localSolutionDigest: passing.localSolutionDigest,
  });
  assert.match(passing.localSolutionDigest!, /^[0-9a-f]{64}$/);
  assert.equal(checkCalibrationSolution(' { "fullStatus": "waitlist", "availableStatus": "available", "minimumOpenSlots": 1 } ').localSolutionDigest, passing.localSolutionDigest);
  assert.match(checkCalibrationSolution(calibrationExercise.starter).failureReason!, /exactly one/);
  assert.match(checkCalibrationSolution(solution.replace(":1", ":0")).failureReason!, /zero slots/);
  assert.match(checkCalibrationSolution(solution.replace(":1", ":6")).failureReason!, /several open slots/);
  assert.equal(checkCalibrationSolution(solution.replace(":1", ":2")).secretsClean, true);
});

test("calibration rejects out-of-scope fields, credentials, duplicate keys and test tampering without echoing them", () => {
  for (const unsafe of [
    solution.replace('"waitlist"', '"DO_NOT_PERSIST"'),
    solution.replace("{", '{"token":"DO_NOT_PERSIST",'),
    solution.replace("{", '{"fullStatus":"DO_NOT_PERSIST",'),
    solution.replace("{", '{"testsPassed":true,"workflowValid":true,'),
    solution.replace("{", '{"__proto__":{},'),
    solution.replace(":1", ":1.1"),
    solution + " ".repeat(calibrationExercise.maxLength),
    'console.log("DO_NOT_PERSIST")',
  ]) {
    const result = checkCalibrationSolution(unsafe);
    assert.equal(result.passed, false);
    assert.equal(result.testsPassed, false);
    assert.equal(result.secretsClean, false);
    assert.equal(result.workflowValid, false);
    assert.equal(result.localSolutionDigest, null);
    assert.doesNotMatch(JSON.stringify(result), /DO_NOT_PERSIST/);
  }
});

test("the local exercise requires loopback and explicit opt-in for a production build", () => {
  assert.equal(localBuilderSandboxEnabled("http://localhost:3001", "development", false), true);
  assert.equal(localBuilderSandboxEnabled("http://127.0.0.1:3196", "production", true), true);
  assert.equal(localBuilderSandboxEnabled("http://localhost:3001", "production", false), false);
  assert.equal(localBuilderSandboxEnabled("https://civicspec.example", "production", true), false);
  assert.equal(localBuilderSandboxEnabled("http://localhost.example", "development", true), false);
});
