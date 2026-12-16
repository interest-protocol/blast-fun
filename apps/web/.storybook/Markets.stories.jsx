import { ComposerForm } from '#web/components/launchpad/theses/ComposerForm.tsx';
import { EMPTY_DRAFT } from '#web/components/launchpad/theses/theses-model.ts';
import { ChartPriceStatus } from "#web/components/blast-ui/blocks/coin/ChartPriceStatus.tsx";
import { FeeSummary } from "#web/components/blast-ui/blocks/coin/FeeSummary.tsx";
import coinStyles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";
import { CoinActivity } from "./CoinActivity.jsx";
import { capturedLanes } from './home-snapshot.mjs';
import { capNumber } from '#web/components/blast-ui/blocks/home/dollar-text.ts';
import { useState } from 'react';
import { DesktopLane } from '#web/components/blast-ui/blocks/home/desktop/DesktopLane.tsx';
import { DesktopCoinRow } from '#web/components/blast-ui/blocks/home/desktop/DesktopCoinRow.tsx';
import { NEW_LANE, GRADUATING_LANE, GRADUATED_LANE, QUICK_BUY_2_SUI } from '#web/components/blast-ui/blocks/home/desktop/example-coins.ts';
import { LaunchesScreenExample } from '#web/components/blast-ui/blocks/home/phone/example-phone-screen.tsx';
import { KitDefs } from '#web/components/blast-ui/kit/icons-coin.tsx';
import { CoinCapFigure, CoinPriceFigure, MarketPriceRow, MarketOverview } from '#web/components/social/bonding/CoinPageParts.tsx';
import layout from '#web/components/blast-ui/blocks/coin/bonding-coin.module.css';

const meta = { title: 'Markets' };
export default meta;

const lanes = [
  ['new', 'New', NEW_LANE],
  ['graduating', 'Bonding', GRADUATING_LANE],
  ['graduated', 'Graduated', GRADUATED_LANE],
];

function Lane({ group: [lane, title, coins], amount, held, holders, busy, onIntent }) {
  const [filter, setFilter] = useState({});
  const min = capNumber(filter.mcMin);
  const max = capNumber(filter.mcMax);
  const visible = coins.map((coin, i) => holders == null ? coin : {...coin, holders: holders + i}).filter(coin => {
    const cap = capNumber(coin.marketCap?.slice(1));
    return (!filter.holders || coin.holders >= filter.holders) &&
      (!filter.verified || coin.verified) &&
      (min == null || (cap != null && cap >= min)) &&
      (max == null || (cap != null && cap <= max));
  });
  return (
    <DesktopLane lane={lane} title={title} filter={filter} onFilterChange={setFilter}
      hidden={['age','progress','devMax','volume1h','top10Max','lastTrade']}
      empty="No matches">
      {visible.map(coin =>
        <DesktopCoinRow key={coin.key} lane={lane} coin={coin} busy={busy && coin.key === visible[0].key}
          quickBuy={{...QUICK_BUY_2_SUI, amount}}
          onQuickBuy={() => onIntent('Buy ' + coin.symbol)}
          quickSell={{disabled: !held, disabledReason: held ? undefined : 'No position', onSell: () => onIntent('Sell ' + coin.symbol), out: 'SUI', slippagePct: 5}} />
      )}
    </DesktopLane>
  );
}

function Board({ groups = lanes, ...props }) {
  const [intent, setIntent] = useState('');
  return <>
    <KitDefs />
    <div style={{display:'grid', gridTemplateColumns:'repeat(3,minmax(0,1fr))', gap:8, maxWidth:1292, margin:'auto', alignItems:'start'}}>
      {groups.map(group => <Lane key={group[0]} group={group} {...props} onIntent={setIntent} />)}
    </div>
    <p role="status">{intent && intent + ' · Preview only'}</p>
  </>;
}

export const Home = {
  args: { amount: '2', holders: 12, held: true, busy: false },
  argTypes: { holders: { control: {type:'number', min:0, step:1} } },
  render: props => <Board {...props} />,
};

export const HomeSnapshot = {
  args: { amount: '2', held: false, busy: false },
  render: props => <>
    <Board groups={capturedLanes} {...props} />
    <p>dev.blast.fun · 14 Dec 2026 · Captured figures. Sample wallet and letter tiles. No live trades.</p>
  </>,
};

// The same mix of chart, links and quotes that pushed JOEY onto three lines.
// Preview links and charts only. Keep the captured snapshot unchanged.
const linkedRows = [
  ['NOGAS', 686, '$561', '$49.2K', '−5.7%', { x: '#x', web: '#web' }],
  ['JOEY', 278, '$743', '$14.2K', '−14.0%', { x: '#x', telegram: '#telegram' }],
  ['MANIFEST', 3236, '$951', '$157K', '−8.4%', { x: '#x', web: '#web', telegram: '#telegram' }],
  ['Wheels', 481, '$112', '$4.7K', '−7.6%', { x: '#x', web: '#web', telegram: '#telegram' }],
].map(([symbol, holders, text, marketCap, change, links]) => ({
  ...GRADUATED_LANE[0], symbol, key: symbol, name: symbol, href: '#' + symbol, address: 'preview::' + symbol,
  holders, marketCap, change: { text: change, dir: 'down' }, links,
  activity: { volume: { text, window: '24h', label: '24h volume: ' + text } },
}));

export const GraduatedRows = {
  args: { width: 401 },
  argTypes: { width: { control: { type: 'range', min: 340, max: 540 } } },
  render: ({ width }) => (
    <div style={{width}}>
      <KitDefs />
      <Lane group={['graduated', 'Graduated', linkedRows]} amount="2" held onIntent={() => {}} />
    </div>
  ),
};

// The links and the First buy shortcut must never share a hit area.
export const UntradedRow = {
  render: () => (
    <div style={{width: 349}}>
      <KitDefs />
      <Lane group={['new', 'New', [{
        ...NEW_LANE[0], links: { x: '#x', web: '#web', telegram: '#telegram' },
        activity: { volume: { text: null, window: '24h', label: 'No trades yet' }, firstBuy: true },
      }]]} amount="2" onIntent={() => {}} />
    </div>
  ),
};

export const HomePhone = {
  tags: ['blast-phone'],
  parameters: { blastFrame: 'phone' },
  globals: {viewport: {value:'blastPhone'}},
  args: { lane:0, fresh:false, arrivals:false, low:false, filtersOpen:false },
  argTypes: { lane: { control: 'select', options:[0,1,2], labels:{0:'New',1:'Bonding',2:'Graduated'} } },
  render: props => <LaunchesScreenExample key={JSON.stringify(props)} {...props}/>,
};

export const Coin = {
  args: { cap:'16000', price:'0.0000263', move:0.83, holders:296, buyers:14, volume:'$439', topTen:'30%', pending:false },
  render: ({ cap, price, move, holders, buyers, volume, topTen, pending }) =>
    <div style={{maxWidth:960,containerType:'inline-size'}}>
      <div className={layout.terminalHeader}>
        <div className={layout.headerPrice}>
          <MarketPriceRow coinHeader showCurrency={false} price={<CoinPriceFigure price={price} tradeId={null} />}
            cap={{figure:<CoinCapFigure cap={cap} tradeId={null} />}}
            change={{direction:move < 0 ? 'down' : 'up', value:<>{move > 0 ? '+' : ''}{move}% <span>24h price</span></>}}/>
        </div>
        <div className={layout.headerStats}>
          <MarketOverview facts={[
            {label:'Liquidity', value:undefined}, {label:'24h volume', value:volume},
            {label:'Buyers', value:buyers}, {label:'Holders', value:pending ? undefined : holders},
            {label:'Top 10', value:topTen}, {label:'FDV', value:<CoinCapFigure cap={cap} tradeId={null} />},
          ]}/>
        </div>
      </div>
    </div>,
};

export const CoinPriceRecovery = {
  args: { state: 'refreshing' },
  argTypes: { state: { control: 'radio', options: ['refreshing', 'delayed', 'ready'] } },
  render: ({ state }) => <>
    <MarketPriceRow coinHeader showCurrency={false} price={state === 'ready' ? <CoinPriceFigure price="0.0000263" tradeId={null} /> : '—'} />
    <ChartPriceStatus state={state} />
  </>,
};

export const CoinActivityTabs = {
  args: { tab: 'trades' },
  argTypes: { tab: { control: 'select', options: ['holders', 'trades', 'top', 'posts'] } },
  render: args => <div style={{maxWidth:840}}><CoinActivity {...args} /></div>,
};

function ThesisDraft({ pending }) {
  const [draft, setDraft] = useState(pending
    ? { ...EMPTY_DRAFT, stance: 'neutral', body: 'I am watching liquidity and repeat buyers after graduation. '.repeat(16) }
    : EMPTY_DRAFT);
  return <ComposerForm symbol="PICO" draft={draft} onChange={setDraft} creator={false}
    signer="wallet" pending={pending ? "wallet" : null} problems={[]} result={null} onPost={() => {}} />;
}

export const CoinThesisComposer = {
  args: { pending: false },
  render: ({ pending }) => <ThesisDraft pending={pending} key={String(pending)} />,
};

const creatorFees = {
  meme: { accrued: 461200000000n, claimed: 10000000000n, outstanding: 451200000000n },
  quote: { accrued: 3400000000n, claimed: 2400000000n, outstanding: 1000000000n },
};

export const CreatorRewards = {
  args: { graduated: true },
  render: ({ graduated }) => <section className={coinStyles.creatorFees}>
    <h2>Creator</h2>
    <FeeSummary creator={creatorFees} pool={graduated ? creatorFees : undefined}
      units={{ symbol: "PICO", memeDecimals: 6, iconUrl: "/blast-star-eyes-logo.png", quoteSymbol: "SUI", quoteDecimals: 9, quoteType: "0x2::sui::SUI" }} />
  </section>,
};
