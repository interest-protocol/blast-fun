"use client";

import { useEffect, useState, type ReactNode } from "react";

import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";

import { kitSlots } from "./board-slots.ts";
import { AmountField, AmountOutput, FieldBox, FieldBoxInput, Presets } from "./Field.tsx";
import { PAY_COIN_ICON } from "./icons-coin.tsx";
import { CoinCaretIcon, PlusIcon } from "../Icons.tsx";
import { FlipButton } from "./IconButton.tsx";
import { KitButton } from "./KitButton.tsx";
import type { ActionBlock } from "./MainAction.tsx";
import { PasteChip } from "./PasteChip.tsx";
import { Tile } from "./Tile.tsx";
import { FactRows, FormSection, TransactionForm, type TransactionFormProps } from "./TransactionForm.tsx";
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
function Pay({ id, label = "You pay", coin = "SUI", initialAmount, balance, usd, bad = false }: Readonly<{ id: string; label?: string; coin?: string; initialAmount: string; balance: string; usd: string; bad?: boolean }>) {
  const [typed, setTyped] = useState(initialAmount);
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

const slippage = <Presets aria-label="Max slippage" onPick={act} options={["0.5%", "1%", "2%"].map((value) => ({ value, label: value }))} surface="toolbar" value="1%" />;

function Address({ initialValue }: Readonly<{ initialValue: string }>) {
  const [typed, setTyped] = useState(initialValue);
  return <FieldBox element="div" mono><FieldBoxInput aria-label="To address or name.sui" onChange={(event) => setTyped(event.target.value)} placeholder="To: 0x… or name.sui" value={typed} /><PasteChip target={{ current: null }} value={typed} /></FieldBox>;
}

const swapRows = (minimum: string | null) => [{ label: "You get at least", value: minimum }, { label: "Blast fee", value: "0.3%" }, BLAST_PAYS];
const swapDetails = [{ label: "Rate", value: "1 SUI = 97,140 JOEY" }, { label: "Price impact", value: "0.41%" }, { label: "Route", value: "SUI → USDC → JOEY · Cetus" }, { label: "Max slippage", value: slippage }];
const onlyBlock = (block: ActionBlock) => ({ verb: "Buy JOEY", onPress: act, block });

function swap(id: string, amount: string, out: string, usd: string, props: Partial<TransactionFormProps> = {}): TransactionFormProps {
  return {
    "aria-label": "Swap", details: swapDetails, facts: swapRows(out === "0" ? null : "961,300 JOEY"), action: { verb: "Buy 971K JOEY", onPress: act },
    inputs: <Pair><Pay initialAmount={amount} balance="140.1 SUI" id={id} usd={usd} /><Get amount={out} coin="JOEY" usd={out === "0" ? "" : usd} /></Pair>,
    ...props,
  };
}

const STORIES = {
  one: {
    "aria-label": "Withdraw", action: { verb: "Withdraw 2 SUI", onPress: act },
    inputs: <><Pay initialAmount="2" balance="140.1 SUI" id="tf-one" label="You send" usd="≈ $6.40" /><Address initialValue="pal.sui" /></>,
    facts: [{ label: "Goes to", value: `0x${"5c3e9e1a".repeat(8)}`, wide: true }, BLAST_PAYS, { label: "Once sent", value: "Cannot be reversed", tone: "warn" }],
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
    inputs: <Pair><Pay initialAmount="1,234,567.890123" balance="98,765,432.109876 BLASTOFF" coin="BLASTOFFTOTHEMOON" id="tf-long" usd="≈ $1,234,567.89" /><Get amount="987,654,321,098,765.432109" coin="SUPERLONGTICKER" usd="≈ $1,230,101.02" /></Pair>,
    facts: [{ label: "You get at least", value: "977,777,777.78 SUPERLONGTICKER" }, { label: "Blast fee", value: "0.3%" }, { label: "Network fee", value: "Paid from your SUI" }, { label: "Price impact", value: "14.2%", tone: "down" }],
    error: "The swap could not be sent because the pool moved more than your max slippage allows. Nothing was sent. Code: slippage_exceeded. Reference: 7f3a-91c2-44de-a001.",
    action: { verb: "Buy", onPress: act, block: { reason: "Set a market cap below $13.7K, or the order fills right away", tone: "wrong", goTo: act } },
  },
  bridge: {
    "aria-label": "Bridge", action: { verb: "Bridge 100 USDC", onPress: act },
    inputs: <Pair><Pay initialAmount="100" balance="420 USDC" coin="USDC" id="tf-bridge" label="From Base" usd="≈ $100.00" /><Get amount="31.21" coin="SUI" label="To Sui" usd="≈ $99.87" /></Pair>,
    facts: [{ label: "You get at least", value: "31.05 SUI" }, { label: "Fee", value: "$0.13" }, { label: "Arrives", value: "≈ 1 min" }],
    details: [{ label: "Route", value: "Mayan Swift" }, { label: "Max slippage", value: "0.5%" }, { label: "If it fails", value: "USDC comes back" }],
  },
  presale: {
    "aria-label": "Buy allocation", action: { verb: "Buy allocation · 50 SUI", onPress: act },
    inputs: <Pair><Pay initialAmount="50" balance="140.1 SUI" id="tf-presale" usd="≈ $160.00" /><Get amount="≈ 1.2M" coin="STONE" usd="If it closed now" /></Pair>,
    facts: [{ label: "Filled now", value: "80%, rest refunded", tone: "warn" }, { label: "Locked", value: "Until close, 3d 4h" }, { label: "Tokens unlock", value: "At launch" }, { label: "If target missed", value: "Full refund" }, BLAST_PAYS],
    details: [{ label: "Minimum", value: "1 SUI" }, { label: "Wallet limit", value: "500 SUI" }, { label: "Entry MCap", value: "$1.2M" }, { label: "Launch MCap", value: "$1.8M" }],
  },
  boost: {
    "aria-label": "Boost X69", action: { verb: "Pay 25 SUI", onPress: act },
    inputs: <AmountOutput fit={false} label="On Trending, Top 10 and Launches" trailing={<Coin picks={false} symbol="X69" />} value="#2 to #5" />,
    facts: [{ label: "Starts", value: "Now" }, { label: "Lasts", value: "24 hours" }, { label: "Shown with", value: "A gold megaphone" }, BLAST_PAYS],
    details: [{ label: "First place", value: "Earned, never sold" }, { label: "Market cap under $1K", value: "Hidden, still runs" }, { label: "Blast can take it down", value: "Yes" }],
  },
  launch: {
    "aria-label": "Launch JOEY", action: { verb: "Launch $JOEY", onPress: act },
    inputs: <Pay initialAmount="5" balance="140.1 SUI" id="tf-launch" label="Your first buy" usd="≈ $16.00" />,
    facts: [{ label: "Creation fee", value: "Free" }, { label: "Network fee", value: "2 SUI" }, { label: "Unused part", value: "Comes back" }, { label: "You need", value: "7 SUI" }],
  },
} satisfies Record<string, TransactionFormProps>;

export type TransactionFormStory = keyof typeof STORIES;

export function TransactionFormExample({ story }: Readonly<{ story: TransactionFormStory }>) {
  return <div className={styles.card}><TransactionForm {...STORIES[story]} /></div>;
}

export function FormSectionsExample() {
  const [open, setOpen] = useState<string | null>("Fees");
  const section = (label: string) => ({ id: `form-section-${label.split(" ")[0]}`, label, open: open === label, onToggle: () => setOpen(open === label ? null : label) });
  return <div className={styles.card}>
    <FormSection {...section("Description & links")} icon={<PlusIcon strokeWidth={2.2} />} value="Optional"><FactRows rows={[{ label: "Website", value: "None" }]} /></FormSection>
    <FormSection {...section("Fees")} value="You get 50%"><FactRows rows={[{ label: "Curve trades", value: "You get 35%" }, { label: "Pool trades", value: "You get 50%" }]} /></FormSection>
    <FormSection {...section("Supply")} value="105%" warning="Reduce supply by 5%"><FactRows rows={[{ label: "Total supply", value: "105%", tone: "down" }]} /></FormSection>
  </div>;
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
