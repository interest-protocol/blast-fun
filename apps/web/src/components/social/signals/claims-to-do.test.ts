import assert from "node:assert/strict";
import test from "node:test";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { CreatorEarning } from "@blast/core/web/contracts/creator-earnings.ts";
import { earningToDo } from "./claims-to-do.ts";

const earning = (quote_symbol: string): CreatorEarning => ({
  presale_id: `0x${"1".repeat(64)}`, vault_id: `0x${"2".repeat(64)}`, name: "Creator coin", symbol: "CC", icon_url: "", quote_symbol, fee_share_bps: 4500,
  collection_status: "ready", collect: { meme: "0", quote: "2" }, residuals: null, received: { meme: "0", quote: "0" },
});
const rateOf = (type: string | null | undefined) => (type === SUI_COIN_TYPE ? 3 : type === USDC_COIN_TYPE ? 1 : null);

test("creator fees are worth the price of the coin they are paid in, and nothing is made up for another ticker", () => {
  assert.equal(earningToDo(earning("SUI"), rateOf)[0]!.usd, 6);
  assert.equal(earningToDo(earning("USDC"), rateOf)[0]!.usd, 2);
  assert.equal(earningToDo(earning("CC"), rateOf)[0]!.usd, null);
});
