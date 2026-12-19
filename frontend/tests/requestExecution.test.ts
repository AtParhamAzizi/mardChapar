import { strict as assert } from "node:assert";
import { test } from "node:test";
import { cancelledOutput, canCancelWithEscape, mergeVariableChanges, RequestFlights } from "../src/features/http/requestExecution.ts";
import { describeFailure, resendingRequiresConfirmation, safeDetails } from "../src/features/http/requestFailures.ts";
import { parseConcurrencyLimit } from "../src/features/settings/networkSettings.ts";

test("flights are independent across tabs and workspaces; stale results cannot settle a newer flight", () => {
  const flights = new RequestFlights();
  const first = flights.begin(1, 0, "first")!;
  assert.equal(flights.begin(1, 0, "duplicate"), undefined);
  assert.ok(flights.begin(1, 1, "second-tab"));
  assert.ok(flights.begin(2, 0, "second-workspace"));
  assert.equal(flights.finish(1, 0, first), true);
  const replacement = flights.begin(1, 0, "replacement")!;
  assert.equal(flights.finish(1, 0, first), false);
  assert.equal(flights.get(1, 0), replacement);
  assert.equal(flights.get(1, 1)?.id, "second-tab");
  assert.equal(flights.get(2, 0)?.id, "second-workspace");
});

test("cancellation is a neutral non-HTTP outcome and Escape yields to other controls", () => {
  const output = cancelledOutput();
  assert.equal(output.response, null);
  assert.equal(output.failure?.code, "REQUEST_CANCELLED");
  assert.equal(canCancelWithEscape("Escape", false, false), true);
  assert.equal(canCancelWithEscape("Escape", true, false), false);
  assert.equal(canCancelWithEscape("Escape", false, true), false);
  assert.equal(canCancelWithEscape("Enter", false, false), false);
});

test("script variable changes merge without undoing changes from another tab", () => {
  assert.deepEqual(mergeVariableChanges(
    { manual: "edited", removed: 2, active: { value: "current" }, otherTab: 3 },
    { manual: "original", removed: 2, active: { value: "current" } },
    { manual: "original", active: { value: "current" }, fromScript: true },
  ), { manual: "edited", active: { value: "current" }, otherTab: 3, fromScript: true });
});

test("concurrency preference accepts only integers in bounds", () => {
  for (const invalid of ["", "0", "101", "-1", "1.5", "1e1", " 1 "]) assert.equal(parseConcurrencyLimit(invalid), undefined);
  for (const valid of ["1", "10", "100"]) assert.equal(parseConcurrencyLimit(valid), Number(valid));
});

test("structured errors route to real request sections and never trigger an automatic retry", () => {
  const failure = { code: "INVALID_HEADER", stage: "validation", category: "request", message: "Check enabled headers.", retryable: false } as const;
  assert.equal(describeFailure(failure)[2], "Headers");
  assert.equal(safeDetails(failure), "INVALID_HEADER\nCategory: request\nStage: validation\nCheck enabled headers.");
  for (const method of ["POST", "PATCH", "CUSTOM", "get"]) assert.equal(resendingRequiresConfirmation(method), true);
  assert.equal(resendingRequiresConfirmation("GET"), false);
  assert.equal(resendingRequiresConfirmation("GET", "mc.request.method = 'POST'"), true);
});
