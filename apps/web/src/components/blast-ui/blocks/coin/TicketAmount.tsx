import { NO_VALUE } from "@blast/core/web/format.ts";
import clsx from "clsx";
import type { ComponentProps, ReactNode } from "react";

import { AmountFit } from "#web/components/blast-ui/AmountFit.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";

import type { TradePanel } from "./CoinTradeCard.tsx";
import styles from "./ticket-form.module.css";

/** What a trade brings, and the ticker its figure is in. */
export type TicketGet = Omit<ComponentProps<typeof TradePanel>, "kind" | "className"> & Readonly<{ symbol: string | null }>;
/** What you pay. `coinType`: which coin the amount is of, null until it is known. `dollar`: it is a dollar, so the amount reads as one ("$50"). */
export type TicketPay = TicketGet & Readonly<{ coinType: string | null; dollar?: boolean }>;

/** About what two lines hold on the narrowest phone. */
const TWO_LINES = 84;

/** How much room the amount gives up for what stands under it: some for a long message, more for one with a warning beside it. */
function roomFor(message: ReactNode, alerts: readonly FormFact[]): "some" | "more" | undefined {
  if (message && alerts.length > 0) return "more";
  return typeof message === "string" && message.length > TWO_LINES ? "some" : undefined;
}

/** The one large amount, what it brings, and one line of what to know before the press. */
export function TicketAmount({ id, pay, get, waiting, alerts, error, notice }: Readonly<{ id: string; pay: TicketPay; get?: TicketGet; waiting: boolean; alerts: readonly FormFact[]; error: string | null; notice: ReactNode }>) {
  const { value, dollar = false, symbol } = pay;
  const unit = dollar || !symbol ? "" : ` ${symbol}`;
  return <div className={styles.hero} data-room={roomFor(error ?? notice, alerts)} data-trade-panel="pay">
    <label className="vh" htmlFor={pay.labelFor}>{pay.label}{symbol ? `, in ${symbol}` : null}</label>
    <AmountFit value={`${dollar ? "$" : ""}${value || "0"}${unit}`}>
      <div className={styles.amount} data-empty={value === "" || undefined}>
        {dollar ? <span aria-hidden="true">$</span> : null}
        <span className={styles.digits} data-value={value || "0"}>{pay.amount}</span>
        {unit ? <span aria-hidden="true" className={clsx(styles.unit, "ticker")}>{symbol}</span> : null}
      </div>
    </AmountFit>
    {get ? <GetLine {...get} typed={value !== ""} waiting={waiting} /> : <p className={styles.brings}>{pay.label}</p>}
    <div className={styles.status} id={id}><Status alerts={alerts} error={error} notice={notice} pay={pay} /></div>
    <Unseen alerts={alerts} error={error} notice={notice} pay={pay} />
  </div>;
}

/** Before there is an amount it says what a trade brings with a quiet 0; an amount without an answer has a dash or, while it is asked, a placeholder. */
function GetLine({ value, symbol, muted = false, pending, usd, typed, waiting }: TicketGet & Readonly<{ typed: boolean; waiting: boolean }>) {
  const figure = !muted ? value : !typed ? "0" : waiting ? <SkeletonText>000,000</SkeletonText> : NO_VALUE;
  return <p aria-live="polite" className={styles.brings} data-empty={muted || undefined} data-pending={pending || undefined} data-trade-panel="receive">
    <span>You get about <b className="num" data-out="">{figure}</b> <span className="ticker">{symbol}</span></span>
    {!muted && usd ? <span className={styles.worth}>{usd}</span> : null}
  </p>;
}

/** What the line has no room for: the amount's field names both as its description, which reads them where nobody sees them too. */
function Unseen({ pay, alerts, error, notice }: Parameters<typeof Status>[0]) {
  if (error !== null || notice || alerts.length > 0) return <div hidden>{pay.usd}{pay.balance}</div>;
  return pay.dollar && pay.usd ? <div hidden>{pay.usd}</div> : null;
}

/** The last press's failure or notice, and always the terms that turned against the trader: neither may hide the other. Without them, what is held. */
function Status({ pay, alerts, error, notice }: Readonly<{ pay: TicketPay; alerts: readonly FormFact[]; error: string | null; notice: ReactNode }>) {
  const terms = alerts.length > 0 ? <p className={styles.alerts}>{alerts.map(({ label, value, tone }) => <span data-tone={tone} key={label}>{label} <b>{value}</b></span>)}</p> : null;
  if (error !== null) return <><p data-tone="down" role="alert"><DiagnosticText message={error} /></p>{terms}</>;
  if (notice) return <><p role="status">{typeof notice === "string" ? <DiagnosticText message={notice} /> : notice}</p>{terms}</>;
  return terms ?? <p className={styles.held}>{!pay.dollar && pay.usd ? <span>{pay.usd}</span> : null}{pay.balance}</p>;
}
