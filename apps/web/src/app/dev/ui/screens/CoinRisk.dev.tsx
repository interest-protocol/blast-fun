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
import { curveRisk } from "#web/components/social/bonding/curve-risk.ts";
import { coinStatsOf } from "#web/components/social/app-home/trader-stats.ts";

import styles from "./screens.module.css";

/*
 * Coins that look clean because almost nobody holds or trades them. Every share is near zero, so
 * the Checks card, the chip beside Buy and the share card must warn on what is missing. A coin on its
 * first day is the exception: few holders is no warning then, and every other check still counts.
 */

const noTrades = { text: "None", value: 0, say: "No trades in the last 24 hours" };
const shares = (top10Bps: number, largest: number) => ({
  ...coinStatsOf({ pro_traders: undefined }, { window: "24h", health: { top10Bps, top25Bps: top10Bps } }),
  largest: { text: `${largest / 100}%`, value: largest, say: `The largest holder owns ${largest / 100}%` },
});
/** Blast, burn and router wallets are left out, and each label says so: the longest words these rows hold. */
const { top10, largest, ...rest } = shares(1_480, 240);
const serviceShares = { ...rest, largest: { ...largest, excludesServices: true as const }, ...(top10 && { top10: { ...top10, excludesServices: true as const } }) };
const holding = (count: number): LinksRead => ({ ...LINKED_READS.none, links: linksFixture([], count) });

const SUI = 1_000_000_000n;
/** A launch raising 915 SUI on the default split, from this much starting liquidity (322.9 is the default). */
const launched = (virtual: bigint) => curveRisk({
  plan: { curveMemeBps: 8_194n, lpMemeBps: 1_556n, protocolMemeBps: 250n, lpQuoteBps: 9_850n, protocolQuoteBps: 150n, recipients: [] },
  economics: null, virtual, target: 915n * SUI, raised: 0n, quote: "SUI", quoteDecimals: 9, quoteUsd: "3.3", dev: null, launcher: null,
  amount: (n) => String(n / SUI), burns: { sell: null, supply: SUI * SUI, burned: 0n, pending: 0n, toBurn: SUI * SUI * 8_194n / 10_000n * virtual / (virtual + 915n * SUI) },
});

type Case = Readonly<{ stats: CheckStats; read: LinksRead; holders: number; liquidity: string | null; stage: CoinShareModel["stage"] }>;
const CASES = {
  dead: { stats: { ...shares(0, 0), dev: devCheck({ devBps: 0, devSold: true }), holders: fewHoldersStat(1), trades: noTrades }, read: holding(1), holders: 1, liquidity: null, stage: "bonding" },
  fresh: { stats: { ...shares(210, 90), dev: devCheck({ devBps: 120, devSold: false }), holders: fewHoldersStat(4, true) }, read: holding(4), holders: 4, liquidity: null, stage: "bonding" },
  launch: { stats: { curve: launched(3_229n * SUI / 10n), holders: fewHoldersStat(0, true) }, read: holding(0), holders: 0, liquidity: null, stage: "bonding" },
  handed: { stats: { ...shares(1_810, 160), dev: devCheck({ devBps: 163, devSold: false }), launcher: devCheck({ devBps: 102, devSold: true, devBoughtBps: "4000", devSoldBps: "2700" }, "launcher") }, read: LINKED_READS.none, holders: 214, liquidity: "$18.2K", stage: "graduated" },
  drop: { stats: { ...shares(210, 90), curve: launched(190n * SUI), holders: fewHoldersStat(4, true) }, read: holding(4), holders: 4, liquidity: null, stage: "bonding" },
  services: { stats: { ...serviceShares, dev: devCheck({ devBps: 249, devSold: false }) }, read: LINKED_READS.none, holders: 1_284, liquidity: "$22.1K", stage: "graduated" },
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
