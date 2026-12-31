"use client";

import { useState } from "react";

import { CoinAmount } from "#web/components/blast-ui/CoinAmount.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { payeeProblem } from "@blast/core/lib/sui/ids.ts";

import { AmountPresets } from "./AmountPresets.tsx";
import { TradeBalance, TradeCoin } from "./CoinTradeCard.tsx";
import { OrderTicket, type DcaTicket, type LimitTicket, type OrderChoice, type OrderTicketAction, type SpanField, type TargetField } from "./OrderTicket.tsx";
import type { TicketPay } from "./TicketForm.tsx";

type Story = "empty" | "limit-buy" | "limit-swap" | "limit-sell" | "dca" | "dca-sell" | "dca-recipient" | "signed-out" | "problem" | "short" | "signing" | "failure" | "docked";

const HOUR = String(3_600_000);
const DAY = String(24 * 3_600_000);
const UNITS = [[String(60_000), "min"], [HOUR, "hour"], [DAY, "day"], [String(7 * 24 * 3_600_000), "week"]].map(([value, label]) => ({ value: value!, label: label! }));
const SUI_TYPE = "0x2::sui::SUI";

const SUI = { key: SUI_TYPE, symbol: "SUI", iconUrl: null, round: true };
const JOEY = { key: "joey", symbol: "JOEY", iconUrl: null, round: true };

/** The story's own prices: JOEY at a $13.7K market cap, SUI at $0.56. */
const CAP = 13_700;
const JOEY_PER_SUI = 120_000;
const read = (text: string) => Number(text.replaceAll(",", ""));
const short = (value: number) => value.toLocaleString("en-US", { notation: "compact", maximumSignificantDigits: 3 });
/** "$10.3K". */
const capText = (text: string) => `$${short(read(text))}`;
/** "about 3.33", or "2" when that is all of it. */
const rounded = (value: number) => `${Number(value.toPrecision(3)) === value && value < 1_000 ? "" : "about "}${short(value)}`;
/** "≈ $5.60". */
const dollars = (value: string, sell: boolean) => `≈ $${(read(value) * 0.56 / (sell ? JOEY_PER_SUI : 1)).toFixed(2)}`;

/** The pay side the trade rail passes in. */
function payOf({ label, sell, balance, value, onChange }: Readonly<{ label: string; sell: boolean; balance: string; value: string; onChange: (value: string) => void }>): TicketPay {
  return { label, labelFor: "story-order-amount", value, symbol: sell ? "JOEY" : "SUI", coinType: sell ? "JOEY" : "SUI",
    balance: <TradeBalance figure={balance} unit={sell ? "JOEY" : "SUI"} />,
    amount: <TextField line id="story-order-amount" value={value} placeholder="0" inputMode="decimal" autoComplete="off" {...decimalFieldProps(onChange)} />,
    coin: <TradeCoin coin={sell ? JOEY : SUI} />, usd: value ? dollars(value, sell) : null,
    presets: <AmountPresets onPick={() => undefined} /> };
}

const picks = (sign: "−" | "+", list: readonly number[]): readonly OrderChoice[] => list.map((percent) => ({ value: String(percent), label: `${sign}${percent}%` }));

function useSpan(count: string, start: string): SpanField {
  const [value, onChange] = useState(count);
  const [unit, onUnit] = useState(start);
  return { value, onChange, units: UNITS, unit, onUnit };
}

/** A cap and a percent that write each other. */
function useTarget(sign: "−" | "+", start: string, list: readonly number[]): TargetField {
  const capOf = (text: string) => Math.round(CAP * (1 + (sign === "−" ? -1 : 1) * read(text) / 100)).toLocaleString("en-US");
  const [cap, setCap] = useState(() => capOf(start));
  const [percent, setPercent] = useState(start);
  const away = read(cap) / CAP - 1;
  return {
    cap, percent, picks: picks(sign, list),
    // A cap typed on the other side of now says so.
    sign: away === 0 || cap === "" ? sign : away < 0 ? "−" : "+",
    picked: list.map(String).find((pick) => cap === capOf(pick)) ?? "",
    onCap: (text) => { setCap(text); setPercent(text === "" ? "" : String(Math.round(Math.abs(read(text) / CAP - 1) * 1_000) / 10)); },
    onPercent: (text) => { setPercent(text); setCap(capOf(text)); },
  };
}

function useLimit(sell: boolean): LimitTicket {
  const target = useTarget(sell ? "+" : "−", sell ? "100" : "25", sell ? [50, 100, 400] : [10, 25, 50]);
  const [on, onToggle] = useState(sell);
  const stop = useTarget("−", "30", [10, 30, 50]);
  const expiry = useSpan("7", DAY);
  return { label: sell ? "Sell when market cap rises to" : "Buy when market cap falls to", target, stop: sell ? { ...stop, on, onToggle } : null, expiry };
}

function useDca(sell: boolean, toWallet: boolean): DcaTicket {
  const [count, setCount] = useState("5");
  const every = useSpan("1", HOUR);
  const [on, setOn] = useState(false);
  const cap = useTarget(sell ? "−" : "+", sell ? "50" : "100", sell ? [10, 25, 50] : [25, 50, 100]);
  const [recipient, setRecipient] = useState<string | undefined>(toWallet ? "" : undefined);
  return {
    countLabel: sell ? "Sells" : "Buys",
    count: { value: count, onChange: setCount },
    counts: ["3", "5", "10", "24"].map((value) => ({ value, label: value })),
    every,
    limitLabel: sell ? "Only above a market cap" : "Only below a market cap",
    limit: { ...cap, on, onToggle: setOn },
    recipient,
    onRecipient: setRecipient,
  };
}


const VERBS = { limit: "Place limit buy", sell: "Place limit sell", dca: "Start DCA", dcaSell: "Start DCA sell" };
const LABELS = { limit: "You pay", sell: "You sell", dca: "Total to spend", dcaSell: "Total to sell" };

/** What stands in the way in each story, first things first. */
function blockOf(story: Story, amount: string, { recipient }: DcaTicket, setAmount: (amount: string) => void): OrderTicketAction["block"] {
  if (amount === "") return { reason: "Enter an amount", field: "amount" };
  if (story === "problem" && amount === "1") return { reason: "Use 9.02\u00a0SUI ($5 minimum)", field: "amount", fix: () => setAmount("9.02") };
  if (story === "short") return { reason: "Not enough SUI for the $5 minimum", field: "amount", wrong: true };
  if (recipient === "") return { reason: "Enter an address", field: "recipient" };
  if (recipient !== undefined && payeeProblem(recipient)) return { reason: "Not a Sui address", field: "recipient", wrong: true };
  return null;
}

const sui = (amount: string) => <CoinAmount named amount={amount} symbol="SUI" coinType={SUI_TYPE} />;

/** The network's part, then what the keeper that trades for the order gets: a DCA's comes back, less what it used. */
const networkOf = (isDca: boolean) => [
  { label: "Network fee", value: sui("≈ 0.03") },
  isDca ? { label: "Refundable gas", value: sui("≈ 0.25") } : { label: "Fill fee", value: sui("0.05") },
];

function limitFacts({ target, stop, expiry }: LimitTicket, sell: boolean, amount: number): FormFact[] {
  const gets = (cap: string) => {
    if (sell) return amount ? sui(`≈ ${short(amount / JOEY_PER_SUI * read(cap) / CAP)}`) : "SUI";
    return amount ? <CoinAmount named amount={`≈ ${short(amount * JOEY_PER_SUI * CAP / read(cap))}`} symbol="JOEY" /> : "JOEY";
  };
  const end = { label: "If not filled", value: `Expires in ${spanOf(expiry, 1)}` };
  return [
    { label: `${sell ? "Sell" : "Buy"} at ≈ ${capText(target.cap)}`, value: gets(target.cap) },
    ...(stop?.on ? [{ label: `Stop at ≈ ${capText(stop.cap)}`, value: gets(stop.cap) }] : []),
    end,
  ];
}

/** "4 hours": `times` the span that is set. */
function spanOf({ units, unit, value }: SpanField, times: number): string {
  const length = Number(value) * times;
  return `${length} ${units.find((entry) => entry.value === unit)?.label ?? ""}${length === 1 ? "" : "s"}`;
}

function dcaFacts({ count, every, limit, recipient }: DcaTicket, sell: boolean, amount: number): FormFact[] {
  const trades = Number(count.value);
  const side = sell ? "sell" : "buy";
  const eachSell = amount ? <CoinAmount named amount={short(amount / trades)} symbol="JOEY" /> : "JOEY";
  const eachBuy = amount ? sui(rounded(amount / trades)) : "SUI";
  return [
    ...(sell ? [{ label: "Each sell", value: eachSell }] : [{ label: "Buying", value: "JOEY" }, { label: "Each buy spends", value: eachBuy }]),
    { label: "How often", value: `Every ${spanOf(every, 1).replace(/^1 /, "")}` },
    { label: limit.on ? "Starts" : `First ${side}`, value: "Now" },
    ...(limit.on ? [
      { label: `Number of ${side}s`, value: `Up to ${trades}` },
      { label: sell ? "Only above" : "Only below", value: `≈ ${capText(limit.cap)} market cap` },
    ] : [{ label: `Last ${side}`, value: `In ${spanOf(every, trades - 1)}` }]),
    ...(recipient !== undefined && payeeProblem(recipient) === null ? [
      { label: "All proceeds go to", value: recipient, tone: "warn" as const, wide: true as const },
      { label: "Once sent", value: "Cannot be reversed", tone: "warn" as const },
    ] : []),
  ];
}

/** The costs' own figures, for their total. */
const feesOf = (usd: number, swaps: boolean, gas: number) => [
  ...(swaps ? ["Swap fee", "Order fee"] : ["Blast fee"]).map((label) => ({ label, said: "0.3%", usd: usd * 0.003 })),
  { label: "Network fee", said: `${gas} SUI`, usd: gas * 0.56 },
];

/** What the wallet holds of the coin it pays with. */
function balanceOf(story: Story): string {
  if (sells(kindOf(story))) return "2.4M";
  return story === "short" ? "1.2" : "140.1";
}

/** What each story starts with typed in; the others pay 10 SUI. */
const AMOUNTS: Partial<Record<Story, string>> = { empty: "", problem: "1", short: "1", "limit-sell": "1,200,000", "dca-sell": "1,200,000", docked: "1,200,000" };

function kindOf(story: Story): keyof typeof VERBS {
  if (story === "dca-sell") return "dcaSell";
  if (story.startsWith("dca")) return "dca";
  return story === "limit-sell" || story === "docked" ? "sell" : "limit";
}

const sells = (kind: keyof typeof VERBS) => kind === "sell" || kind === "dcaSell";

const costsOf = (story: Story) => (story === "limit-swap" ? [{ label: "Swap first", value: "SUI → USDSUI" }, { label: "Swap fee", value: "0.3%" }, { label: "Order fee", value: "0.3%" }] : [{ label: "Blast fee", value: "0.3%" }]);

export function OrderTicketExample({ story }: Readonly<{ story: Story }>) {
  const kind = kindOf(story);
  const isDca = kind === "dca" || kind === "dcaSell";
  const [amount, setAmount] = useState(AMOUNTS[story] ?? "10");
  const limit = useLimit(kind === "sell");
  const dca = useDca(kind === "dcaSell", story === "dca-recipient");
  return <OrderTicket
    id="story"
    side={sells(kind) ? "sell" : "buy"}
    amount={payOf({ label: LABELS[kind], sell: sells(kind), balance: balanceOf(story), value: amount, onChange: setAmount })}
    limit={isDca ? null : limit}
    dca={isDca ? dca : null}
    facts={isDca ? dcaFacts(dca, sells(kind), read(amount)) : limitFacts(limit, kind === "sell", read(amount))}
    costs={[...costsOf(story), ...networkOf(isDca)]}
    fees={amount ? feesOf(read(amount) * 0.56 / (sells(kind) ? JOEY_PER_SUI : 1), story === "limit-swap", isDca ? 0.03 : 0.08) : null}
    failure={story === "failure" ? "The order could not be placed. Nothing was sent. Try again." : null}
    action={{
      terms: amount,
      verb: VERBS[kind],
      signIn: story === "signed-out" ? { href: "/sign-in", onClick: (event) => event.preventDefault() } : null,
      waiting: false,
      working: story === "signing" ? "Placing order…" : null,
      block: blockOf(story, amount, dca, setAmount),
      onPress: () => undefined,
    }}
  />;
}
