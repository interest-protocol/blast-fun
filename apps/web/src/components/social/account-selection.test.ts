import assert from "node:assert/strict";
import test from "node:test";

import { blastAccountEntry, blastAccountOffer, selectedAccountSession } from "./account-selection.ts";

/** Social UI-08: what the Accounts menu offers a wallet session. */

test("a wallet session sees its own Blast account signed out, and is offered one only when it has none", () => {
  const live = { active: "wallet", privyReady: true, privySignedIn: false } as const;
  assert.equal(blastAccountOffer({ ...live, hasXOrGoogleSignIn: true }), "signed-out");
  assert.equal(blastAccountOffer({ ...live, hasXOrGoogleSignIn: false }), "add");
  // Not loaded, or a server from before the field: neither entry beats the wrong one.
  assert.equal(blastAccountOffer({ ...live, hasXOrGoogleSignIn: null }), null);
  // A live Privy session already has its own row, and the Privy selection its own menu.
  assert.equal(blastAccountOffer({ ...live, hasXOrGoogleSignIn: true, privySignedIn: true }), null);
  assert.equal(blastAccountOffer({ ...live, active: "privy", hasXOrGoogleSignIn: true }), null);
  assert.equal(blastAccountOffer({ ...live, hasXOrGoogleSignIn: true, privyReady: false }), null);
});

test("the signed-out row carries the X handle and the account's embedded address", () => {
  const embedded = `0x${"1".repeat(64)}`;
  const slush = `0x${"2".repeat(64)}`;
  const entry = blastAccountEntry({
    x_handle: "blast__jose",
    wallets: [
      { address: slush, kind: "slush", linked_at_ms: 2 },
      { address: embedded, kind: "embedded", linked_at_ms: 1 },
    ],
  });
  assert.deepEqual(entry, { name: "X", handle: "blast__jose", address: embedded });

  // Google or email signs in with no handle, so the account is named for itself.
  const noHandle = blastAccountEntry({ x_handle: null, wallets: [{ address: slush, kind: "slush", linked_at_ms: 2 }] });
  assert.deepEqual(noHandle, { name: "Blast account", handle: null, address: null });
  assert.deepEqual(blastAccountEntry(null), { name: "Blast account", handle: null, address: null });
});

test("the remembered session is read from the cookie, and anything else is no preference", () => {
  assert.equal(selectedAccountSession("a=1; blast_active_account=wallet; b=2"), "wallet");
  assert.equal(selectedAccountSession("blast_active_account=privy"), "privy");
  assert.equal(selectedAccountSession("blast_active_account=other"), null);
  assert.equal(selectedAccountSession(""), null);
});
