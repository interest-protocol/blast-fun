"use client";

import { useId, type ComponentProps, type ReactNode } from "react";

import { AmountPresets } from "#web/components/blast-ui/blocks/coin/AmountPresets.tsx";
import { TradeBalance, TradeCoin } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import { AmountField, AmountOutput } from "#web/components/blast-ui/kit/Field.tsx";
import { FormSection, FormSetting, TransactionForm } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";

import { CoinChip } from "../coins/CoinChip.tsx";
import { useSocialViewer } from "../SignInGate.tsx";
import type { WalletCoinView } from "../coins/coin-model.ts";
import { BUY_VERB } from "./commit-button.ts";
import { routedPayment, saleQuoteCoin } from "./commit-payment.ts";
import { commitDock, panelClass, type CommitPlace } from "./commit-place.tsx";
import { CLOSED_NOW, TARGET_MISSED } from "./presale-rows.tsx";
import { SaleRaiseLoading } from "./SaleRaise.tsx";

/*
 * What the presale form (`CommitPanel`) and the wait before it (`CommitFormLoading`) both draw, so the form is as tall
 * while its sale is read as it is once it is ready.
 */

const BlankLine = () => <span aria-hidden="true">{"\u00a0"}</span>;

/** The dollars of an amount, or a blank line as tall. */
export function DollarLine({ usd }: Readonly<{ usd: string | null }>) {
  return usd === null ? <BlankLine /> : <span>{usd}</span>;
}

export type SaleCoinMark = ComponentProps<typeof TradeCoin>["coin"];

/** What the amount buys at the raise as it stands. `met`: whether the raise has its target with the amount in it; unknown until the sale is read. */
export function AllocationOutput({ tokens, met, coin, onChangeCoin }: Readonly<{ tokens: string | null; met?: boolean; coin?: SaleCoinMark; onChangeCoin?: () => void }>) {
  return <AmountOutput fit label="You get" sub={met === undefined ? <BlankLine /> : <span>{met ? CLOSED_NOW : "At most, if the target is met"}</span>} trailing={coin ? <BoughtCoin coin={coin} onChange={onChangeCoin} /> : null} value={tokens === null ? "0" : `≈ ${tokens}`} zero={tokens === null} />;
}

function BoughtCoin({ coin, onChange }: Readonly<{ coin: SaleCoinMark; onChange?: () => void }>) {
  return onChange ? <CoinChip aria-haspopup="dialog" aria-label={`Receive ${coin.symbol}. Change coin`} coin={coin} onClick={onChange} /> : <TradeCoin coin={coin} />;
}

/** The coin button alone, where there is no amount for it to stand beside: another coin can always be picked. */
export function OtherCoin({ coin, onChange }: Readonly<{ coin?: SaleCoinMark; onChange?: () => void }>) {
  return coin && onChange ? <FormSetting label="Coin"><BoughtCoin coin={coin} onChange={onChange} /></FormSetting> : null;
}

/**
 * The rows the form will have, before their figures. `routed`: another coin pays, so a swap goes first and has its own.
 * A commitment already there (`held`) says for itself when its tokens unlock.
 */
function unreadFacts({ held, routed }: Readonly<{ held: boolean; routed: boolean }>) {
  const labels = [
    ...(routed ? ["You commit at least"] : []),
    TARGET_MISSED, "Locked",
    ...(held ? [] : ["Tokens unlock"]),
    ...(routed ? ["Blast fee"] : []),
    "Network fee",
  ];
  return labels.map((label) => ({ label, value: null }));
}

const nothing = () => undefined;

/** The form while the sale is read: the same rows in the same places, off, with its button saying what it waits for. Only the coin can already be changed. */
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
        <AmountField {...decimalFieldProps(nothing, { locked: true })} disabled id={`${id}-amount`} label="You pay" sub={<><DollarLine usd={null} /><AmountPresets disabled /></>}
          top={<TradeBalance pending={signedIn || sessionPending === true} />} trailing={<CoinChip coin={payCoin ?? saleQuoteCoin({ quoteCoin, quoteType })} disabled />} value="" />
        <AllocationOutput coin={coin} onChangeCoin={onChangeCoin} tokens={null} />
        {held}
      </>}
      settings={<FormSection disabled id={`${id}-thesis`} label="Thesis" onToggle={nothing} open={false} value="Optional">{null}</FormSection>}
      waiting
    />
  </div>;
}
