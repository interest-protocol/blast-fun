"use client";

import { CheckVerdict } from "#web/components/blast-ui/blocks/coin/CheckVerdict.tsx";
import { CoinRiskCard } from "#web/components/blast-ui/blocks/coin/CoinRiskCard.tsx";
import type { CoinShareModel } from "#web/components/blast-ui/blocks/coin/coin-share-card.ts";
import { bundleFact, linkedCheckState, type LinksRead } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";
import { LINKED_READS, LINKED_UNITS, linksFixture } from "#web/components/blast-ui/blocks/coin/linked-holders.example-data.ts";
import layout from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";
import { ChecksPanel } from "#web/components/social/bonding/CoinPageParts.tsx";
import { devCheck, fewHoldersStat, poolStat } from "#web/components/social/bonding/coin-checks.ts";
import { coinRiskModel, judgedChecks, verdictFacts, type CheckStats } from "#web/components/social/bonding/coin-risk.ts";
import { coinStatsOf } from "#web/components/social/app-home/trader-stats.ts";

import styles from "./screens.module.css";

/*
 * Coins that look clean because almost nobody holds or trades them. Every share is near zero, so
 * the Checks card, the chip beside Buy and the share card must warn on what is missing.
 */

const noTrades = { text: "None", value: 0, say: "No trades in the last 24 hours" };
const shares = (top10Bps: number, largest: number) => ({
  ...coinStatsOf({ pro_traders: undefined }, { window: "24h", health: { top10Bps, top25Bps: top10Bps } }),
  largest: { text: `${largest / 100}%`, value: largest, say: `The largest holder owns ${largest / 100}%` },
});
const holding = (count: number): LinksRead => ({ ...LINKED_READS.none, links: linksFixture([], count) });

type Case = Readonly<{ stats: CheckStats; read: LinksRead; holders: number; liquidity: string | null; stage: CoinShareModel["stage"] }>;
const CASES = {
  dead: { stats: { ...shares(0, 0), dev: devCheck({ devBps: 0, devSold: true }), holders: fewHoldersStat(1), trades: noTrades }, read: holding(1), holders: 1, liquidity: null, stage: "bonding" },
  fresh: { stats: { ...shares(210, 90), dev: devCheck({ devBps: 120, devSold: false }), holders: fewHoldersStat(4) }, read: holding(4), holders: 4, liquidity: null, stage: "bonding" },
  thin: { stats: { ...shares(1_390, 240), dev: devCheck({ devBps: 249, devSold: false }), trades: noTrades, liq: poolStat("913") }, read: LINKED_READS.none, holders: 40, liquidity: "$913", stage: "graduated" },
} as const satisfies Record<string, Case>;

export function CoinRiskWarning({ of }: Readonly<{ of: keyof typeof CASES }>) {
  const { stats, read, holders, liquidity, stage }: Case = CASES[of];
  const { checks, level } = judgedChecks(stats, linkedCheckState(read));
  const share: CoinShareModel = {
    coinType: "0x9::nova::NOVA", iconUrl: null, symbol: "NOVA", name: "Nova Rocket", quote: null, stage,
    cap: "$5.7K", start: null, end: null, progress: null, sellBurnBps: null, note: "", url: "https://blast.fun/coin/0x9::nova::NOVA",
  };
  const card = coinRiskModel({ share, checks, level, bundle: bundleFact(read), holders, liquidity, burned: null });
  return <div data-bonding-coin="" data-coin-page="" className={layout.page}>
    <div className={styles.activity}>
      <ChecksPanel stats={stats} linked={{ read, rowRef: null, units: LINKED_UNITS }} />
      <CheckVerdict verdict={{ state: level ?? "unrated", checks: verdictFacts(checks) }} linked={{ read, units: LINKED_UNITS, open: false, onOpenChange: () => {} }} />
      {card && <CoinRiskCard model={card} />}
    </div>
  </div>;
}
