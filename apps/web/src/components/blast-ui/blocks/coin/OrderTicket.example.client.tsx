"use client";

import { useState, type ReactNode } from "react";

import { CoinAmount } from "#web/components/blast-ui/CoinAmount.tsx";
import { Presets } from "#web/components/blast-ui/kit/Field.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";

import { TradeBalance, TradeCoin, TradePanel } from "./CoinTradeCard.tsx";
import styles from "./order-ticket.module.css";
import { OrderTicket, type DcaTicket, type LimitTicket, type OrderChoice, type OrderPlan, type OrderTicketAction, type SpanField } from "./OrderTicket.tsx";

type Story = "empty" | "limit-buy" | "limit-swap" | "limit-sell" | "dca" | "dca-recipient" | "signed-out" | "problem" | "short" | "signing" | "failure" | "docked";

const HOUR = String(3_600_000);
const DAY = String(24 * 3_600_000);
const UNITS = [[String(60_000), "min"], [HOUR, "hour"], [DAY, "day"], [String(7 * 24 * 3_600_000), "week"]].map(([value, label]) => ({ value: value!, label: label! }));
const SUI_TYPE = "0x2::sui::SUI";

const SUI = { key: SUI_TYPE, symbol: "SUI", iconUrl: null, round: true };
const JOEY = { key: "joey", symbol: "JOEY", iconUrl: null, round: true };
const SHARES = [["25", "25%"], ["50", "50%"], ["75", "75%"], ["100", "Max"]].map(([value, label]) => ({ value: value!, label: label! }));

/** "≈ $5.60" at the story's own prices. */
const dollars = (value: string, sell: boolean) => `≈ $${(Number(value.replaceAll(",", "")) * (sell ? 5.6 / 1_200_000 : 0.56)).toFixed(2)}`;

/** The pay panel the trade rail passes in. */
function Amount({ label, sell, value, onChange }: Readonly<{ label: string; sell: boolean; value: string; onChange: (value: string) => void }>) {
  return <TradePanel kind="pay" label={label} labelFor="story-order-amount" value={value}
    balance={<TradeBalance figure={sell ? "2.4M" : "140.1"} unit={sell ? "JOEY" : "SUI"} />}
    amount={<TextField line id="story-order-amount" value={value} placeholder="0" inputMode="decimal" autoComplete="off" {...decimalFieldProps(onChange)} />}
    coin={<TradeCoin coin={sell ? JOEY : SUI} />} usd={value ? dollars(value, sell) : null}
    presets={<Presets surface="toolbar" aria-label="Amount presets" options={SHARES} onPick={() => undefined} />} />;
}

const picks = (sign: "−" | "+", list: readonly number[]): readonly OrderChoice[] => list.map((percent) => ({ value: String(percent), label: `${sign}${percent}%` }));

function useSpan(count: string, start: string): SpanField {
  const [value, onChange] = useState(count);
  const [unit, onUnit] = useState(start);
  return { value, onChange, units: UNITS, unit, onUnit };
}

function useLimit(sell: boolean): LimitTicket {
  const [cap, setCap] = useState(sell ? "27,400" : "10,275");
  const [percent, setPercent] = useState(sell ? "100" : "25");
  const [stopOn, setStopOn] = useState(sell);
  const [stop, setStop] = useState("9,590");
  const [stopPercent, setStopPercent] = useState("30");
  const expiry = useSpan("7", DAY);
  return {
    label: sell ? "Sell when market cap rises to" : "Buy when market cap falls to",
    target: { cap, onCap: setCap, percent, onPercent: setPercent, sign: sell ? "+" : "−", picks: sell ? picks("+", [50, 100, 400]) : picks("−", [10, 25, 50]) },
    stop: sell ? { on: stopOn, onToggle: setStopOn, cap: stop, onCap: setStop, percent: stopPercent, onPercent: setStopPercent, sign: "−", picks: picks("−", [10, 30, 50]) } : null,
    expiry,
  };
}

function useDca(toWallet: boolean): DcaTicket {
  const [count, setCount] = useState("5");
  const every = useSpan("1", HOUR);
  const [on, setOn] = useState(false);
  const [cap, setCap] = useState("27,400");
  const [percent, setPercent] = useState("100");
  const [recipient, setRecipient] = useState<string | undefined>(toWallet ? "" : undefined);
  return {
    countLabel: "Buys",
    count: { value: count, onChange: setCount },
    counts: ["3", "5", "10", "24"].map((value) => ({ value, label: value })),
    every,
    limitLabel: "Skip buys above a market cap",
    limit: { on, onToggle: setOn, cap, onCap: setCap, percent, onPercent: setPercent, sign: "+", picks: picks("+", [25, 50, 100]) },
    recipient,
    onRecipient: setRecipient,
  };
}

const VERBS = { limit: "Place limit buy", sell: "Place limit sell", dca: "Start DCA" };
const LABELS = { limit: "You pay", sell: "You sell", dca: "Total to spend" };

/** What stands in the way in each story, first things first. */
function blockOf(story: Story, amount: string, setAmount: (amount: string) => void): OrderTicketAction["block"] {
  if (amount === "") return { reason: "Enter an amount", field: "amount" };
  if (story === "problem" && amount === "1") return { reason: "Use 9.02\u00a0SUI ($5 minimum)", field: "amount", fix: () => setAmount("9.02") };
  if (story === "short") return { reason: "Not enough SUI for the $5 minimum", field: "amount", wrong: true };
  if (story === "dca-recipient") return { reason: "Enter a full Sui wallet address", field: "recipient" };
  return null;
}

const network = (amount: string) => ({ label: "Network fee", value: <CoinAmount named amount={`≈ ${amount}`} symbol="SUI" coinType={SUI_TYPE} /> });

/** What the order will do, as each kind says it. */
function planOf(kind: keyof typeof VERBS, empty: boolean, limited: boolean): OrderPlan {
  const sui = (amount: string) => <CoinAmount named amount={amount} symbol="SUI" coinType={SUI_TYPE} />;
  if (kind === "dca") return {
    outcomes: [{ key: "dca", does: <>Spend {empty ? "SUI" : sui("2")} every hour</>, when: limited ? "Up to 5 buys of JOEY, first now, last in 4 hours, only below $27.4K market cap" : "5 buys of JOEY, first now, last in 4 hours" }],
    trades: 5,
  };
  if (kind === "sell") return { outcomes: [
    { key: "target", does: <>Sell for {sui("about 19.6")}</>, when: "if market cap rises 100%, from $13.7K to $27.4K" },
    { key: "stop", does: <>Sell for {sui("about 6.9")}</>, when: "if market cap drops 30%, from $13.7K to $9.6K" },
  ] };
  return { outcomes: [{ key: "target", does: <>Buy {empty ? "JOEY" : <CoinAmount named amount="about 970K" symbol="JOEY" />}</>, when: "if market cap drops 25%, from $13.7K to $10.3K" }] };
}

const dockAction = (button: ReactNode) => <div className={styles.dock}>{button}</div>;

/** What each story starts with typed in; the others pay 10 SUI. */
const AMOUNTS: Partial<Record<Story, string>> = { empty: "", problem: "1", short: "1", "limit-sell": "1,200,000" };

function kindOf(story: Story): keyof typeof VERBS {
  if (story.startsWith("dca") || story === "docked") return "dca";
  return story === "limit-sell" ? "sell" : "limit";
}

export function OrderTicketExample({ story }: Readonly<{ story: Story }>) {
  const kind = kindOf(story);
  const [amount, setAmount] = useState(AMOUNTS[story] ?? "10");
  const limit = useLimit(kind === "sell");
  const dca = useDca(story === "dca-recipient");
  return <OrderTicket
    id="story"
    amount={<Amount label={LABELS[kind]} sell={kind === "sell"} value={amount} onChange={setAmount} />}
    limit={kind === "dca" ? null : limit}
    dca={kind === "dca" ? dca : null}
    plan={planOf(kind, amount === "", dca.limit.on)}
    facts={[...(story === "limit-swap" ? [{ label: "Swaps first", value: "SUI → USDSUI · 0.3%" }] : []), { label: "Blast fee", value: "0.3%" }, network(kind === "dca" ? "0.28" : "0.08")]}
    failure={story === "failure" ? "You declined in your wallet. Nothing was sent." : null}
    action={{
      verb: VERBS[kind],
      signIn: story === "signed-out" ? { href: "/sign-in", onClick: (event) => event.preventDefault() } : null,
      waiting: false,
      working: story === "signing" ? "Placing order…" : null,
      block: blockOf(story, amount, setAmount),
      onPressStart: () => undefined,
      onPress: () => undefined,
    }}
    dock={story === "docked" ? dockAction : undefined}
  />;
}
