"use client";

import { useState } from 'react';
import type { ComponentProps } from 'react';
import { CoinTradingActivity } from '#web/components/social/bonding/CoinPageParts.tsx';
import { HoldersTape } from '#web/components/blast-ui/blocks/coin/HoldersTape.tsx';
import { TraderResults } from '#web/components/blast-ui/blocks/coin/TraderResults.tsx';
import { ActivityAmount, CompactTradeList, CompactTradeRow, useTradeVisibility, type TradeWorthUnit } from '#web/components/launchpad/activity/CompactTradeList.tsx';
import { WalletAddress } from '#web/components/launchpad/activity/WalletAddress.tsx';
import { WalletTradesProvider } from '#web/components/launchpad/activity/wallet-trades.tsx';
import { isTradeUnderDollar } from '#web/components/launchpad/activity/small-trades.ts';
import { ThesesView } from '#web/components/launchpad/theses/ThesesView.tsx';
import { shortAddress } from '@blast/core/lib/format.ts';
import layout from '#web/components/blast-ui/blocks/coin/bonding-coin.module.css';

const samples: readonly (readonly ["buy" | "sell", string | null, string, string, string])[] = [
  ['buy', 'nova', '57.00', '19M', '150'],
  ['sell', null, '15.20', '5.07M', '40'],
  ['buy', 'longest_name_1234567', '3.80', '1.27M', '10'],
  ['buy', null, '0.38', '127K', '1'],
];
const trades = samples.map(([side, name, usd, amount, paid], index) => ({
  position: `${10-index}:1:1:0`, name, usd, side, amount, paid,
  wallet: '0x' + (index + 1).toString().repeat(64),
}));
const holders: ComponentProps<typeof HoldersTape>['holders'] = trades.slice(0, 3).map(({ name, wallet }, index) => ({
  actor: name ? { type: 'account' as const, callsign: name, path: '/@' + name, display_name: null, avatar_url: null, x_handle: null, verified: index === 0 }
    : { type: 'address' as const, address: wallet, short: '0x2222…2222' },
  ...(index === 0 ? { holder_wallet: wallet } : {}),
  balance: '1000', share_bps: [500, 268, 26][index] ?? 0, value_usd: ['60.00', '32.18', '3.14'][index] ?? '0',
  average_buy_usd: name ? ['0.000003', null, '0.0000482'][index] ?? null : null, average_entry_usd: null, why: index === 0 ? 'I like the artwork.' : null,
  basis_usd: index === 0 ? '40.00' : null, basis_complete: index === 0,
  pnl_usd: index === 0 ? '20.00' : null, pnl_multiple: index === 0 ? '1.5000' : null,
}));

type Trade = (typeof trades)[number];

/** `Price` is a coin whose supply is unknown, such as SUI. */
function Trades({ worth }: Readonly<{ worth: TradeWorthUnit }>) {
  const filter = useState(false);
  const [now] = useState(() => Date.now());
  const visibility = useTradeVisibility(trades, undefined, isTradeUnderDollar, filter);
  return <WalletTradesProvider deployer={trades[1].wallet}><CompactTradeList marketSide={(row: Trade) => row.side} worth={worth} visibility={visibility}>
    {(row: Trade, state) => <CompactTradeRow key={row.position} {...state} wallet={row.wallet} side={row.side}
      profile={row.name ? { callsign: row.name, avatarUrl: null } : null}
      trader={<WalletAddress address={row.wallet} label="trader address" copyName={row.name ? '@' + row.name : shortAddress(row.wallet)} />} digest={"1".repeat(32)} explorer="suiscan"
      timestampMs={now - 10000 - trades.indexOf(row) * 65000}
      figures={{ href: '?activity=' + row.position, worth, at: worth === 'MC' ? '$3K' : '$0.0₅3', value: '$' + row.usd }}
      tokens={<ActivityAmount compact iconOnly amount={BigInt(Math.round(parseFloat(row.amount) * (row.amount.endsWith('M') ? 1e6 : 1e3)))} decimals={0} symbol="PICO" iconUrl="/blast-star-eyes-logo.png" />}
      quote={<ActivityAmount compact iconOnly amount={BigInt(row.paid)} decimals={0} symbol="SUI" coinType="0x2::sui::SUI" />} />}
  </CompactTradeList></WalletTradesProvider>;
}

export type ActivityTab = NonNullable<ComponentProps<typeof CoinTradingActivity>['defaultTab']>;

export function CoinActivityTabs({ tab = 'trades', worth = 'MC' }: Readonly<{ tab?: ActivityTab; worth?: TradeWorthUnit }>) {
  return <div data-bonding-coin="" className={layout.page}>
    <CoinTradingActivity coin defaultTab={tab} key={tab} trades={<Trades worth={worth} />}
      holders={<HoldersTape holders={holders} suiNames={new Map([[trades[1].wallet, "luna.sui"]])} supply={{atoms:"1000000000", decimals:0}} emptyNote="No holders reported." />}
      top={<TraderResults data={{ through_ms: 0, buyers_today: null, public_traders: [] }} hidden={false} />}
      posts={<ThesesView state={{ section: { status: 'empty' }, loadingMore: false, moreError: null }} symbol="PICO" onRetry={()=>{}} onMore={()=>{}} />} />
  </div>;
}
