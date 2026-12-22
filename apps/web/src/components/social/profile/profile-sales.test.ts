import { test } from "node:test";
import assert from "node:assert/strict";
import { activityTime } from "../../blast-ui/blocks/profile/activity-time.ts";
import { profileSales, walletSales } from "./profile-sales.ts";

test("Recent sales age from minutes to days and older UTC dates disambiguate calendar years", () => {
  const sold = new Date("2026-11-21T11:10:00Z");
  const after = (minutes: number) => activityTime(sold, sold.getTime() + minutes * 60000);
  assert.equal(after(0), "Just now");
  assert.equal(after(1), "1 minute ago");
  assert.equal(after(45), "45 minutes ago");
  assert.equal(after(60), "1 hour ago");
  assert.equal(after(1440), "1 day ago");
  assert.equal(after(2880), "2 days ago");
  assert.equal(after(10080), "Nov 21");
  assert.equal(activityTime(sold, Date.parse("2027-01-01T00:00:00Z")), "Nov 21, 2026");
});

test("public sales follow the profile cursor and reject wallet, foreign and unpriced rows", async t => {
  const row = { callsign: "kai", wallet: null, profitUsd: "0", timestampMs: 1789448400000, side: "sell" };
  let trade: unknown = row;
  const controller = new AbortController();
  t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) => {
    assert.equal(path, "/api/social/home/smart-money?callsign=kai&outcome=all&before=one%2Btwo");
    assert.equal(init.signal, controller.signal);
    return Response.json({ wallets: [], trades: [trade], next: null });
  });
  const read = () => profileSales("kai", "one+two", controller.signal);
  assert.deepEqual((await read()).trades, [row]);
  for (const fields of [{ callsign: "ava" }, { wallet: "0x1" }, { profitUsd: null }, { profitUsd: "unknown" }, { timestampMs: Number.MAX_SAFE_INTEGER }, { side: "buy" }]) {
    trade = { ...row, ...fields };
    await assert.rejects(read(), /Unexpected sales/);
  }
});

const WALLET = `0x${"3c".repeat(32)}`;
const OTHER = `0x${"4d".repeat(32)}`;
const sale = (wallet: string | null, callsign: string | null) => ({ wallet, callsign, side: "sell", profitUsd: "12.50", timestampMs: 1789448400000 });

test("a wallet's sales are read by address and accepted only for that address, named or not", async t => {
  let trades = [sale(WALLET, null)];
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (path: string) => {
    paths.push(path);
    return Response.json({ wallets: [{ wallet: WALLET, callsign: null }], trades, next: null });
  });
  const read = () => walletSales(WALLET, null, new AbortController().signal);
  assert.equal((await read()).trades.length, 1);
  trades = [sale(WALLET, "kai")];
  assert.equal((await read()).trades.length, 1);
  assert.equal(paths[0], `/api/social/home/smart-money?wallet=${WALLET}&outcome=all`);
  for (const row of [sale(OTHER, null), sale(null, "kai")]) {
    trades = [row];
    await assert.rejects(read(), /Unexpected sales/);
  }
});

test("only the first public account page accepts a unique list of valid wallets", async t => {
  const signal = new AbortController().signal;
  let publicWallets = [WALLET];
  let accountWallets: string[] | undefined;
  t.mock.method(globalThis, "fetch", async () => Response.json({
    wallets: [{ wallet: null, callsign: "kai" }, { wallet: null, callsign: "kai" }], trades: [], publicWallets, accountWallets, next: null,
  }));
  assert.deepEqual((await profileSales("kai", null, signal)).publicWallets, [WALLET]);
  // The account's whole list may be longer than the wallets that traded.
  accountWallets = ["1", "2", "3"].map(digit => "0x" + digit.repeat(64));
  assert.deepEqual((await profileSales("kai", null, signal)).accountWallets, accountWallets);
  accountWallets = undefined;
  await assert.rejects(profileSales("kai", "more", signal), /Unexpected profile wallets/);
  await assert.rejects(walletSales(WALLET, null, signal), /Unexpected profile wallets/);
  for (const invalid of [[WALLET, WALLET], ["0x1"]]) {
    publicWallets = invalid;
    await assert.rejects(profileSales("kai", null, signal), /Unexpected profile wallets/);
  }
});
