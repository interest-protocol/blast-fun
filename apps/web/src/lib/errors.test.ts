import assert from "node:assert/strict";
import { test } from "node:test";
import { publicErrorCopy, diagnosticFor, diagnosticMessage, PublicError, publicErrorMessage, responseError, splitDiagnostic } from "./errors.ts";

test("provider messages and arbitrary codes never reach public copy", () => {
  const response = new Response(null, { status: 503, headers: { "x-request-id": "support-123" } });
  const error = responseError({ error: { code: "secret-database-url", message: "private provider token" } }, response);
  assert.match(error.message, /Code: service_unavailable/);
  assert.match(error.message, /Reference: support-123/);
  assert.doesNotMatch(error.message, /secret|database|private|token/);
  assert.doesNotMatch(publicErrorMessage(new Error("private token")), /private|token/);
});

test("known failures carry safe codes and validated support references", () => {
  const error = responseError({ error: { code: "insufficient_balance", message: "secret" } }, new Response(null, { status: 409, headers: { "x-request-id": "balance-123", "retry-after": "10" } }));
  assert.match(error.message, /Code: insufficient_balance/);
  assert.equal(error.requestId, "balance-123");
  assert.equal(error.retryAfterSeconds, 10);
  assert.equal(error.httpStatus, 409);
  assert.equal(publicErrorMessage(error), error.message);
  assert.match(new PublicError("Daily sponsorship is used up.", { code: "budget_exceeded", reason: "daily_limit" }).message, /budget_exceeded\/daily_limit/);
  assert.doesNotMatch(diagnosticMessage("Try again.", { requestId: "<script>secret</script>" }), /script|secret/);
});


test("unknown public codes use the caller's safe recovery copy", () => {
  assert.equal(publicErrorCopy("secret_provider_code", "Prices could not load. Try again."), "Prices could not load. Try again.");
  assert.equal(publicErrorCopy(null, "Prices could not load. Try again."), "Prices could not load. Try again.");
  // The paused sheet's banner says only what failed, with its code line; the note under the steps says "saved", the button says retry.
  assert.deepEqual(splitDiagnostic(diagnosticMessage(publicErrorCopy("publish_failed"), { code: "publish_failed" })), { text: "Publishing could not finish.", detail: "Code: publish_failed." });
});

test("a diagnostic message splits into its sentence and the code line it keeps visible", () => {
  assert.deepEqual(splitDiagnostic(diagnosticMessage("Prices are unavailable. Try again shortly.", { httpStatus: 503, requestId: "ref-1" })), {
    text: "Prices are unavailable. Try again shortly.",
    detail: "Code: service_unavailable. Reference: ref-1.",
  });
  assert.deepEqual(splitDiagnostic("Add native SUI to pay the network fee."), { text: "Add native SUI to pay the network fee.", detail: null });
});

test("our own sentence survives a PublicError, and still carries its code", () => {
  // `publicErrorMessage` hands back the error's message whenever it is a PublicError, so a
  // caller's sentence is dropped exactly when the server answered. That is right for a
  // generic fallback and wrong for a sentence stating something only we know: the buyer
  // vesting card promised "Showing the last known balances" and the reader never saw it.
  const sentence = "Couldn\u2019t refresh buyer vesting. Showing the last known balances.";
  const error = responseError({ error: { code: "service_unavailable" } },
    new Response(null, { status: 503, headers: { "x-request-id": "vest-9" } }));

  assert.doesNotMatch(publicErrorMessage(error, sentence), /last known balances/);
  const kept = diagnosticFor(sentence, error);
  assert.match(kept, /Showing the last known balances/);
  assert.match(kept, /Code: service_unavailable/);
  assert.match(kept, /Reference: vest-9/);

  // A plain Error carries no code of its own, so the caller's default is used.
  assert.match(diagnosticFor(sentence, new Error("private token")), /Code: request_failed/);
  assert.doesNotMatch(diagnosticFor(sentence, new Error("private token")), /private|token/);

  // A PublicError whose code is only the generic default must not clobber the caller's
  // own classification: the withdrawal paths know "wallet_rejected" and the error does not.
  const generic = new PublicError("Something failed.");
  assert.equal(generic.code, "request_failed");
  assert.match(diagnosticFor("Withdrawal cancelled. Nothing was sent.", generic, "wallet_rejected"),
    /Nothing was sent\. Code: wallet_rejected\./);
  // A specific code still wins, because it is closer to the cause than the caller's guess.
  assert.match(diagnosticFor("Withdrawal cancelled. Nothing was sent.",
    new PublicError("No.", { code: "insufficient_balance" }), "wallet_rejected"),
    /Code: insufficient_balance/);
});
