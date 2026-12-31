"use client";

import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { PeopleTable } from "#web/components/blast-ui/blocks/coin/PeopleTable.tsx";
import { countedHolderRow } from "#web/components/social/bonding/coin-people.ts";
import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";
import layout from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";
import { HolderTable } from "#web/components/presale-pages/SaleMarket.tsx";
import { PresaleHolderSummary } from "#web/components/presale-pages/PresaleHolderSummary.tsx";
import { ChecksPanel, MarketOverview } from "#web/components/social/bonding/CoinPageParts.tsx";
import { largestStat } from "#web/components/social/bonding/coin-checks.ts";
import { coinMarketFacts } from "#web/components/social/bonding/coin-market-facts.ts";
import { coinStatsOf } from "#web/components/social/app-home/trader-stats.ts";

import styles from "./screens.module.css";

/*
 * Service wallets in a coin's holders (blast-infra's `wallet_services`): every list shows them,
 * tagged, and only Top 10 and the Largest check leave them out. `excluded` is the read's
 * `top10_excludes_services`: without it the screen is today's.
 */

type Position = HomeHolderPosition;

const address = (digit: string) => `0x${digit.repeat(64)}`;
const position = (over: Partial<Position> & Pick<Position, "actor" | "balance" | "share_bps">): Position => ({
  value_usd: null, average_entry_usd: null, why: null, basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null, ...over,
});

const BURN = { kind: "service", name: "Burn address" } as const;
const TREASURY = { kind: "blast", name: "Blast treasury" } as const;
const ROUTER = { kind: "router", name: "Cetus Aggregator" } as const;

const positions = (services: boolean): readonly Position[] => [
  position({ actor: { type: "address", address: address("0"), short: "0x0000…dead" }, balance: "41000000000000000", share_bps: 4_100, value_usd: "20500.00", ...(services && { service: BURN }) }),
  position({ actor: { type: "account", callsign: "nova", path: "/@nova", display_name: "Nova", avatar_url: null, x_handle: null, verified: true }, holder_wallet: address("4"), balance: "6200000000000000", share_bps: 620, value_usd: "3100.00", basis_usd: "1800.00", basis_complete: true, pnl_usd: "1300.00", pnl_multiple: "1.7222" }),
  position({ actor: { type: "address", address: address("b"), short: "0xbbbb…bbbb" }, balance: "3000000000000000", share_bps: 300, value_usd: "1500.00", ...(services && { service: TREASURY }) }),
  position({ actor: { type: "address", address: address("c"), short: "0xcccc…cccc" }, balance: "900000000000000", share_bps: 90, value_usd: "450.00", ...(services && { service: ROUTER }) }),
  position({ actor: { type: "address", address: address("e"), short: "0xeeee…eeee" }, balance: "500000000000000", share_bps: 50, value_usd: "250.00" }),
];

function checks(excluded: boolean, services: boolean) {
  const holders = positions(services).map(({ actor, balance, share_bps, service }) => ({ actor, balance, share_bps, ...(service && { service }) }));
  const health = { top10Bps: excluded ? 1_060 : 5_160, devBps: 120, devSold: false, sniperBps: 40, ...(excluded && { top10ExcludesServices: true as const }) };
  return { ...coinStatsOf({ pro_traders: undefined }, { window: "24h", health, liquidity: { text: "$22K", label: "Pool liquidity", usd: 22_000 } }), largest: largestStat({ holders, share_bps: null }, excluded) };
}

/** The coin page's facts row, Checks and Holders, with or without service wallets and the read's flag. */
export function CoinHolderServices({ excluded, services }: Readonly<{ excluded: boolean; services: boolean }>) {
  const facts = coinMarketFacts({ liquidity: "$22K", volume: "$8.4K", buyers: 37, holders: 412, top: excluded ? 1_060 : 5_160, topExcludesServices: excluded, fdv: "$50K" });
  return <div data-bonding-coin="" data-coin-page="" className={layout.page}>
    <div className={styles.activity}>
      <MarketOverview facts={facts} />
      <div className={layout.market}><ChecksPanel stats={checks(excluded, services)} /></div>
      <div className={layout.activityPanel} data-activity-panel="holders">
        <PeopleTable kind="holders" label="Holders" now={0} rows={positions(services).map((row, i) => countedHolderRow(row, i + 1, { atoms: "100000000000000000", decimals: 9 }, { symbol: "NOVA", decimals: 9 }))} />
      </div>
    </div>
  </div>;
}

function saleCoin(services: boolean): HomeCoin {
  const holders = positions(services).map(({ actor, balance, share_bps, service }) => ({ actor, balance, share_bps, ...(service && { service }) }));
  return { coin_type: "0x9::nova::NOVA", symbol: "NOVA", decimals: 9, holders: 412, top_holders: { holders, share_bps: null } } as unknown as HomeCoin;
}

/** A graduated sale's holder summary over its folded full table, with service wallets tagged. */
export function SaleHolderServices({ services }: Readonly<{ services: boolean }>) {
  const coin = saleCoin(services);
  return <div className={styles.activity}><PresaleHolderSummary coin={coin}><HolderTable coin={coin} /></PresaleHolderSummary></div>;
}

/** The sale's full holder table, as "View all holders" opens it. */
export function SaleHolderTableServices({ services }: Readonly<{ services: boolean }>) {
  return <div className={styles.activity}><HolderTable coin={saleCoin(services)} /></div>;
}
