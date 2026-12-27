import assert from "node:assert/strict";
import { test } from "node:test";

import type { PnlAsset, SocialPnl } from "@blast/core/web/contracts/pnl.ts";

import { saleCard, walletCard } from "./share-card.ts";

const asset = { coin_type: "0x1::a::A", symbol: "A", icon_url: null, presale_id: null, launch_id: "0x1", tracked_balance: "5", basis_usd: "10.00", realized_usd: "2.00", unrealized_usd: "3.00", total_usd: "5.00", invested_usd: "20.00" } as unknown as PnlAsset;
const trade = (realized_usd: string) => ({ invested_usd: "10.00", realized_usd });

test("a sale's card is of the trade that was sold: the open one while some is left", () => {
  const both = { ...asset, open_trade: trade("1.00"), last_closed_trade: trade("5.00") } as PnlAsset;
  assert.equal(saleCard(both, "ann", "0x2")?.period, "Open trade");
  assert.equal(saleCard({ ...both, tracked_balance: "0" } as PnlAsset, "ann", "0x2")?.period, "Last closed trade");
});

test("without a return there is no card: it could only tell an amount", () => {
  assert.equal(saleCard(asset, "ann", "0x2"), null);
  const totals = { realized_usd: "2.00", unrealized_usd: "3.00", total_usd: "5.00" };
  const record = (assets: readonly PnlAsset[]) => ({ status: "ready", value: { totals, assets, history_complete: true } as unknown as SocialPnl }) as const;
  assert.equal(walletCard(record([{ ...asset, invested_usd: undefined } as unknown as PnlAsset]), "ann", "0x2"), null);
  assert.ok(walletCard(record([asset]), "ann", "0x2")?.returnText);
  assert.equal(walletCard({ status: "loading" }, "ann", "0x2"), null);
});
