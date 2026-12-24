"use client";

import { useId, useRef } from "react";
import { COIN_ADDRESS } from "#web/lib/coin-link.ts";
import { FieldGroup, TextField } from "../../kit/FormFields.tsx";
import type { ActionBlock } from "../../kit/MainAction.tsx";
import { CoinMark } from "../../CoinMark.tsx";
import { TransactionButton } from "../../TransactionLink.tsx";
import { Disclosure } from "../../Disclosure.tsx";
import { CoinPrice, type CoinPriceValue } from "./CoinPrice.tsx";
import { PurchaseAction, type PurchasePress } from "./PurchaseAction.tsx";
import { PurchaseStatus, type PurchaseStatusLine } from "./PurchaseStatus.tsx";
import styles from "./purchase-form.module.css";
import { COIN_NAME_RULES_URL, NAME_TAKEN, type CoinNameProblem } from "./coin-name-text.ts";

/** `unchecked`: the check failed, so Pay stays on and the server checks the name when paying. */
export type CoinNameAvailability = "checking" | "available" | "taken" | "unchecked" | null;

/**
 * Buying a coin's name (`contracts/coin-names.ts`). First the name itself, large,
 * beside the coin's logo; then whether it can be had; then the price and one
 * full-width pink action that carries the price, says what is happening (the
 * wallet step), and says why while this name can't be bought, where a press goes
 * back to the field; the rules fold under it. Paying and the bought state keep the same layout: the field
 * turns read-only (still selectable) and the action becomes Copy link. The
 * host owns the reads and the payment; this block only shows them. A name to
 * fix is amber (it needs the buyer), so the field carries no red invalid edge.
 */
export function CoinNameForm({ coin, name, onName, problem, availability, price, days, signedIn, step, press, block, error, onPay, bought = null }: Readonly<{
  coin: Readonly<{ key: string; symbol: string; iconUrl: string | null; coinType?: string }>;
  name: string;
  onName: (name: string) => void;
  /** Why this name cannot be bought, from `coinNameIssue`; null when it can. */
  problem: CoinNameProblem | null;
  availability: CoinNameAvailability;
  price: CoinPriceValue;
  days: number;
  signedIn: boolean;
  /** What the payment is waiting for: "Approve in your wallet", "Confirming". Empty while nothing runs. */
  step: string;
  /** `check`: a payment was sent and its result is not known yet, so the name stays as it is and nothing more can be paid. */
  press: PurchasePress;
  /** Why the server refused, in the button's words. Without a `goTo` a press goes back to the name. */
  block: ActionBlock | null;
  /** Why the last press failed, ending in its code. */
  error: string;
  onPay: () => void;
  /** Set once the chain confirms: until when the name is the buyer's, the payment's transaction, and the copy action. */
  bought?: Readonly<{ until: string; digest: string | null; onCopy: () => void }> | null;
}>) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const input = `${id}-name`;
  const checking = press === "check";
  // What the server said about this purchase comes before what the field says about the name.
  const toFix = checking || block ? null : nameToFix(problem, availability);
  const status = statusOf({ name, toFix, availability, error, bought });
  const editName = () => field.current?.focus();
  return <form className={styles.form} aria-label={`Name for $${coin.symbol}`} onSubmit={(event) => event.preventDefault()}>
    <FieldGroup variant="amount" className={styles.name}>
      <label htmlFor={input} className={styles.prefix}>{COIN_ADDRESS}</label>
      <span className={styles.line}>
        <CoinMark coin={{ ...coin, round: false }} size={32} showInitial />
        <TextField ref={field} id={input} variant="display" value={name} maxLength={20} readOnly={step !== "" || checking || bought !== null} autoCapitalize="none" autoComplete="off" spellCheck={false}
          aria-describedby={`${id}-status`}
          onChange={(event) => onName(event.currentTarget.value.toLowerCase().replace(/[^a-z0-9]/g, ""))} />
      </span>
    </FieldGroup>
    <PurchaseStatus id={`${id}-status`} input={input} status={status} />
    <p className={styles.money}>{bought ? "Free for anyone to buy after it ends." : <Terms price={price} days={days} />}</p>
    <div className={styles.actions}>
      <TransactionButton digest={bought?.digest ?? null} />
      <PurchaseAction price={price} signedIn={signedIn} press={press} step={step} after={bought ? "Copy link" : null}
        block={toFix ? { reason: toFix.reason, tone: name === "" ? "fill" : "wrong", goTo: editName } : block && { goTo: editName, ...block }}
        waiting={!checking && (availability === "checking" || availability === null)}
        onPress={bought ? bought.onCopy : onPay} aria-describedby={`${id}-status`} />
    </div>
    <div className={styles.rules}>
      <Disclosure title="Rules" size="md">
        <p>Blast can remove any name at any time, for any reason, with no refund. No slurs, profanity or other projects’ names. <a href={COIN_NAME_RULES_URL} target="_blank" rel="noreferrer">Full rules</a>.</p>
      </Disclosure>
    </div>
  </form>;
}

function nameToFix(problem: CoinNameProblem | null, availability: CoinNameAvailability): CoinNameProblem | null {
  return problem ?? (availability === "taken" ? NAME_TAKEN : null);
}

function Terms({ price, days }: Readonly<{ price: CoinPriceValue; days: number }>) {
  return <><CoinPrice price={price} /> for {days === 365 ? "one year" : `${days} days`}. Blast pays the network fee.</>;
}

function statusOf({ name, toFix, availability, error, bought }: Readonly<{
  name: string; toFix: CoinNameProblem | null; availability: CoinNameAvailability; error: string; bought: Readonly<{ until: string }> | null;
}>): PurchaseStatusLine | null {
  if (bought) return { tone: "up", text: `Yours until ${bought.until}.` };
  if (toFix) return { tone: "warn", text: toFix.todo };
  if (error) return { tone: "down", text: error };
  switch (availability) {
    case "available": return { tone: "up", text: `${name} is available.` };
    case "checking": return { tone: "ink", text: `Checking ${name}`, pending: true };
    case "unchecked": return { tone: "ink", text: "Couldn’t check this name. Paying checks it first." };
    default: return null;
  }
}
