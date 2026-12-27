import assert from "node:assert/strict";
import { test } from "node:test";

import type { PnlAsset, SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";

import { saleCard, walletCard } from "./share-card.ts";

const asset = { coin_type: "0x1::a::A", symbol: "A", icon_url: null, presale_id: null, launch_id: "0x1", tracked_balance: "5", basis_usd: "10.00", realized_usd: "2.00", unrealized_usd: "3.00", total_usd: "5.00", invested_usd: "20.00" } as unknown as PnlAsset;
const trade = (realized_usd: string) => ({ invested_usd: "10.00", realized_usd });

const before = { ...asset, tracked_balance: "9" } as PnlAsset;

test("a sale's card is of the trade that was sold: the open one while some is left", () => {
  const both = { ...asset, open_trade: trade("1.00"), last_closed_trade: trade("5.00") } as PnlAsset;
  assert.equal(saleCard(before, both, "ann", "0x2")?.period, "Open trade");
  assert.equal(saleCard(before, { ...both, tracked_balance: "0" } as PnlAsset, "ann", "0x2")?.period, "Last closed trade");
});

test("a sale never gets another trade's card", () => {
  const both = { ...asset, open_trade: trade("1.00"), last_closed_trade: trade("5.00") } as PnlAsset;
  assert.equal(saleCard(before, { ...both, unrealized_usd: null } as PnlAsset, "ann", "0x2"), null, "the open trade has no price, and the closed one is an older trade");
  assert.equal(saleCard(both, both, "ann", "0x2"), null, "the record does not have the sale yet");
  assert.equal(saleCard(undefined, both, "ann", "0x2"), null);
  assert.equal(saleCard(before, { ...both, open_trade: trade("-9.00") } as PnlAsset, "ann", "0x2"), null, "a trade that is down in all is no card for a profit");
});

test("without a return there is no card: it could only tell an amount", () => {
  assert.equal(saleCard(before, asset, "ann", "0x2"), null);
  const totals = { realized_usd: "2.00", unrealized_usd: "3.00", total_usd: "5.00" };
  const record = (assets: readonly PnlAsset[]) => ({ status: "ready", value: { totals, assets, history_complete: true, wallet_sync: { status: "ready" } } as unknown as SocialPnl }) as const;
  assert.equal(walletCard(record([{ ...asset, invested_usd: undefined } as unknown as PnlAsset]), null, "ann", "0x2"), null);
  assert.equal(walletCard(record([asset]), null, "ann", "0x2")?.returnText, "+25%");
  assert.equal(walletCard({ status: "loading" }, null, "ann", "0x2"), null);
  const fell = { coin_type: asset.coin_type, balance: "5", value_usd: "1.00", basis_usd: "10.00", basis_complete: true } as PortfolioCoin;
  assert.equal(walletCard(record([asset]), [fell], "ann", "0x2")?.returnText, "−35%", "at the price of now, as the table");
});
