import assert from "node:assert/strict";
import { test } from "node:test";

import { normalizeSuiAddress } from "@mysten/sui/utils";

import { AGENT_SIGN_REASONS as R } from "#web/components/blast-ui/blocks/agent/agent-sign-copy.ts";

import { approveOwnerAction, reviewReason, type ReviewInput } from "./agent-sign-flow.ts";
import type { CheckedAction, ChainView } from "./owner-action.ts";

const ai = normalizeSuiAddress("0x" + "1".repeat(64));
const main = normalizeSuiAddress("0x" + "2".repeat(64));
const vault = normalizeSuiAddress("0x" + "4".repeat(64));

const base: ReviewInput = { readFailed: false, aiFailed: false, main, walletPending: false, privyWallet: true, aiWallet: ai, ready: { kind: "ready" } };

test("the review names the first thing that blocks the press", () => {
  assert.equal(reviewReason(base), null);
  assert.equal(reviewReason({ ...base, readFailed: true, aiFailed: true }), R.read);
  assert.equal(reviewReason({ ...base, aiFailed: true }), R.aiRead);
  assert.equal(reviewReason({ ...base, aiFailed: true, privyWallet: false }), R.privy);
  assert.equal(reviewReason({ ...base, aiFailed: true, main: null }), R.noWallet);
  assert.equal(reviewReason({ ...base, main: null, walletPending: true }), R.wallet);
  assert.equal(reviewReason({ ...base, main: null }), R.noWallet);
  assert.equal(reviewReason({ ...base, privyWallet: false }), R.privy);
  assert.equal(reviewReason({ ...base, aiWallet: null, ready: null }), R.noAi);
  assert.equal(reviewReason({ ...base, aiWallet: undefined, ready: null }), R.checking);
  assert.equal(reviewReason({ ...base, ready: { kind: "alias" } }), R.alias);
  assert.equal(reviewReason({ ...base, ready: { kind: "stale" } }), R.stale);
});

const checked: CheckedAction = {
  digest: "D",
  sender: ai,
  gasBudget: 4_000_000n,
  minEpoch: 900n,
  maxEpoch: 901n,
  action: { kind: "withdraw", vault, amount: 1n },
};
const view: ChainView = { epoch: 900n, aliases: [ai, main], vaultOwner: ai };

function deps(wallet: { address: string | null; signer: string } | null, aiWallet: string | null, chain = view) {
  let signerAsked = false;
  return {
    asked: () => signerAsked,
    deps: {
      bytes: new Uint8Array(),
      checked,
      main,
      read: async () => [wallet, aiWallet, chain] as const,
      signer: () => {
        signerAsked = true;
        return null;
      },
      client: () => {
        throw new Error("no send expected");
      },
    },
  };
}

test("the press re-reads and refuses before signing when anything changed", async () => {
  const other = normalizeSuiAddress("0x" + "3".repeat(64));
  const cases = [
    // A fresh read that no longer allows the press hands back to the review.
    [deps({ address: other, signer: "privy" }, ai), null],
    [deps({ address: main, signer: "privy" }, ai, { ...view, epoch: 901n }), null],
    [deps({ address: main, signer: "privy" }, null), null],
    [deps({ address: main, signer: "external" }, ai), { phase: "error", message: "Your wallet changed. Nothing was sent." }],
    [deps(null, ai), { phase: "error", message: "Your wallet changed. Nothing was sent." }],
  ] as const;
  for (const [run, result] of cases) {
    // @ts-expect-error: the stub wallet carries only the fields the press reads.
    assert.deepEqual(await approveOwnerAction(run.deps), result);
    assert.equal(run.asked(), false);
  }
  const reads = deps({ address: main, signer: "privy" }, ai);
  // @ts-expect-error: the stub wallet carries only the fields the press reads.
  assert.deepEqual(await approveOwnerAction(reads.deps), { phase: "error", message: "Your Blast wallet is not ready. Reload and try again." });
  assert.equal(reads.asked(), true);
});
