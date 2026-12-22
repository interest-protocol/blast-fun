"use client";

import { KitButton } from "../../kit/KitButton.tsx";
import { FieldGroup } from "../../kit/FormFields.tsx";
import { CoinMark } from "../../CoinMark.tsx";
import { Disclosure } from "../../Disclosure.tsx";
import { PurchaseStatus } from "./PurchaseStatus.tsx";
import styles from "./purchase-form.module.css";

/**
 * Paying for a coin's boost on Trending (`contracts/promotions.ts`). First what
 * the buyer gets, large, beside the coin's logo: the spot it starts at, or, for
 * a coin already boosted, the new end. Then one line on how it shows, the
 * terms, and one full-width action that carries the price and says what is
 * happening. The host owns the reads and the payment; this block only shows them.
 */
export function BoostForm({ coin, price, hours, place, until, bought, signedIn, step, error, onPay, onDone }: Readonly<{
  coin: Readonly<{ key: string; symbol: string; iconUrl: string | null; coinType?: string }>;
  /** "25 SUI". */
  price: string;
  hours: number;
  /** The spot a new boost starts at: 2 to 5. */
  place: number;
  /** When the coin's paid time ends once this is paid, for a coin already boosted; null for a new boost. */
  until: string | null;
  /** Set once the chain confirms: when the paid time ends. */
  bought: string | null;
  signedIn: boolean;
  /** What the payment is waiting for: "Approve in your wallet", "Confirming". Empty while nothing runs. */
  step: string;
  error: string;
  onPay: () => void;
  onDone: () => void;
}>) {
  const busy = step !== "";
  const end = bought ?? until;
  return <form className={styles.form} aria-label={`Boost $${coin.symbol}`} onSubmit={(event) => {
    event.preventDefault();
    if (busy) return;
    if (bought) onDone();
    else onPay();
  }}>
    <FieldGroup variant="amount" className={styles.name}>
      <span className={styles.prefix}>{end ? "Boosted until" : "Starts on Trending at"}</span>
      <span className={styles.line}>
        <CoinMark coin={{ ...coin, round: false }} size={32} showInitial />
        <b className={styles.value}>{end ?? `#${place}`}</b>
      </span>
    </FieldGroup>
    <PurchaseStatus status={statusOf({ bought, error })} />
    <p className={styles.money}>{moneyLine({ price, hours, renewing: until !== null, bought: bought !== null })}</p>
    <KitButton type="submit" variant="primary" size="xl" block disabled={busy} aria-busy={busy || undefined}>
      {actionLabel({ bought: bought !== null, step, signedIn, price })}
    </KitButton>
    <div className={styles.rules}>
      <Disclosure title="Rules" size="md">
        <p>First place is always earned, never sold. Trending hides any coin under a $1,000 market cap, boosted or not, and the time keeps running. Blast can take down any boost.</p>
      </Disclosure>
    </div>
  </form>;
}

function statusOf({ bought, error }: Readonly<{ bought: string | null; error: string }>) {
  if (bought) return { tone: "up", text: "Paid. Trending shows it within a minute." } as const;
  if (error) return { tone: "down", text: error } as const;
  return { tone: "ink", text: "Traders see a Boosted tag on the coin." } as const;
}

function moneyLine({ price, hours, renewing, bought }: Readonly<{ price: string; hours: number; renewing: boolean; bought: boolean }>): string {
  if (bought) return "Anyone can add more time from the coin page.";
  return renewing
    ? `${price} adds ${hours} hours when this boost ends. Blast pays the network fee.`
    : `${price} for ${hours} hours, starting now. Blast pays the network fee.`;
}

function actionLabel({ bought, step, signedIn, price }: Readonly<{ bought: boolean; step: string; signedIn: boolean; price: string }>): string {
  if (step) return `${step}…`;
  if (bought) return "Done";
  return signedIn ? `Pay ${price}` : "Sign in";
}
