import assert from "node:assert/strict";
import test from "node:test";

import {
  capsNetStorage,
  hasDailySponsorshipLimit,
  namesPresale,
  PUBLIC_SPONSOR_INTENTS,
  recordsBudgetAttempt,
  recordsCommit,
  recoversByKey,
  signingCheck,
  SPONSOR_INTENTS,
  sponsorPolicyKind,
  type SponsorIntent,
} from "./intents.ts";

// Today's behaviour, one row per intent: public route, policy, names a presale, storage cap,
// daily sponsorship limits, signing check, keyed recovery, recorded budget attempt, commit record after success.
const EXPECTED: Record<SponsorIntent, readonly unknown[]> = {
  commit: [true, "presale", true, true, true, { identity: true, pauseBit: "Commit" }, false, false, true],
  claim: [true, "presale", true, true, true, { identity: true, pauseBit: null }, false, false, false],
  settle: [true, "presale", true, true, true, { identity: true, pauseBit: null }, false, false, false],
  cancel: [true, "presale", true, true, true, { identity: true, pauseBit: null }, false, false, false],
  reward_claim: [true, "presale", true, true, true, { identity: true, pauseBit: null }, false, false, false],
  withdraw: [true, "withdraw", false, true, false, { identity: false }, false, false, false],
  trade: [false, "trusted", false, false, false, { identity: true, pauseBit: null }, false, false, false],
  perp: [false, "trusted", false, false, false, { identity: false }, false, false, false],
  bridge_out: [false, "bridge_out", false, true, false, { identity: false }, true, true, false],
  create: [false, "trusted", false, false, true, { identity: true, pauseBit: null }, false, false, false],
  vesting: [false, "trusted", false, false, true, { identity: true, pauseBit: null }, false, false, false],
  creator_caps: [false, "trusted", false, false, true, { identity: true, pauseBit: null }, false, false, false],
  launch_claim: [false, "trusted", false, false, true, { identity: true, pauseBit: null }, false, false, false],
  promote: [false, "withdraw", false, true, false, { identity: false }, true, false, false],
  coin_name: [false, "withdraw", false, true, false, { identity: false }, true, false, false],
};

test("each intent uses its configured sponsorship policy", () => {
  assert.deepEqual(Object.keys(SPONSOR_INTENTS), Object.keys(EXPECTED));
  for (const intent of Object.keys(EXPECTED) as SponsorIntent[]) {
    assert.deepEqual(
      [
        PUBLIC_SPONSOR_INTENTS.includes(intent as never),
        sponsorPolicyKind(intent),
        namesPresale(intent),
        capsNetStorage(intent),
        hasDailySponsorshipLimit(intent),
        signingCheck(intent),
        recoversByKey(intent),
        recordsBudgetAttempt(intent),
        recordsCommit(intent),
      ],
      EXPECTED[intent],
      intent,
    );
  }
});
