import assert from "node:assert/strict";
import test from "node:test";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { CreatorEarning } from "@blast/core/web/contracts/creator-earnings.ts";
import type { WalletLaunchReward } from "#web/modules/launchpad-contract/browser-rewards.ts";
import { earningToDo, feeToDo } from "./claims-to-do.ts";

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

test("a launch whose rights are unclaimed shows its fees, and its one claim takes both", () => {
  const share = (outstanding: bigint) => ({ accrued: outstanding, claimed: 0n, outstanding });
  const curve = { meme: share(0n), quote: share(2_000_000_000n) };
  const row = {
    launchId: `0x${"3".repeat(64)}`, coin: "0xa::waf::WAF", quote: SUI_COIN_TYPE, lifecycle: "live", name: "Waffle", symbol: "WAF", iconUrl: null,
    memeDecimals: 6, quoteDecimals: 9, entitledBy: "creator", curve, vault: null, outstanding: { meme: 0n, quote: 2_000_000_000n },
  } as unknown as WalletLaunchReward;
  const kind = (claims: ReturnType<typeof feeToDo>) => claims.map(({ act, usd }) => [act.kind === "claim" && act.target.kind, usd]);
  assert.deepEqual(kind(feeToDo(row, rateOf, "0xme")), [["claim_creator_caps", 6]]);
  assert.deepEqual(kind(feeToDo(row, rateOf)), [], "someone else's rights are not offered");
  assert.deepEqual(kind(feeToDo({ ...row, entitledBy: "curve_fee_cap" }, rateOf)), [["claim_launch_fees", 6]]);
});
