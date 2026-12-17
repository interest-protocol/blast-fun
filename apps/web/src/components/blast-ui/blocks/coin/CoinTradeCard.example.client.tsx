"use client";

import { useState } from "react";

import { CoinQuote, type QuoteFacts } from "#web/components/blast-ui/blocks/coin/CoinQuote.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { Presets } from "#web/components/blast-ui/kit/Field.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import swap from "#web/components/social/coins/coins.module.css";

import { TradeBalance, CoinTradeCard, TradeCoin, TradePair, TradePanel, type TradeSide } from "./CoinTradeCard.tsx";

type Story = "graduated" | "curve" | "curve-sell" | "quote-coin" | "signed-out" | "reading";

const SUI = { key: "sui", round: true, symbol: "SUI", name: "Sui", iconUrl: null, coinType: "0x2::sui::SUI" };
const USDC = { key: "usdc", round: true, symbol: "USDC", name: "USD Coin", iconUrl: null, coinType: "0xdba3::usdc::USDC" };
const ONE = { key: "one", round: true, symbol: "ONE", name: "ONE", iconUrl: null, coinType: "0x1::one::ONE" };
const JOEY = { key: "joey", round: false, symbol: "JOEY", name: "JOEY", iconUrl: null, coinType: "0xbcd7::joey::JOEY" };
const QSUI = { key: "qsui", round: false, symbol: "QSUI", name: "Quantum Sui", iconUrl: null, coinType: "0xb5d5::qsui::QSUI" };

const MODES = ["market", "limit", "dca"] as const;
const NAMES = { market: "Market", limit: "Limit", dca: "DCA" } as const;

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

function Picker({ coin }: Readonly<{ coin: typeof SUI }>) {
  return <DisclosureButton aria-label={`Change coin (${coin.symbol})`} className={swap.tokPick} leadingIcon={<CoinMark coin={coin} size={28} />} onClick={() => undefined}>
    <span className={`${swap.tokSymbol} ticker`}>{coin.symbol}</span>
  </DisclosureButton>;
}

export function CoinTradeCardExample({ story }: Readonly<{ story: Story }>) {
  const [side, setSide] = useState<TradeSide>(story === "curve-sell" ? "sell" : "buy");
  const [mode, setMode] = useState<(typeof MODES)[number]>("market");
  const [open, setOpen] = useState(false);
  const filled = story === "graduated" || story === "curve" || story === "curve-sell" || story === "quote-coin";
  const [amount, setAmount] = useState(filled ? (story === "curve-sell" ? "120,000" : "1") : "");
  const pay = story === "curve" ? SUI : story === "quote-coin" ? ONE : story === "curve-sell" ? JOEY : USDC;
  const get = story === "curve-sell" ? SUI : story === "quote-coin" ? QSUI : JOEY;
  return (
    <CoinTradeCard id="story-trade" side={side} onSide={setSide}
      modes={<UnderlineTabs label="Order type" tabs={MODES} tab={mode} names={NAMES} onTab={setMode} />}>
      <div id={`story-trade-panel-${side}`} role="tabpanel" aria-labelledby={`story-trade-tab-${side}`} className={swap.tradeBody}>
        <TradePair>
          <TradePanel kind="pay" label={side === "buy" ? "You pay" : "You sell"} labelFor="story-amount"
            balance={story === "signed-out" ? <TradeBalance>Sign in to see your balance</TradeBalance> : <TradeBalance pending={story === "reading"} figure={story === "curve-sell" ? "6,396.63" : "2.6"} unit={pay.symbol} />}
            value={amount}
            amount={<input id="story-amount" value={amount} placeholder="0" inputMode="decimal" autoComplete="off" {...decimalFieldProps(setAmount)} />}
            coin={story === "curve-sell" ? <TradeCoin coin={pay} /> : <Picker coin={pay} />}
            usd={filled ? "$1.00" : null}
            presets={<Presets surface="toolbar" aria-label="Amount presets" options={[{ value: "25", label: "25%" }, { value: "50", label: "50%" }, { value: "75", label: "75%" }, { value: "100", label: "Max" }]} onPick={() => undefined} />} />
          <TradePanel kind="receive" label="You get"
            balance={story === "signed-out" ? null : <TradeBalance pending={story === "reading"} figure={story === "curve-sell" ? "2.6" : "6,396.63"} unit={get.symbol} />}
            value={filled ? (story === "curve-sell" ? "0.1924" : "61,822") : "0"} muted={!filled}
            coin={story === "curve-sell" || story === "curve" || story === "quote-coin" ? <TradeCoin coin={get} /> : <Picker coin={get} />}
            usd={filled ? "$0.99" : null} />
        </TradePair>
        <CoinQuote id="story-quote" facts={filled ? FILLED : EMPTY} open={open} onOpenChange={setOpen}>
          <KitButton data-trade="" variant="primary" size="xl" disabled={!filled}>{story === "signed-out" ? "Sign in to trade" : `${side === "buy" ? "Buy" : "Sell"} ${side === "buy" ? get.symbol : pay.symbol}`}</KitButton>
        </CoinQuote>
      </div>
    </CoinTradeCard>
  );
}
