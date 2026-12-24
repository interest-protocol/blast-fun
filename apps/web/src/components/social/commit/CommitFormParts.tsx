"use client";

import clsx from "clsx";
import { useId, type ComponentProps, type ReactNode } from "react";

import { AmountPresets } from "#web/components/blast-ui/blocks/coin/AmountPresets.tsx";
import { TradeBalance, TradeCoin } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import { AmountField, AmountOutput } from "#web/components/blast-ui/kit/Field.tsx";
import { FormSection, TransactionForm } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { SheetDock } from "#web/components/blast-ui/Sheet.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";

import { CoinChip } from "../coins/CoinChip.tsx";
import { useSocialViewer } from "../SignInGate.tsx";
import type { WalletCoinView } from "../coins/coin-model.ts";
import { BUY_VERB } from "./commit-button.ts";
import { routedPayment, saleQuoteCoin } from "./commit-payment.ts";
import { SaleRaiseLoading } from "./SaleRaise.tsx";
import styles from "./commit.module.css";

/*
 * What the presale form (`CommitPanel`) and the wait before it (`CommitFormLoading`) both draw, so the form is as tall
 * while its sale is read as it is once it is ready.
 */

type Dock = NonNullable<ComponentProps<typeof TransactionForm>["dock"]>;

/** Where the form stands: the sheet over a post, the coin window, the presale's own page, or a window that scrolls by itself and brings its own dock. Its rows are the same in all of them. */
export type CommitPlace = "sheet" | "window" | "page" | Readonly<{ dock: Dock }>;

/** Its frame. The window scrolls the form behind its button; a sheet does that itself. */
export const panelClass = (place: CommitPlace) => clsx(styles.panel, place === "window" && styles.window);

const sheetDock: Dock = (end) => <SheetDock>{end}</SheetDock>;
const windowDock: Dock = (end) => <div className={styles.windowDock}>{end}</div>;

/** Where the button stands: in reach on the bottom edge of what scrolls. On a page it ends the form. */
export function commitDock(place: CommitPlace): Dock | undefined {
  if (typeof place === "object") return place.dock;
  if (place === "sheet") return sheetDock;
  if (place === "window") return windowDock;
  return undefined;
}

/** The dollars of an amount, or a blank line as tall. */
export function DollarLine({ usd }: Readonly<{ usd: string | null }>) {
  return usd === null ? <span aria-hidden="true">{"\u00a0"}</span> : <span>{usd}</span>;
}

type SaleCoinMark = ComponentProps<typeof TradeCoin>["coin"];

/** What the amount buys at the raise as it stands. */
export function AllocationOutput({ tokens, coin, onChangeCoin }: Readonly<{ tokens: string | null; coin?: SaleCoinMark; onChangeCoin?: () => void }>) {
  return <AmountOutput fit label="You get" sub={<span>If it closed now</span>} trailing={coin ? <BoughtCoin coin={coin} onChange={onChangeCoin} /> : null} value={tokens === null ? "0" : `≈ ${tokens}`} zero={tokens === null} />;
}

function BoughtCoin({ coin, onChange }: Readonly<{ coin: SaleCoinMark; onChange?: () => void }>) {
  return onChange ? <CoinChip aria-haspopup="dialog" aria-label={`Receive ${coin.symbol}. Change coin`} coin={coin} onClick={onChange} /> : <TradeCoin coin={coin} />;
}

/**
 * The rows the form will have, before their figures. `routed`: another coin pays, so a swap goes first and has its own.
 * A commitment already there (`held`) says for itself when its tokens unlock and how it comes back.
 */
function unreadFacts({ held, routed }: Readonly<{ held: boolean; routed: boolean }>) {
  const labels = [
    ...(routed ? ["You commit at least"] : []),
    "Filled now", "Locked",
    ...(held ? [] : ["Tokens unlock", "If target missed"]),
    ...(routed ? ["Blast fee"] : []),
    "Network fee",
  ];
  return labels.map((label) => ({ label, value: null }));
}

const nothing = () => undefined;

/** The form while the sale is read: the same rows in the same places, off, with its button saying what it waits for. */
export function CommitFormLoading({ coin, quoteCoin = "COIN", quoteType, payCoin, place = "page", onChangeCoin, held }: Readonly<{
  /** The sale's own coin, where it is known before the sale is read. */
  coin?: SaleCoinMark;
  quoteCoin?: string;
  quoteType?: string;
  /** The coin the form will open on; by default the sale's own. */
  payCoin?: WalletCoinView;
  place?: CommitPlace;
  onChangeCoin?: () => void;
  /** What the trader already has in the sale, where that is known first. */
  held?: ReactNode;
}>): ReactNode {
  const { signedIn, sessionPending } = useSocialViewer();
  const id = useId();
  const routed = payCoin !== undefined && routedPayment({ quoteCoin, quoteType }, payCoin);
  return <div className={panelClass(place)}>
    {place === "page" ? null : <SaleRaiseLoading />}
    <TransactionForm
      action={{ verb: BUY_VERB, onPress: nothing, waiting: "Loading presale terms" }}
      aria-label={BUY_VERB}
      details={[]}
      dock={commitDock(place)}
      facts={unreadFacts({ held: Boolean(held), routed })}
      inputs={<>
        <AmountField {...decimalFieldProps(nothing, { locked: true })} id={`${id}-amount`} label="You pay" readOnly sub={<><DollarLine usd={null} /><AmountPresets disabled /></>}
          top={<TradeBalance pending={signedIn || sessionPending === true} />} trailing={<CoinChip coin={payCoin ?? saleQuoteCoin({ quoteCoin, quoteType })} disabled />} value="" />
        <AllocationOutput coin={coin} onChangeCoin={onChangeCoin} tokens={null} />
        {held}
      </>}
      locked
      settings={<FormSection id={`${id}-thesis`} label="Thesis" onToggle={nothing} open={false} value="Optional">{null}</FormSection>}
      waiting
    />
  </div>;
}
