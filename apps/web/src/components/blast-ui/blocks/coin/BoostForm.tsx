"use client";

import { KitButton } from "../../kit/KitButton.tsx";
import { FieldGroup } from "../../kit/FormFields.tsx";
import { CoinMark } from "../../CoinMark.tsx";
import { TransactionButton } from "../../TransactionLink.tsx";
import { Disclosure } from "../../Disclosure.tsx";
import { PurchaseStatus } from "./PurchaseStatus.tsx";
import styles from "./purchase-form.module.css";

/**
 * Paying for a coin's boost on Trending (`contracts/promotions.ts`). First what
 * the buyer gets, large, beside the coin's logo: the places it holds, or, for
 * a coin already boosted, the new end. Then one line on how it shows, the
 * terms, and one full-width action that carries the price and says what is
 * happening. The host owns the reads and the payment; this block only shows them.
 */
export function BoostForm({ coin, price, hours, places, until, bought, digest, signedIn, step, unconfirmed, closed, error, onPay, onDone }: Readonly<{
  coin: Readonly<{ key: string; symbol: string; iconUrl: string | null; coinType?: string }>;
  /** "25 SUI". */
  price: string;
  hours: number;
  /** Where Trending shows a boosted coin: "#2 to #5". */
  places: string;
  /** For a coin already boosted: when its paid time ends once this is paid, or now while `closed`. Null for a new boost. */
  until: string | null;
  /** Set once the chain confirms: when the paid time ends. */
  bought: string | null;
  /** The payment's transaction, once it is paid. */
  digest: string | null;
  signedIn: boolean;
  /** What the payment is waiting for: "Approve in your wallet", "Confirming". Empty while nothing runs. */
  step: string;
  /** A payment was sent and its result is not known yet: the action checks it, and nothing more can be paid. */
  unconfirmed: boolean;
  /** Why nothing can be bought right now, and when it can be again; empty while it can. */
  closed: string;
  error: string;
  onPay: () => void;
  onDone: () => void;
}>) {
  const busy = step !== "";
  const ready = bought !== null || (!busy && !closed);
  const end = bought ?? until;
  return <section className={styles.form} aria-label={`Boost $${coin.symbol}`}>
    <FieldGroup variant="amount" className={styles.name}>
      <span className={styles.prefix}>{end ? "Boosted until" : "On Trending at"}</span>
      <span className={styles.line}>
        <CoinMark coin={{ ...coin, round: false }} size={32} showInitial />
        <b className={styles.value}>{end ?? places}</b>
      </span>
    </FieldGroup>
    <PurchaseStatus status={statusOf({ bought, closed, error })} />
    <p className={styles.money}>{moneyLine({ price, hours, renewing: until !== null, bought: bought !== null })}</p>
    <div className={styles.actions}>
      <TransactionButton digest={bought ? digest : null} />
      <KitButton variant="primary" size="xl" block onClick={bought ? onDone : onPay} disabled={!ready && !busy} aria-disabled={busy || undefined} aria-busy={busy || undefined}>
        {actionLabel({ bought: bought !== null, step, unconfirmed, signedIn, price })}
      </KitButton>
    </div>
    <div className={styles.rules}>
      <Disclosure title="Rules" size="md">
        <p>First place is always earned, never sold. Trending hides any coin under a $1,000 market cap, boosted or not, and the time keeps running. Blast can take down any boost.</p>
      </Disclosure>
    </div>
  </section>;
}

function statusOf({ bought, closed, error }: Readonly<{ bought: string | null; closed: string; error: string }>) {
  if (bought) return { tone: "up", text: "Paid. Trending shows it within a minute." } as const;
  if (closed) return { tone: "warn", text: closed } as const;
  if (error) return { tone: "down", text: error } as const;
  return { tone: "ink", text: "Traders see a Boosted tag on the coin." } as const;
}

function moneyLine({ price, hours, renewing, bought }: Readonly<{ price: string; hours: number; renewing: boolean; bought: boolean }>): string {
  if (bought) return "Anyone can add more time from the coin page.";
  return renewing
    ? `${price} adds ${hours} hours when this boost ends. Blast pays the network fee.`
    : `${price} for ${hours} hours, starting now. Blast pays the network fee.`;
}

function actionLabel({ bought, step, unconfirmed, signedIn, price }: Readonly<{ bought: boolean; step: string; unconfirmed: boolean; signedIn: boolean; price: string }>): string {
  if (step) return `${step}…`;
  if (bought) return "Done";
  if (!signedIn) return "Sign in";
  return unconfirmed ? "Check payment" : `Pay ${price}`;
}
