"use client";

import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { shareText, type CoinStat } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import { CheckVerdict } from "#web/components/blast-ui/blocks/coin/CheckVerdict.tsx";
import { LinkedCheckRow } from "#web/components/blast-ui/blocks/coin/LinkedWallets.tsx";
import { linkedCheckState, type LinkedUnits } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { coinStatsOf, traderHealthOf } from "#web/components/social/app-home/trader-stats.ts";
import { readableUsd } from "#web/lib/market-format.ts";

import { ChecksPanel } from "./CoinPageParts.tsx";
import { BuyerCheck } from "./CoinTopTraders.tsx";
import { frameHealth } from "./coin-checks.ts";
import { useCoinLinks, useInView } from "./coin-linked-holders.ts";
import { dockVerdict, judgedChecks, type CheckStats } from "./coin-risk.ts";

/**
 * What the Checks card is drawn from, whichever coin page holds it: Home's row for the coin (its
 * `trader_stats` and `top_holders`), the coin's live frame once it is newer than that row
 * (`statsAfterRead`), and the pool's liquidity in dollars. A bonding coin and a graduated sale read
 * these differently, so each page builds its own source; the card is the same.
 */
export type CheckSource = Readonly<{
  coin: HomeCoin;
  streamed: LiveCoinStats | null;
  liquidityUsd: string | null;
}>;

/**
 * The largest holder's share, from the row's `top_holders` (ranked by balance, so the first is the
 * largest). A holder is a wallet, or an account that shares its wallets with all of them summed,
 * which is why the row says holder and not wallet.
 * No holder rows is no holder data: the row says so and is never drawn as 0%.
 */
export function largestStat(holders: HomeCoin["top_holders"]): CoinStat {
  const top = holders.holders[0];
  const share = top?.share_bps;
  if (share == null) return { text: "", value: 0, none: true, say: "No holder data for this coin yet" };
  if (share === 0) return { text: "0%", value: 0, zero: true, say: "The largest holder owns less than 0.01%" };
  const text = shareText(share) ?? "";
  return { text, value: share, say: `The largest holder owns ${text}` };
}

/**
 * The card's figures through Home's own builders, so a share reads the same here as on the board:
 * the row's trader stats with the frame laid over (`frameHealth`), the pool's liquidity, and the
 * largest holder. With no holder rows, Top 10 is unavailable rather than a measured 0%.
 */
export function checkStatsOf({ coin, streamed, liquidityUsd }: CheckSource): CheckStats {
  const read = frameHealth(streamed, traderHealthOf(undefined, "24h", undefined, false, coin));
  // A frame that measured a share has holder data even when the row's list came back empty.
  const unheld = coin.top_holders.holders.length === 0 && !read.top10OutsideCoverage && !((read.top10Bps ?? 0) > 0);
  const health = unheld ? { ...read, top10Bps: null, top10Missing: true as const } : read;
  const usd = Number(liquidityUsd);
  const liquidity = liquidityUsd !== null && Number.isFinite(usd) ? { text: readableUsd(liquidityUsd), label: "Pool liquidity", usd } : undefined;
  // No `pro_traders`: that count rides on Home's lane row, not on a coin read, so Pros draws nothing.
  return { ...coinStatsOf({ pro_traders: undefined }, { window: "24h", health, liquidity }), largest: largestStat(coin.top_holders) };
}

/**
 * The Checks card: the shares that decide whether a coin is worth the risk, the possibly-linked
 * wallets, and the share of buyers new to Blast. The linked-wallets read waits until its row is in
 * view, and the verdict waits on that read while it is in flight.
 */
export function CoinChecks({ source, coinType, expected, units }: Readonly<{
  source: CheckSource | null; coinType: string; expected: ExpectedDeployment | null; units: LinkedUnits;
}>) {
  const [linkedRow, linkedVisible] = useInView<HTMLDivElement>();
  const linked = useCoinLinks(coinType, expected, linkedVisible);
  if (!source) return null;
  return <ChecksPanel buyerCheck={<BuyerCheck coinType={coinType} />} stats={checkStatsOf(source)}
    linkedCheck={{ state: linkedCheckState(linked), row: <LinkedCheckRow rowRef={linkedRow} read={linked} units={units} /> }} />;
}

/**
 * The Checks verdict beside Buy, from the card's figures. It reads the linked-wallets answer the
 * card's row has fetched and never starts that read itself, so it costs no request; until that
 * answer is in, it shows only Risky (`dockVerdict`). Its slot is always drawn, so Buy and Sell
 * never move when the word arrives or changes.
 */
export function CoinCheckVerdict({ source, coinType, expected }: Readonly<{
  source: CheckSource | null; coinType: string; expected: ExpectedDeployment | null;
}>) {
  const linked = linkedCheckState(useCoinLinks(coinType, expected, false));
  const verdict = source ? dockVerdict(judgedChecks(checkStatsOf(source), linked).checks, linked) : null;
  return <CheckVerdict verdict={verdict} />;
}
