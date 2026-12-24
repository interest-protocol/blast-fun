"use client";

import { useId, type ReactNode } from "react";
import { FieldGroup } from "../../kit/FormFields.tsx";
import type { ActionBlock } from "../../kit/MainAction.tsx";
import { CoinMark } from "../../CoinMark.tsx";
import { TransactionButton } from "../../TransactionLink.tsx";
import { Disclosure } from "../../Disclosure.tsx";
import { CoinPrice, type CoinPriceValue } from "./CoinPrice.tsx";
import { PurchaseAction, type PurchasePress } from "./PurchaseAction.tsx";
import { PurchaseStatus, type PurchaseStatusLine } from "./PurchaseStatus.tsx";
import styles from "./purchase-form.module.css";

/**
 * Paying for a coin's boost on Home (`contracts/promotions.ts`). First what
 * the buyer gets, large, beside the coin's logo: the places it holds, or, for
 * a coin already boosted, the new end. Then one line on how it shows, the
 * terms, and one full-width action that carries the price, says what is
 * happening, and says why while nothing can be bought. The host owns the reads
 * and the payment; this block only shows them.
 */
export function BoostForm({ coin, price, hours, places, until, bought, digest, signedIn, step, press, block, note, error, onPay, onDone }: Readonly<{
  coin: Readonly<{ key: string; symbol: string; iconUrl: string | null; coinType?: string }>;
  price: CoinPriceValue;
  hours: number;
  /** Where Home's lists show a boosted coin: "#2 to #5". */
  places: string;
  /** For a coin already boosted: when its paid time ends once this is paid, or now while nothing can be bought. Null for a new boost. */
  until: string | null;
  /** Set once the chain confirms: when the paid time ends. */
  bought: string | null;
  /** The payment's transaction, once it is paid. */
  digest: string | null;
  signedIn: boolean;
  /** What the payment is waiting for: "Approve in your wallet", "Confirming". Empty while nothing runs. */
  step: string;
  /** `check`: a payment was sent and its result is not known yet, so nothing more can be paid. */
  press: PurchasePress;
  /** Why nothing can be bought right now, in the button's words. */
  block: ActionBlock | null;
  /** What the button leaves out while nothing can be bought: when the next spot opens. */
  note: string;
  /** Why the last press failed, ending in its code. */
  error: string;
  onPay: () => void;
  onDone: () => void;
}>) {
  const status = useId();
  const end = bought ?? until;
  return <section className={styles.form} aria-label={`Boost $${coin.symbol}`}>
    <FieldGroup variant="amount" className={styles.name}>
      <span className={styles.prefix}>{end ? "Boosted until" : "On Trending, Top 10 and Launches"}</span>
      <span className={styles.line}>
        <CoinMark coin={{ ...coin, round: false }} size={32} showInitial />
        <b className={styles.value}>{end ?? places}</b>
      </span>
    </FieldGroup>
    <PurchaseStatus id={status} status={statusOf({ bought, note, error })} />
    <p className={styles.money}>{moneyLine({ price, hours, renewing: until !== null, bought: bought !== null })}</p>
    <div className={styles.actions}>
      <TransactionButton digest={bought ? digest : null} />
      <PurchaseAction price={price} signedIn={signedIn} press={press} step={step} after={bought ? "Done" : null} block={block}
        onPress={bought ? onDone : onPay} aria-describedby={status} />
    </div>
    <div className={styles.rules}>
      <Disclosure title="Rules" size="md">
        <p>One boost holds a place on Trending, in the Top 10 and in the coin’s own column in Launches. First place is always earned, never sold. Home hides any coin under a $1,000 market cap, boosted or not, and the time keeps running. Blast can take down any boost.</p>
      </Disclosure>
    </div>
  </section>;
}

function statusOf({ bought, note, error }: Readonly<{ bought: string | null; note: string; error: string }>): PurchaseStatusLine {
  if (bought) return { tone: "up", text: "Paid. Home shows it within a minute." };
  if (note) return { tone: "warn", text: note };
  if (error) return { tone: "down", text: error };
  return { tone: "ink", text: "Traders see a gold megaphone on the coin." };
}

function moneyLine({ price, hours, renewing, bought }: Readonly<{ price: CoinPriceValue; hours: number; renewing: boolean; bought: boolean }>): ReactNode {
  if (bought) return "Anyone can add more time from the coin page.";
  return <><CoinPrice price={price} /> {renewing ? `adds ${hours} hours when this boost ends.` : `for ${hours} hours, starting now.`} Blast pays the network fee.</>;
}
