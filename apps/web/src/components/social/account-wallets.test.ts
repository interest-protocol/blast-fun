import assert from "node:assert/strict";
import test from "node:test";

import { LIVE_WALLET, outsideWalletRows, walletMenuRows, walletTriggerText, walletValue, walletXHandle } from "./account-wallets.ts";

const address = (tag: string) => `0x${tag.padStart(64, "0")}`;
const linked = (tag: string, kind: "embedded" | "slush" | "external") => ({ address: address(tag), kind, linked_at_ms: 1 });

test("the Wallets menu lists each signable linked wallet once, never the Privy or an embedded wallet", () => {
  const wallets = [linked("a1", "embedded"), linked("b2", "slush"), linked("c3", "external"), linked("d4", "embedded"), linked("b2", "slush")];
  // The Privy wallet may arrive in a short spelling; it still matches its canonical row.
  assert.deepEqual(outsideWalletRows(wallets, "0xa1"), [
    { address: address("b2"), kind: "slush" },
    { address: address("c3"), kind: "external" },
  ]);
  assert.deepEqual(outsideWalletRows([], undefined), []);
  // The app the server recorded rides along, so the menu names the wallet without this browser's memory.
  assert.deepEqual(outsideWalletRows([{ ...linked("c3", "external"), app: "Nightly" }], null), [{ address: address("c3"), kind: "external", app: "Nightly" }]);
});

test("the Wallets menu waits on a loading session, settles on a failed read, and keeps one Disconnect column", () => {
  const wallets = [linked("b2", "slush"), linked("c3", "external")];
  const base = { active: "privy" as const, walletActive: true, privySignedIn: true, wallets, privyAddress: null, resolveExternal: () => "Nightly" };
  // Loading: the live session may be a linked row, so the rows wait; no stand-in row beside them.
  const loading = walletMenuRows({ ...base, readAddress: undefined, readPending: true });
  assert.deepEqual([loading.liveValue, loading.sessionLoading, loading.placeholderRow, loading.disconnectSlot], [LIVE_WALLET, true, false, false]);
  // A failed read: the linked rows open, still no stand-in row (it could list a wallet twice).
  const failed = walletMenuRows({ ...base, readAddress: undefined, readPending: false });
  assert.deepEqual([failed.sessionLoading, failed.placeholderRow], [false, false]);
  // Alone (no Privy session lists the linked rows), the stand-in row shows and keeps the Disconnect column.
  const alone = walletMenuRows({ ...base, active: "wallet", privySignedIn: false, readAddress: undefined, readPending: false });
  assert.deepEqual([alone.activeValue, alone.outside.length, alone.placeholderRow, alone.disconnectSlot], [LIVE_WALLET, 0, true, true]);
  const missing = walletMenuRows({ ...base, active: "wallet", privySignedIn: false, readAddress: "0xef", readPending: false });
  assert.deepEqual([missing.activeValue, missing.outside, missing.placeholderRow, missing.disconnectSlot], [LIVE_WALLET, [], true, true]);
  // Read: the live session is its linked row, which carries Disconnect.
  const live = walletMenuRows({ ...base, readAddress: "0xb2", readPending: false });
  assert.deepEqual([live.liveValue, live.activeValue, live.disconnectSlot], [walletValue(address("b2")), "privy", true]);
  // No wallet session: nothing to disconnect.
  const none = walletMenuRows({ ...base, walletActive: false, readAddress: "0xb2", readPending: false });
  assert.deepEqual([none.liveValue, none.disconnectSlot, none.outside.length], [null, false, 2]);
});

test("the switcher skips unusable links, keeps the live session and restores a reconnected app", () => {
  const wallets = [{ ...linked("c3", "external"), app: "Old app" }, linked("b2", "slush")] as const;
  const base = { active: "privy" as const, privySignedIn: true, privyAddress: null, wallets, walletActive: true, readPending: false };
  const unknown = { ...base, resolveExternal: () => null };
  assert.deepEqual(walletMenuRows({ ...unknown, readAddress: "0xb2" }).outside.map(row => row.address), [address("b2")]);
  const live = walletMenuRows({ ...unknown, readAddress: "0xc3" });
  assert.equal(live.outside[0]?.address, address("c3"));
  assert.equal(live.disconnectSlot, true);
  const restored = walletMenuRows({ ...base, readAddress: "0xb2", resolveExternal: () => "Nightly" });
  assert.equal(restored.outside[0]?.app, "Nightly");
  assert.equal(wallets[0]?.app, "Old app");
  assert.equal(walletMenuRows({ ...unknown, wallets: [linked("c3", "external")], readAddress: null }).placeholderRow, false);
});

test("an X account never offers a foreign Slush session or an unknown session placeholder", () => {
  const base = { active: "privy" as const, privySignedIn: true, privyAddress: address("a1"),
    wallets: [linked("a1", "embedded")], walletActive: true, readPending: false, resolveExternal: () => "Slush" };
  for (const readAddress of ["0xe5", undefined]) {
    const rows = walletMenuRows({ ...base, readAddress });
    assert.deepEqual(rows.outside, []);
    assert.equal(rows.placeholderRow, false);
    assert.equal(rows.disconnectSlot, false);
  }
});

test("the X wallet prefers the verified handle, then the linked username, and never names a different provider", () => {
  const user = { linkedAccounts: [{ type: "twitter_oauth", username: "connected" }] } as Parameters<typeof walletXHandle>[2];
  assert.equal(walletXHandle("X", "verified", user), "verified");
  assert.equal(walletXHandle("X", null, user), "connected");
  const twitter = { twitter: { username: "fallback" } } as Parameters<typeof walletXHandle>[2];
  assert.equal(walletXHandle("X", null, twitter), "fallback");
  assert.equal(walletXHandle("Google", "verified", user), null);
  assert.equal(walletXHandle("X", null, null), null);
});

test("the desktop account button names the wallet in use and how it signed in", () => {
  const activeWallet = { address: address("a1"), label: "0x00…00a1" };
  const user = { linkedAccounts: [{ type: "twitter_oauth", username: "kai", latestVerifiedAt: new Date(1) }] } as unknown as Parameters<typeof walletTriggerText>[0]["user"];
  assert.deepEqual(walletTriggerText({ active: "privy", activeWallet, user, verifiedHandle: null }),
    { label: "0x00…00a1", description: `@kai · ${address("a1")}`, title: address("a1") });
  assert.equal(walletTriggerText({ active: "wallet", activeWallet, user, verifiedHandle: "kai" }).description, `Sui wallet · ${address("a1")}`);
});
