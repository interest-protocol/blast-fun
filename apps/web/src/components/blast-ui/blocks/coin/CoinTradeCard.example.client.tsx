"use client";

import { useState } from "react";

import { quoteRows, type QuoteFacts } from "./quote-rows.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { TransactionForm } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";

import { AmountPresets } from "./AmountPresets.tsx";
import { CoinTradeCard, SlippageChoices, TradeBalance, TradeCoin, TradeDock, TradePair, TradePanel, type TradeSide } from "./CoinTradeCard.tsx";
import styles from "./coin-trade-card.module.css";

type Story = "graduated" | "curve" | "curve-sell" | "quote-coin" | "signed-out" | "reading" | "over" | "docked" | "long-route" | "review" | "failed";
type Coin = Readonly<{ key: string; round: boolean; symbol: string; name: string; iconUrl: null; coinType: string }>;

const SUI: Coin = { key: "sui", round: true, symbol: "SUI", name: "Sui", iconUrl: null, coinType: "0x2::sui::SUI" };
const USDC: Coin = { key: "usdc", round: true, symbol: "USDC", name: "USD Coin", iconUrl: null, coinType: "0xdba3::usdc::USDC" };
const ONE: Coin = { key: "one", round: true, symbol: "ONE", name: "ONE", iconUrl: null, coinType: "0x1::one::ONE" };
const JOEY: Coin = { key: "joey", round: false, symbol: "JOEY", name: "JOEY", iconUrl: null, coinType: "0xbcd7::joey::JOEY" };
const QSUI: Coin = { key: "qsui", round: false, symbol: "QSUI", name: "Quantum Sui", iconUrl: null, coinType: "0xb5d5::qsui::QSUI" };

const MODES = ["market", "limit", "dca"] as const;
const NAMES = { market: "Market", limit: "Limit", dca: "DCA" } as const;
const HINTS = { market: "Now", limit: "At your target", dca: "Over time" } as const;

const FILLED: QuoteFacts = {
  minimum: { text: "61,170 JOEY", exact: "61,170.204551 JOEY" },
  blastFee: "0.3%",
  network: "Paid by Blast",
  rate: "1 USDC = 61,822 JOEY",
  impact: { value: "0.41%", tone: null },
  slippage: "1%",
  route: "Cetus",
};
const EMPTY: QuoteFacts = { minimum: null, blastFee: null, network: "Paid by Blast", rate: null, impact: null, slippage: "1%", route: null };

/** Each story's coins and figures: what a trader sees on that kind of coin. */
type Setup = Readonly<{ side: TradeSide; pay: Coin; get: Coin; amount: string; out: string; payFixed: boolean; getFixed: boolean; payBalance: string; getBalance: string }>;
const BUY_JOEY: Setup = { side: "buy", pay: USDC, get: JOEY, amount: "1", out: "61,822", payFixed: false, getFixed: false, payBalance: "2.6", getBalance: "6,396.63" };
const SETUPS: Record<Story, Setup> = {
  graduated: BUY_JOEY,
  curve: { ...BUY_JOEY, pay: SUI, payFixed: true, getFixed: true },
  "curve-sell": { side: "sell", pay: JOEY, get: SUI, amount: "120,000", out: "0.1924", payFixed: true, getFixed: true, payBalance: "6,396.63", getBalance: "2.6" },
  "quote-coin": { ...BUY_JOEY, pay: ONE, get: QSUI, payFixed: true, getFixed: true },
  "signed-out": { ...BUY_JOEY, amount: "", out: "0" },
  reading: { ...BUY_JOEY, amount: "", out: "0" },
  over: { ...BUY_JOEY, amount: "5" },
  docked: BUY_JOEY,
  "long-route": BUY_JOEY,
  review: BUY_JOEY,
  failed: BUY_JOEY,
};

const stop = (symbol: string) => ({ coinType: `0x${symbol.toLowerCase()}`, symbol, iconUrl: null });

function routeOf(...coins: ReturnType<typeof stop>[]) {
  const venues = ["Cetus", "Bluefin", "Aftermath"];
  return {
    label: `${coins.map((coin) => coin.symbol).join(" → ")} · Sui pools`, coins,
    steps: coins.slice(1).map((to, index) => ({ from: coins[index]!, to, venue: venues[index % venues.length]! })),
  };
}
const LONG_ROUTE = routeOf(stop("USDC"), stop("DEEP"), stop("WAL"), stop("SUI"), stop("BLUE"), stop("JOEY"));

/** What the story's quote says; a second look names the price that moved and what the trade now costs. */
function storyRows(story: Story, filled: boolean) {
  if (!filled) return { facts: EMPTY };
  if (story === "long-route") return { facts: { ...FILLED, route: LONG_ROUTE } };
  if (story !== "review") return { facts: FILLED };
  return { facts: { ...FILLED, network: "≈ 0.00257 SUI" }, priceChanged: true, warnings: [{ label: "Low payout", value: "About 14% less than you put in", tone: "down" as const }] };
}

function storyAction(story: Story, filled: boolean, verb: string) {
  const onPress = () => undefined;
  if (story === "signed-out") return { verb: "Sign in", onPress };
  if (story === "reading") return { verb, waiting: true, onPress };
  if (story === "over") return { verb, block: { reason: "Not enough USDC", tone: "wrong" as const }, onPress };
  if (story === "review") return { verb: "Price changed. Confirm swap", onPress };
  return { verb, block: filled ? null : { reason: "Enter an amount" }, onPress };
}

function Picker({ coin }: Readonly<{ coin: Coin }>) {
  return <DisclosureButton aria-label={`Change coin (${coin.symbol})`} className={styles.fixedCoin} leadingIcon={<CoinMark coin={coin} size={28} />} onClick={() => undefined}>
    <span className={styles.tokSymbol}><span className="ticker">{coin.symbol}</span></span>
  </DisclosureButton>;
}

function PayBalance({ story, setup }: Readonly<{ story: Story; setup: Setup }>) {
  if (story === "signed-out") return <TradeBalance>Sign in to see your balance</TradeBalance>;
  if (story === "reading") return <TradeBalance pending />;
  if (story === "over") return <TradeBalance tone="down" figure={setup.payBalance} unit={setup.pay.symbol} />;
  return <TradeBalance figure={setup.payBalance} unit={setup.pay.symbol} />;
}

function GetBalance({ story, setup }: Readonly<{ story: Story; setup: Setup }>) {
  if (story === "signed-out") return null;
  return <TradeBalance pending={story === "reading"} figure={setup.getBalance} unit={setup.get.symbol} />;
}

export function CoinTradeCardExample({ story }: Readonly<{ story: Story }>) {
  const setup = SETUPS[story];
  const [side, setSide] = useState<TradeSide>(setup.side);
  const [mode, setMode] = useState<(typeof MODES)[number]>("market");
  const [open, setOpen] = useState(story === "graduated" || story === "long-route");
  const [slippage, setSlippage] = useState(100);
  const [amount, setAmount] = useState(setup.amount);
  const filled = setup.amount !== "";
  const verb = `${side === "buy" ? "Buy" : "Sell"} ${side === "buy" ? setup.get.symbol : setup.pay.symbol}`;
  return (
    <CoinTradeCard id="story-trade" side={side} onSide={setSide} data-trade-dock={story === "docked" || undefined}
      modes={<UnderlineTabs label="Order type" tabs={MODES} tab={mode} names={NAMES} hints={HINTS} onTab={setMode} />}>
      <div id={`story-trade-panel-${side}`} role="tabpanel" aria-labelledby={`story-trade-tab-${side}`} className={styles.card}>
        <TransactionForm aria-label={verb} inputs={<TradePair>
          <TradePanel kind="pay" label={side === "buy" ? "You pay" : "You sell"} labelFor="story-amount"
            balance={<PayBalance story={story} setup={setup} />}
            value={amount}
            amount={<TextField line id="story-amount" value={amount} placeholder="0" inputMode="decimal" autoComplete="off" aria-invalid={story === "over"} {...decimalFieldProps(setAmount)} />}
            coin={setup.payFixed ? <TradeCoin coin={setup.pay} /> : <Picker coin={setup.pay} />}
            usd={filled ? "$1.00" : null}
            presets={<AmountPresets onPick={() => undefined} />} />
          <TradePanel kind="receive" label="You get" balance={<GetBalance story={story} setup={setup} />}
            value={setup.out} muted={!filled}
            coin={setup.getFixed ? <TradeCoin coin={setup.get} /> : <Picker coin={setup.get} />}
            usd={filled ? "$0.99" : null} />
        </TradePair>}
          {...quoteRows(storyRows(story, filled), <SlippageChoices bps={slippage} onChange={setSlippage} />)} detailsOpen={open} onDetailsOpen={setOpen}
          waiting={story === "reading"} error={story === "failed" ? "The price moved before the trade landed. Nothing was sent." : null}
          action={storyAction(story, filled, verb)} dock={(end) => <TradeDock docked={story === "docked"}>{end}</TradeDock>} />
      </div>
    </CoinTradeCard>
  );
}
