"use client";

import { useId } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import { FieldGroup, TextField } from "../../kit/FormFields.tsx";
import { CoinMark } from "../../CoinMark.tsx";
import { TransactionButton } from "../../TransactionLink.tsx";
import { Disclosure } from "../../Disclosure.tsx";
import { PurchaseStatus, type PurchaseStatusLine } from "./PurchaseStatus.tsx";
import styles from "./purchase-form.module.css";
import { COIN_NAME_RULES_URL } from "./coin-name-text.ts";

/** `unchecked`: the check failed, so Pay stays on and the server checks the name when paying. */
export type CoinNameAvailability = "checking" | "available" | "taken" | "unchecked" | null;

/**
 * Buying a coin's name (`contracts/coin-names.ts`). First the name itself, large,
 * beside the coin's logo; then whether it can be had; then the price and one
 * full-width pink action that carries the price and says what is happening
 * (Checking…, the wallet step); the rules fold under it. Paying and the bought state keep the same layout: the field
 * turns read-only (still selectable) and the action becomes Copy link. The
 * host owns the reads and the payment; this block only shows them. A name to
 * fix is amber (it needs the buyer), so the field carries no red invalid edge.
 */
export function CoinNameForm({ coin, name, onName, problem, availability, price, days, signedIn, busy, step, error, onPay, bought = null }: Readonly<{
  coin: Readonly<{ key: string; symbol: string; iconUrl: string | null; coinType?: string }>;
  name: string;
  onName: (name: string) => void;
  /** Why this name cannot be bought, from `coinNameIssue`; empty when it can. */
  problem: string;
  availability: CoinNameAvailability;
  /** "50 USDC". */
  price: string;
  days: number;
  signedIn: boolean;
  busy: boolean;
  /** What the payment is waiting for while busy: "Approve in your wallet", "Confirming". */
  step: string;
  error: string;
  onPay: () => void;
  /** Set once the chain confirms: until when the name is the buyer's, the payment's transaction, and the copy action. */
  bought?: Readonly<{ until: string; digest: string | null; onCopy: () => void }> | null;
}>) {
  const id = useId();
  const input = `${id}-name`;
  const length = days === 365 ? "one year" : `${days} days`;
  const status = statusOf({ problem, availability, error, bought });
  const ready = bought !== null || (!busy && (!signedIn || (!problem && isBuyable(availability))));
  const locked = busy || bought !== null;
  return <form className={styles.form} aria-label={`Name for $${coin.symbol}`} onSubmit={(event) => {
    event.preventDefault();
    if (!ready) return;
    if (bought) bought.onCopy();
    else onPay();
  }}>
    <FieldGroup variant="amount" className={styles.name}>
      <label htmlFor={input} className={styles.prefix}>blast.fun/coin/</label>
      <span className={styles.line}>
        <CoinMark coin={{ ...coin, round: false }} size={32} showInitial />
        <TextField id={input} variant="display" value={name} maxLength={20} readOnly={locked} autoCapitalize="none" autoComplete="off" spellCheck={false}
          aria-describedby={`${id}-status`}
          onChange={(event) => onName(event.currentTarget.value.toLowerCase().replace(/[^a-z0-9]/g, ""))} />
      </span>
    </FieldGroup>
    <PurchaseStatus id={`${id}-status`} input={input} status={status} />
    <p className={styles.money}>{bought
      ? "Free for anyone to buy after it ends."
      : `For ${length}. Blast pays the network fee.`}</p>
    <div className={styles.actions}>
      <TransactionButton digest={bought?.digest ?? null} />
      <KitButton type="submit" variant="primary" size="xl" block disabled={!ready && !busy} aria-disabled={busy || undefined} aria-busy={busy || undefined} aria-describedby={ready ? undefined : `${id}-status`}>
        {actionLabel({ bought, busy, step, checking: signedIn && !problem && availability === "checking", signedIn, price })}
      </KitButton>
    </div>
    <div className={styles.rules}>
      <Disclosure title="Rules" size="md">
        <p>Blast can remove any name at any time, for any reason, with no refund. No slurs, profanity or other projects’ names. <a href={COIN_NAME_RULES_URL} target="_blank" rel="noreferrer">Full rules</a>.</p>
      </Disclosure>
    </div>
  </form>;
}

/** Free, or not checked: paying checks the name again on the server. */
function isBuyable(availability: CoinNameAvailability): boolean {
  return availability === "available" || availability === "unchecked";
}

/** The button says what is happening now; failures and fixes stay on the line above, with their code. */
function actionLabel({ bought, busy, step, checking, signedIn, price }: Readonly<{
  bought: unknown; busy: boolean; step: string; checking: boolean; signedIn: boolean; price: string;
}>): string {
  if (bought) return "Copy link";
  if (busy) return step ? `${step}…` : "Buying…";
  if (checking) return "Checking…";
  return signedIn ? `Pay ${price}` : "Sign in";
}

function statusOf({ problem, availability, error, bought }: Readonly<{
  problem: string; availability: CoinNameAvailability; error: string; bought: Readonly<{ until: string }> | null;
}>): PurchaseStatusLine | null {
  if (bought) return { tone: "up", text: `Yours until ${bought.until}.` };
  if (error) return { tone: "down", text: error };
  if (problem) return { tone: "warn", text: problem };
  if (availability === "taken") return { tone: "warn", text: "This name is taken. Try another ending." };
  if (availability === "available") return { tone: "ink", text: "Available." };
  if (availability === "unchecked") return { tone: "ink", text: "Couldn’t check this name. Paying checks it first." };
  return null;
}
