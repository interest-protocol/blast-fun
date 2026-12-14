import assert from "node:assert/strict";
import test from "node:test";

import { trialInvites } from "./trial-store.ts";

test("the friends pilot defaults closed and accepts only exact numeric Telegram user IDs", () => {
  assert.equal(trialInvites().size, 0);
  assert.equal(trialInvites(" ").size, 0);
  assert.deepEqual([...trialInvites("123, 456,123")], ["123", "456"]);
  for (const raw of ["*", "0", "0123", "-123", "@friend", "123,", "123,any", "12345678901234567"]) {
    assert.throws(() => trialInvites(raw), /INVALID_TELEGRAM_TRIAL_IDS/);
  }
});
