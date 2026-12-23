"use client";

import clsx from "clsx";
import { useEffect, useState, type ReactNode } from "react";

import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";

import { kitSlots } from "./board-slots.ts";
import { AmountField, AmountOutput, FieldBox, FieldBoxInput, Presets } from "./Field.tsx";
import { PAY_COIN_ICON } from "./icons-coin.tsx";
import { CoinCaretIcon } from "./icons.tsx";
import { FlipButton } from "./IconButton.tsx";
import { KitButton } from "./KitButton.tsx";
import type { ActionBlock } from "./MainAction.tsx";
import { PasteChip } from "./PasteChip.tsx";
import { Switch } from "./Switch.tsx";
import { Tile } from "./Tile.tsx";
import { FormSetting, TransactionForm, type TransactionFormProps } from "./TransactionForm.tsx";
import styles from "./TransactionForm.example.module.css";

const act = () => {};
const PRESETS = ["25%", "50%", "75%", "Max"].map((value) => ({ value, label: value }));
const BLAST_PAYS = { label: "Network fee", value: "Paid by Blast" };

function Coin({ symbol, picks = true }: Readonly<{ symbol: string; picks?: boolean }>) {
  const icon = symbol === "SUI" || symbol === "USDC" ? PAY_COIN_ICON[symbol] : null;
  const face = icon
    // eslint-disable-next-line @next/next/no-img-element -- a local coin mark
    ? <img alt="" className="sw-ci" height={28} src={icon} width={28} />
    : <Tile decorative face symbol={symbol} toneKey={symbol} />;
  return <KitButton aria-haspopup={picks ? "dialog" : undefined} aria-label={`${symbol}. Change coin`} className={kitSlots.swapCoin} onClick={act}>
    {face}<span className={styles.symbol}>{symbol}</span>{picks ? <CoinCaretIcon /> : null}
  </KitButton>;
}

/** What the trader types: the label and the balance, the amount and its coin, the dollars and the quick amounts. */
function Pay({ id, label = "You pay", coin = "SUI", amount, balance, usd, bad = false }: Readonly<{ id: string; label?: string; coin?: string; amount: string; balance: string; usd: string; bad?: boolean }>) {
  const [typed, setTyped] = useState(amount);
  return <AmountField aria-invalid={bad} fit id={id} label={label} top={<span className="num">Balance {balance}</span>} trailing={<Coin symbol={coin} />} value={typed}
    {...decimalFieldProps(setTyped)}
    sub={<><span className="num">{typed === "" ? null : usd}</span><Presets aria-label="A share of your balance" onPick={act} options={PRESETS} surface="toolbar" /></>} />;
}

function Get({ label = "You get", coin, amount, usd = "" }: Readonly<{ label?: string; coin: string; amount: string; usd?: string }>) {
  // Only the figure waits: its place, its coin and the button stay where they are.
  if (amount === "") return <AmountOutput label={label} sub={<SkeletonText>≈ $31.87</SkeletonText>} top={<span />} trailing={<Coin symbol={coin} />} value={<SkeletonText>971,400</SkeletonText>} />;
  return <AmountOutput fit label={label} sub={<span className="num">{usd || "\u00a0"}</span>} top={<span />} trailing={<Coin symbol={coin} />} value={amount} zero={amount === "0"} />;
}

function Pair({ children }: Readonly<{ children: readonly [ReactNode, ReactNode] }>) {
  return <>{children[0]}<FlipButton label="Swap the two coins" off={false} onFlip={act} />{children[1]}</>;
}

function Small({ id, label, value, sign, unit }: Readonly<{ id: string; label: string; value: string; sign?: string; unit?: string }>) {
  const [typed, setTyped] = useState(value);
  return <FieldBox className={clsx(styles.small, sign && styles.signed)} element="div" num size="sm" surface="toolbar">
    {sign ? <span aria-hidden="true">{sign}</span> : null}<FieldBoxInput aria-label={label} id={id} inputMode="decimal" {...decimalFieldProps(setTyped)} value={typed} />{unit ? <span aria-hidden="true">{unit}</span> : null}
  </FieldBox>;
}

const SPANS = [{ value: "min", label: "min" }, { value: "hour", label: "hour" }, { value: "day", label: "day" }, { value: "week", label: "week" }] as const;

const slippage = <Presets aria-label="Max slippage" onPick={act} options={["0.5%", "1%", "2%"].map((value) => ({ value, label: value }))} surface="toolbar" value="1%" />;

function Address({ value }: Readonly<{ value: string }>) {
  const [typed, setTyped] = useState(value);
  return <FieldBox element="div" mono><FieldBoxInput aria-label="To address or name.sui" onChange={(event) => setTyped(event.target.value)} placeholder="To: 0x… or name.sui" value={typed} /><PasteChip target={{ current: null }} value={typed} /></FieldBox>;
}

const swapRows = (minimum: string | null) => [{ label: "You get at least", value: minimum }, { label: "Blast fee", value: "0.3%" }, BLAST_PAYS];
const swapDetails = [{ label: "Rate", value: "1 SUI = 97,140 JOEY" }, { label: "Price impact", value: "0.41%" }, { label: "Route", value: "SUI → USDC → JOEY · Cetus" }, { label: "Max slippage", value: slippage }];
const onlyBlock = (block: ActionBlock) => ({ verb: "Buy JOEY", onPress: act, block });

function swap(id: string, amount: string, out: string, usd: string, props: Partial<TransactionFormProps> = {}): TransactionFormProps {
  return {
    "aria-label": "Swap", details: swapDetails, facts: swapRows(out === "0" ? null : "961,300 JOEY"), action: { verb: "Buy 971K JOEY", onPress: act },
    inputs: <Pair><Pay amount={amount} balance="140.1 SUI" id={id} usd={usd} /><Get amount={out} coin="JOEY" usd={out === "0" ? "" : usd} /></Pair>,
    ...props,
  };
}

/** A trigger beside an amount: the market cap it waits for, at the amount's own size. */
function Target({ id, label, cap, percent, picks }: Readonly<{ id: string; label: string; cap: string; percent: string; picks: readonly string[] }>) {
  const [typed, setTyped] = useState(cap);
  const sign = picks[0].slice(0, 1);
  return <AmountField fit id={id} label={label} lead="$" top={<span className="num">Now $13.7K</span>} trailing={<Small id={`${id}-percent`} label="Percent from now" sign={sign} unit="%" value={percent} />} value={typed} {...decimalFieldProps(setTyped)}
    sub={<><span /><Presets aria-label="Percent from now" onPick={act} options={picks.map((value) => ({ value, label: value }))} surface="toolbar" value={`${sign}${percent}%`} /></>} />;
}

const STORIES = {
  one: {
    "aria-label": "Withdraw", action: { verb: "Withdraw 2 SUI", onPress: act },
    inputs: <><Pay amount="2" balance="140.1 SUI" id="tf-one" label="You send" usd="≈ $6.40" /><Address value="pal.sui" /></>,
    facts: [{ label: "Goes to", value: "0x5c3e…9e1a" }, BLAST_PAYS, { label: "Once sent", value: "Cannot be reversed", tone: "warn" }],
  },
  empty: swap("tf-empty", "", "0", "", { action: onlyBlock({ reason: "Enter an amount", goTo: act }) }),
  ready: swap("tf-ready", "10", "971,400", "≈ $32.00"),
  blocked: swap("tf-blocked", "1", "97,140", "≈ $3.20", { facts: swapRows("96,130 JOEY"), action: onlyBlock({ reason: "Enter at least $5", tone: "wrong", goTo: act }) }),
  short: swap("tf-short", "400", "38,856,000", "≈ $1,280.00", { facts: swapRows("38.4M JOEY"), action: onlyBlock({ reason: "Not enough SUI", tone: "wrong", goTo: act }) }),
  waiting: swap("tf-waiting", "10", "", "≈ $32.00", { facts: swapRows(null), waiting: true, action: { verb: "Buy JOEY", onPress: act, waiting: true } }),
  working: swap("tf-working", "10", "971,400", "≈ $32.00", { action: { verb: "Buy 971K JOEY", onPress: act, working: "Confirm in your wallet…" } }),
  error: swap("tf-error", "10", "971,400", "≈ $32.00", { error: "The price changed before sending. Nothing was sent. Code: price_moved. Reference: 7f3a-91c2." }),
  cancelled: swap("tf-cancelled", "10", "971,400", "≈ $32.00", { notice: "You cancelled in your wallet. Nothing was sent." }),
  long: {
    ...swap("tf-long", "", "0", ""),
    inputs: <Pair><Pay amount="1,234,567.890123" balance="98,765,432.109876 BLASTOFF" coin="BLASTOFFTOTHEMOON" id="tf-long" usd="≈ $1,234,567.89" /><Get amount="987,654,321,098,765.432109" coin="SUPERLONGTICKER" usd="≈ $1,230,101.02" /></Pair>,
    facts: [{ label: "You get at least", value: "977,777,777,887,777.777788 SUPERLONGTICKER" }, { label: "Blast fee", value: "0.3% · 3,703.703671 BLASTOFFTOTHEMOON" }, { label: "Network fee", value: "Paid from your SUI" }, { label: "Price impact", value: "14.2%", tone: "down" }],
    error: "The swap could not be sent because the pool moved more than your max slippage allows. Nothing was sent. Code: slippage_exceeded. Reference: 7f3a-91c2-44de-a001.",
    action: { verb: "Buy", onPress: act, block: { reason: "Set a market cap below $13.7K, or the order fills right away", tone: "wrong", goTo: act } },
  },
  limit: {
    "aria-label": "Limit buy", action: { verb: "Place limit buy", onPress: act },
    inputs: <><Pay amount="10" balance="140.1 SUI" id="tf-limit" usd="≈ $32.00" /><Target cap="10,300" id="tf-cap" label="Buy when market cap drops to" percent="25" picks={["−10%", "−25%", "−50%"]} /></>,
    settings: <FormSetting htmlFor="tf-expiry" label="Expires in"><Small id="tf-expiry" label="Expires in" value="7" /><Presets aria-label="Time unit" onPick={act} options={SPANS} surface="toolbar" value="day" /></FormSetting>,
    facts: [{ label: "Tries to buy", value: "about 1.29M JOEY" }, { label: "When", value: "Market cap is $10.3K or less" }, { label: "Not filled in 7 days", value: "Nothing is bought" }, { label: "Blast fee", value: "0.3%" }, { label: "Network fee", value: "≈ 0.05 SUI" }],
  },
  stop: {
    "aria-label": "Limit sell", action: { verb: "Place limit sell", onPress: act },
    inputs: <><Pay amount="971,400" balance="1.2M JOEY" coin="JOEY" id="tf-stop" label="You sell" usd="≈ $31.87" /><Target cap="27,400" id="tf-profit" label="Sell when market cap rises to" percent="100" picks={["+50%", "+100%", "+400%"]} /></>,
    settings: <><FormSetting label="Also sell if it drops (stop loss)"><Switch aria-label="Stop loss" defaultChecked /></FormSetting><FormSetting htmlFor="tf-stop-cap" label="Stop at market cap"><Small id="tf-stop-cap" label="Stop at market cap" sign="$" value="9,600" /><Small id="tf-stop-percent" label="Percent below now" sign="−" unit="%" value="30" /></FormSetting>
      <FormSetting htmlFor="tf-stop-expiry" label="Expires in"><Small id="tf-stop-expiry" label="Expires in" value="7" /><Presets aria-label="Time unit" onPick={act} options={SPANS} surface="toolbar" value="day" /></FormSetting></>,
    facts: [{ label: "If it rises to $27.4K", value: "You get about 19.8 SUI" }, { label: "If it drops to $9.6K", value: "You get about 6.9 SUI" }, { label: "Neither in 7 days", value: "Nothing is sold" }, { label: "Blast fee", value: "0.3%" }, { label: "Network fee", value: "≈ 0.05 SUI" }],
  },
  dca: {
    "aria-label": "DCA buy", action: { verb: "Start DCA", onPress: act },
    inputs: <Pay amount="10" balance="140.1 SUI" id="tf-dca" label="You pay in total" usd="≈ $32.00" />,
    settings: <><FormSetting htmlFor="tf-count" label="Buys"><Small id="tf-count" label="Buys" value="5" /><Presets aria-label="Buys" num onPick={act} options={["3", "5", "10", "24"].map((value) => ({ value, label: value }))} surface="toolbar" value="5" /></FormSetting>
      <FormSetting htmlFor="tf-every" label="One every"><Small id="tf-every" label="One every" value="1" /><Presets aria-label="Time unit" onPick={act} options={SPANS} surface="toolbar" value="hour" /></FormSetting>
      <FormSetting label="Skip buys above a market cap"><Switch aria-label="Skip buys above a market cap" /></FormSetting>
      <FormSetting label="Send to another wallet"><Switch aria-label="Send to another wallet" /></FormSetting></>,
    facts: [{ label: "Each buy", value: "2 SUI of JOEY" }, { label: "How often", value: "Every hour" }, { label: "First buy", value: "Now" }, { label: "Last buy", value: "In about 4 hours" }, { label: "Blast fee", value: "0.3%" }, { label: "Network fee", value: "≈ 0.05 SUI" }],
  },
  bridge: {
    "aria-label": "Bridge", action: { verb: "Bridge 100 USDC", onPress: act },
    inputs: <Pair><Pay amount="100" balance="420 USDC" coin="USDC" id="tf-bridge" label="From Base" usd="≈ $100.00" /><Get amount="31.21" coin="SUI" label="To Sui" usd="≈ $99.87" /></Pair>,
    facts: [{ label: "You get at least", value: "31.05 SUI" }, { label: "Fee", value: "$0.13" }, { label: "Arrives", value: "In about 1 min" }],
    details: [{ label: "Route", value: "Mayan Swift" }, { label: "Max slippage", value: "0.5%" }, { label: "If it fails", value: "USDC returns to 0x5c3e…9e1a" }],
  },
  presale: {
    "aria-label": "Buy allocation", action: { verb: "Buy allocation · 50 SUI", onPress: act },
    inputs: <Pay amount="50" balance="140.1 SUI" id="tf-presale" usd="≈ $160.00" />,
    facts: [{ label: "You get if it closed now", value: "about 1.2M STONE" }, { label: "Locked until it closes", value: "28 Dec, 18:00" }, { label: "SUI not used", value: "Refunded" }, { label: "If it misses the target", value: "Full refund" }, { label: "Tokens unlock", value: "At launch" }],
  },
  boost: {
    "aria-label": "Boost X69", action: { verb: "Pay 25 SUI", onPress: act },
    inputs: <AmountOutput fit={false} label="On Trending at" trailing={<Coin picks={false} symbol="X69" />} value="#2 to #5" />,
    facts: [{ label: "Starts", value: "Now" }, { label: "Lasts", value: "24 hours" }, { label: "Shown with", value: "A Boosted tag" }, BLAST_PAYS],
    details: [{ label: "First place", value: "Earned, never sold" }, { label: "Under $1,000 market cap", value: "Hidden, time keeps running" }, { label: "Blast can take it down", value: "Yes" }],
  },
  launch: {
    "aria-label": "Launch JOEY", action: { verb: "Launch $JOEY", onPress: act },
    inputs: <Pay amount="5" balance="140.1 SUI" id="tf-launch" label="Your first buy" usd="≈ $16.00" />,
    facts: [{ label: "Creation fee", value: "Free" }, { label: "Network fee, unused part returns", value: "2 SUI" }, { label: "You need", value: "7 SUI" }],
  },
} satisfies Record<string, TransactionFormProps>;

export type TransactionFormStory = keyof typeof STORIES;

export function TransactionFormExample({ story }: Readonly<{ story: TransactionFormStory }>) {
  return <div className={styles.card}><TransactionForm {...STORIES[story]} /></div>;
}

const LONG_ERROR = "The swap could not be sent because the pool moved more than your max slippage allows. Nothing was sent. Code: slippage_exceeded. Reference: 7f3a-91c2-44de-a001.";
const PLAY = ["blocked", "waiting", "ready", "working", "error"] as const;
/** How long the steps nobody presses take. */
const STEP_MS = { waiting: 900, working: 1200 } as const;

/** One trade from start to failure and again, to watch how the form moves between its states. Press the button. */
export function TransactionFormPlay() {
  const [step, setStep] = useState<(typeof PLAY)[number]>("blocked");
  const next = () => setStep((now) => (now === "error" ? "working" : PLAY[PLAY.indexOf(now) + 1]!));
  useEffect(() => {
    if (step !== "waiting" && step !== "working") return;
    const timer = setTimeout(next, STEP_MS[step]);
    return () => clearTimeout(timer);
  }, [step]);
  const waiting = step === "waiting";
  const blocked = step === "blocked";
  const form = swap("tf-play", "10", waiting ? "" : blocked ? "0" : "971,400", "≈ $32.00", {
    waiting, facts: swapRows(waiting || blocked ? null : "961,300 JOEY"), error: step === "error" ? LONG_ERROR : null,
    action: { verb: waiting ? "Buy JOEY" : "Buy 971K JOEY", onPress: next, waiting, working: step === "working" ? "Confirm in your wallet…" : null, block: blocked ? { reason: "Enter at least $5", tone: "wrong", goTo: next } : null },
  });
  return <div className={styles.card}><TransactionForm {...form} /></div>;
}
