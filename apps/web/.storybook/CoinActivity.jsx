import { useState } from 'react';
import { CoinTradingActivity } from '#web/components/social/bonding/CoinPageParts.tsx';
import { HoldersTape } from '#web/components/blast-ui/blocks/coin/HoldersTape.tsx';
import { TraderResults } from '#web/components/blast-ui/blocks/coin/TraderResults.tsx';
import { CompactTradeList, CompactTradeRow, useTradeVisibility } from '#web/components/launchpad/activity/CompactTradeList.tsx';
import { WalletAddress } from '#web/components/launchpad/activity/WalletAddress.tsx';
import { WalletTradesProvider } from '#web/components/launchpad/activity/wallet-trades.tsx';
import { isTradeUnderDollar } from '#web/components/launchpad/activity/small-trades.ts';
import { ThesesView } from '#web/components/launchpad/theses/ThesesView.tsx';
import activity from '#web/components/launchpad/activity/Activity.module.css';
import layout from '#web/components/blast-ui/blocks/coin/bonding-coin.module.css';

const samples = [
  ['buy', 'nova', '57.00', '19M', '150'],
  ['sell', null, '15.20', '5.07M', '40'],
  ['buy', 'longest_name_1234567', '3.80', '1.27M', '10'],
  ['buy', null, '0.38', '127K', '1'],
];
const trades = samples.map(([side, name, usd, amount, paid], index) => ({
  position: `${10-index}:1:1:0`, name, usd, side, amount, paid,
  wallet: '0x' + (index + 1).toString().repeat(64),
}));
const holders = trades.slice(0, 3).map(({ name, wallet }, index) => ({
  actor: name ? { type: 'account', callsign: name, path: '/@' + name, avatar_url: null, verified: false }
    : { type: 'address', address: wallet, short: '0x2222…2222' },
  balance: '1000', share_bps: [500, 268, 26][index], value_usd: ['60.00', '32.18', '3.14'][index],
  average_buy_usd: name ? ['0.000003', null, '0.0000482'][index] : null, average_entry_usd: null, why: null,
  basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null,
}));

function Trades() {
  const filter = useState(false);
  const [now] = useState(() => Date.now());
  const visibility = useTradeVisibility(trades, undefined, isTradeUnderDollar, filter);
  return <WalletTradesProvider deployer={trades[1].wallet}><CompactTradeList market visibility={visibility}>
    {(row, state) => <CompactTradeRow key={row.position} {...state} wallet={row.wallet} side={row.side}
      profile={row.name ? { callsign: row.name, avatarUrl: null } : null}
      trader={<WalletAddress address={row.wallet} label="trader address">{row.name ? '@' + row.name : <><span className={activity.fullWallet}>0x2222…2222</span><span className={activity.shortWallet}>…2222</span></>}</WalletAddress>} digest={"1".repeat(32)} explorer="suiscan"
      timestampMs={now - 10000 - trades.indexOf(row) * 65000}
      figures={{ cap: '$3K', value: '$' + row.usd }}
      tokens={row.amount + ' PICO'} quote={row.paid + ' SUI'} />}
  </CompactTradeList></WalletTradesProvider>;
}

export function CoinActivity({ tab = 'trades' }) {
  return <div data-bonding-coin="" className={layout.page}>
    <CoinTradingActivity coin defaultTab={tab} key={tab} trades={<Trades />}
      holders={<HoldersTape holders={holders} supply={{atoms:"1000000000", decimals:0}} nowMs={0} emptyNote="No holders reported." />}
      top={<TraderResults data={{ through_ms: 0, buyers_today: null, public_traders: [] }} hidden={false} />}
      posts={<ThesesView state={{section:{status:'empty'}}} symbol="PICO" onRetry={()=>{}} onMore={()=>{}} />} />
  </div>;
}
