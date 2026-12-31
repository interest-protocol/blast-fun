"use client";

import type { TradeWorthUnit } from "#web/components/launchpad/activity/trade-columns.ts";
import { useState } from 'react';
import type { ComponentProps } from 'react';
import { CoinTradingActivity } from '#web/components/social/bonding/CoinPageParts.tsx';
import { PeopleExample } from '#web/components/blast-ui/blocks/coin/PeopleTable.example.client.tsx';
import { CompactTradeList, useTradeVisibility } from '#web/components/launchpad/activity/CompactTradeList.tsx';
import { isTradeUnderDollar } from '#web/components/launchpad/activity/small-trades.ts';
import { ChartMarketCapSupply } from '#web/components/launchpad/chart/chart-market-cap.ts';
import type { TradeDid } from '#web/components/launchpad/activity/trade-did.ts';
import { useFillFilter, usePublishTrades } from '#web/components/launchpad/activity/trade-view.ts';
import { TradeInspection } from '#web/components/launchpad/activity/TradeInspection.tsx';
import { TradeRow, type TradeRowFacts } from '#web/components/launchpad/activity/TradeRow.tsx';
import type { WalletConcept } from '#web/components/blast-ui/blocks/coin/wallet-concepts.tsx';
import { CoinTerminal, CoinTradePlacement } from '#web/components/blast-ui/blocks/coin/CoinTerminal.tsx';
import { ExampleSheet } from '#web/components/blast-ui/blocks/coin/CoinTerminal.example.client.tsx';
import { TextField } from '#web/components/blast-ui/kit/FormFields.tsx';
import { DevCoinsSkeleton } from '#web/components/blast-ui/blocks/coin/DevCoins.tsx';
import { VestingPanel } from '#web/components/blast-ui/blocks/vesting/CoinVesting.tsx';
import { coinRows, now as vestingNow } from '#web/components/blast-ui/blocks/vesting/example-data.ts';
import { MarketsOlderTheses } from './Markets.dev.tsx';
import layout from '#web/components/blast-ui/blocks/coin/bonding-coin.module.css';
import screens from './screens.module.css';

type Sample = readonly [side: "buy" | "sell", name: string | null, usd: string, coins: number, cap: string, did: TradeDid | null, ageMs: number, tag?: WalletConcept];
const MINUTE = 60_000;
const samples: readonly Sample[] = [
  ['buy', 'mika', '620', 132_700, '$4.671M', { word: 'Bought more', note: 'holds $1.1K' }, 2 * MINUTE, 'smart-money'],
  ['buy', null, '16.18', 3_460, '$4.668M', { word: 'First buy', note: null }, 3 * MINUTE],
  ['sell', 'kraken', '810', 174_000, '$4.655M', { word: 'Sold half', note: 'holds $794' }, 9 * MINUTE, 'whale'],
  ['sell', null, '1.76', 376, '$4.667M', { word: 'Sold all', note: '+$0.40 (+29%)', tone: 'up' }, 10 * MINUTE],
  ['buy', 'neon_otter', '62', 13_200, '$4.701M', { word: 'Bought back', note: 'holds $62' }, 14 * MINUTE],
  ['sell', 'longest_name_1234567', '15.20', 5_070_000, '$4.709M', { word: 'Sold 99%', note: 'holds $12.4K' }, 31 * MINUTE, 'sniper'],
  ['sell', 'nova', '240', 51_000, '$4.712M', { word: 'Sold all', note: '−$41.20 (−14.7%)', tone: 'down' }, 34 * MINUTE, 'deployer'],
  ['buy', null, '0.38', 81, '$4.712M', null, 40 * MINUTE],
];
const wallet = (index: number) => '0x' + (index + 1).toString().repeat(64);
const trades = samples.map(([side, name, usd, coins, cap, did, ageMs, tag], index) => ({
  position: `${10-index}:1:1:0`, side, name, usd, coins, cap, did, ageMs, tag, wallet: wallet(index),
}));
type Trade = (typeof trades)[number];

/** `Price` is a coin whose supply is unknown, such as SUI. */
function Trades({ worth }: Readonly<{ worth: TradeWorthUnit }>) {
  const [now] = useState(() => Date.now());
  const facts = (row: Trade): TradeRowFacts => ({
    position: row.position, side: row.side, value: '$' + row.usd, usd: row.usd, at: worth === 'MC' ? row.cap : '$0.0₅3', did: row.did,
    coins: { atoms: String(row.coins), decimals: 0, symbol: 'PICO' }, paid: { atoms: '150', decimals: 0, symbol: 'SUI' },
    profile: row.name ? { callsign: row.name, avatarUrl: null } : null, wallet: row.wallet, tags: row.tag ? [row.tag] : [],
    timestampMs: now - row.ageMs, digest: '1'.repeat(32), explorer: 'suiscan',
  });
  const filter = useFillFilter((row: Trade) => ({
    id: row.position, address: row.wallet, callsign: row.name, side: row.side, usd: row.usd, atoms: String(row.coins), decimals: 0,
    timestampMs: now - row.ageMs, labels: row.tag ? [row.tag] : [],
  }));
  usePublishTrades(trades, facts);
  return <CompactTradeList visibility={useTradeVisibility(trades, undefined, isTradeUnderDollar, filter)} side={row => row.side} usd={row => row.usd}
    did={row => row.did !== null} sample={trades.map(trade => trade.usd)} columns={{ worth, symbol: 'PICO' }}>
    {(row, state) => <TradeRow key={row.position} {...state} {...facts(row)} />}
  </CompactTradeList>;
}

export type ActivityTab = NonNullable<ComponentProps<typeof CoinTradingActivity>['defaultTab']>;

type SampleProps = Readonly<{ tab?: ActivityTab; worth?: TradeWorthUnit }>;

function Activity({ tab = 'trades', worth = 'MC' }: SampleProps) {
  return <CoinTradingActivity coin counts={{ holders: '2,031', posts: '4', vestings: '5' }} defaultTab={tab} key={tab} trades={<ChartMarketCapSupply value={worth === 'MC' ? { atoms: '1000000000', decimals: 0 } : null}><Trades worth={worth} /></ChartMarketCapSupply>}
    holders={<PeopleExample kind="holders" />}
    top={<PeopleExample kind="traders" />}
    posts={<MarketsOlderTheses />}
    vestings={<VestingPanel rows={coinRows} now={vestingNow} partial={false} coin={{ symbol: 'QUARK', priceUsd: '0.42', marketCapUsd: '4200000' }} wallet={null} />}
    dev={<DevCoinsSkeleton />} />;
}

export function CoinActivityTabs(props: SampleProps) {
  return <TradeInspection coin={null} dev={trades[6].wallet}><div data-bonding-coin="" className={layout.page}><Activity {...props} /></div></TradeInspection>;
}

/** The table where it lives: under the chart, beside the trade box a trader opens in. */
export function CoinActivityOnPage(props: SampleProps) {
  return <TradeInspection coin={null} dev={trades[6].wallet}><div data-bonding-coin="" data-coin-page="" className={layout.page}>
    <div className={layout.layout}>
      <div className={layout.market}>
        <CoinTerminal coin={{ key: "quark", coinType: "0x1::quark::QUARK", iconUrl: null, symbol: "QUARK" }} identity="Quark Star" meta={{ addresses: undefined, chips: "Graduated" }} price="$4.67M" chart={<div className={screens.samplePlot} />} overview={null} activity={<Activity {...props} />} foot={null} returns={{}} />
      </div>
      <CoinTradePlacement sheet={ExampleSheet} execution={<TextField aria-label="Amount" placeholder="Amount" />} symbol="QUARK" />
    </div>
  </div></TradeInspection>;
}
