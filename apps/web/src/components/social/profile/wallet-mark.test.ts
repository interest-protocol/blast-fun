import assert from "node:assert/strict";
import test from "node:test";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";
import { PROFILE_PNL } from "../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { withCost } from "./use-marked-holdings.ts";
import { markWallet } from "./wallet-mark.ts";

const pnl = PROFILE_PNL;
const asset = pnl.assets[0]!;
const coin = { coin_type: asset.coin_type, balance: asset.tracked_balance, value_usd: "370.00", basis_complete: true, basis_usd: asset.basis_usd } as PortfolioCoin;

test("reprice the open lot, preserve the closed loss and cross zero exactly", () => {
  const next = markWallet(pnl, [coin]);
  assert.deepEqual(next.totals, { realized_usd: "-130.00", unrealized_usd: "130.00", total_usd: "0.00" });
  assert.equal(next.assets[0]?.total_usd, "250.00");
  assert.equal(next.assets[1], pnl.assets[1]);
  assert.equal(markWallet(pnl, [{ ...coin, value_usd: "370.01" }]).totals.total_usd, "0.01");
  assert.equal(markWallet(pnl, [{ ...coin, value_usd: "369.99" }]).totals.total_usd, "-0.01");
});

test("a lot somebody added to moves by its bought part, and a wallet's coins say which part that is", () => {
  const sent = BigInt(asset.tracked_balance);
  const mixed = { ...coin, balance: String(2n * sent), value_usd: "740.00" };
  assert.deepEqual(markWallet(pnl, [{ ...mixed, received_atoms: String(sent) }]), markWallet(pnl, [coin]));
  assert.deepEqual(markWallet(pnl, [mixed]), pnl, "a balance the record does not explain moves nothing");
  assert.equal(withCost({ coins: [mixed], pnl } as never)![0]!.received_atoms, String(sent));
  assert.equal(withCost({ coins: [{ ...mixed, balance: "1" }], pnl } as never)![0]!.received_atoms, undefined);
});

test("do not price other lots, unpriced holdings, or incomplete history", () => {
  for (const patch of [{ balance: "1" }, { basis_complete: false }, { basis_usd: null }, { value_usd: null }]) {
    assert.deepEqual(markWallet(pnl, [{ ...coin, ...patch }]), pnl);
  }
  const partial = { ...pnl, totals: { ...pnl.totals, total_usd: null } };
  assert.equal(markWallet(partial, [coin]).totals.total_usd, null);
  assert.equal(markWallet({ ...pnl, history_complete: false }, [coin]).totals.total_usd, "-170.00");
});
