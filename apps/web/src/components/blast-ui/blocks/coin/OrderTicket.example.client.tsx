"use client";

import { useState, type ReactNode } from "react";

import { Presets } from "#web/components/blast-ui/kit/Field.tsx";
import { FieldGroup, TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";

import styles from "./order-ticket.module.css";
import { OrderTicket, type DcaTicket, type LimitTicket } from "./OrderTicket.tsx";

type Story = "limit-buy" | "limit-sell" | "dca" | "signed-out" | "problem" | "signing" | "failure" | "docked";

const HOUR = String(3_600_000);
const WEEK = String(7 * 24 * 3_600_000);

/** The pay panel the trade rail passes in, cut down to the kit's own field. */
function Amount({ label }: Readonly<{ label: string }>) {
  const [amount, setAmount] = useState("10");
  return <FieldGroup variant="amount">
    <label htmlFor="story-order-amount">{label}</label>
    <TextField id="story-order-amount" value={amount} inputMode="decimal" autoComplete="off" {...decimalFieldProps(setAmount)} />
    <Presets surface="toolbar" aria-label="Amount presets" options={[{ value: "25", label: "25%" }, { value: "50", label: "50%" }, { value: "100", label: "Max" }]} onPick={() => setAmount("10")} />
  </FieldGroup>;
}

function useLimit(sell: boolean): LimitTicket {
  const [target, setTarget] = useState(sell ? "27400" : "10300");
  const [stopOn, setStopOn] = useState(sell);
  const [stop, setStop] = useState("9600");
  const [expiry, setExpiry] = useState(WEEK);
  return {
    label: sell ? "Sell when MC rises to" : "Buy when MC falls to",
    now: "$13.7K",
    target: { value: target, onChange: setTarget, move: sell ? { text: "+100%", direction: "up" } : { text: "−25%", direction: "down" } },
    presets: sell ? [{ value: "1.5", label: "+50%" }, { value: "2", label: "2x" }, { value: "5", label: "5x" }] : [{ value: "0.9", label: "−10%" }, { value: "0.75", label: "−25%" }, { value: "0.5", label: "−50%" }],
    preset: sell ? "2" : "0.75",
    onPreset: () => undefined,
    stop: sell ? { on: stopOn, onToggle: setStopOn, value: stop, onChange: setStop, move: { text: "−30%", direction: "down" } } : null,
    expiries: [{ value: String(24 * 3_600_000), label: "1 day" }, { value: WEEK, label: "7 days" }, { value: String(30 * 24 * 3_600_000), label: "30 days" }],
    expiry,
    onExpiry: setExpiry,
  };
}

function useDca(): DcaTicket {
  const [count, setCount] = useState("5");
  const [interval, setInterval] = useState(HOUR);
  const [on, setOn] = useState(false);
  const [cap, setCap] = useState("27400");
  return {
    countLabel: "Buys",
    counts: ["3", "5", "10", "24"].map((value) => ({ value, label: value })),
    count,
    onCount: setCount,
    intervals: [[HOUR, "1h", "1 hour"], [String(4 * 3_600_000), "4h", "4 hours"], [String(24 * 3_600_000), "1d", "1 day"], [WEEK, "1w", "1 week"]].map(([value, label, name]) => ({ value: value!, label: label!, "aria-label": name })),
    interval,
    onInterval: setInterval,
    limitLabel: "Skip buys above an MC",
    limit: { on, onToggle: setOn, value: cap, onChange: setCap, move: { text: "+100%", direction: "up" } },
  };
}

const SENTENCES = {
  limit: "Spends 10 SUI if MC falls to $10.3K, within 7 days. Holds 0.05 SUI for the fill’s gas.",
  sell: "Sells 1.2M JOEY for SUI if MC rises to $27.4K, or at $9.6K if it falls, within 7 days.",
  dca: "2 SUI every 1 hour, 5 times. First buy now, last in about 4 hours. Plus 0.25 SUI for the keeper’s gas.",
};

const VERBS = { limit: "Place limit buy", sell: "Place limit sell", dca: "Start DCA" };
const LABELS = { limit: "You pay", sell: "You sell", dca: "Total to spend" };
const GETS = { limit: "≈ 970K JOEY at your target", sell: "≈ 19.6 SUI at your target", dca: null };

function action(story: Story, kind: keyof typeof VERBS) {
  return {
    verb: VERBS[kind],
    signIn: story === "signed-out" ? { href: "/sign-in", onClick: (event: { preventDefault: () => void }) => event.preventDefault() } : null,
    pending: false,
    signing: story === "signing",
    problem: story === "problem" ? "Limit orders start at $5. Add about 1.2 SUI." : null,
    ready: story !== "problem",
    onPress: () => undefined,
  };
}

const dockAction = (button: ReactNode) => <div className={styles.dock}>{button}</div>;

export function OrderTicketExample({ story }: Readonly<{ story: Story }>) {
  const kind = story === "dca" || story === "docked" ? "dca" : story === "limit-sell" ? "sell" : "limit";
  const limit = useLimit(kind === "sell");
  const dca = useDca();
  const gets = GETS[kind];
  return <OrderTicket
    id="story"
    amount={<Amount label={LABELS[kind]} />}
    receive={gets && <p className="num">{gets}</p>}
    limit={kind === "dca" ? null : limit}
    dca={kind === "dca" ? dca : null}
    sentence={SENTENCES[kind]}
    failure={story === "failure" ? "You declined in your wallet. Nothing was sent." : null}
    action={action(story, kind)}
    note="Fills on its own, even with Blast closed. Blast’s 0.3% fee applies to each fill."
    dock={story === "docked" ? dockAction : undefined}
  />;
}
