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
import type { ActionBlock } from "#web/components/blast-ui/kit/MainAction.tsx";
import { buyVerb } from "./commit-button.ts";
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

/**
 * What the amount buys at the raise as it stands. `met`: whether the raise has its target with the amount in it; unknown
 * until the sale is read. The presale's own page (`onPage`) says that beside the form.
 */
export function AllocationOutput({ tokens, met, coin, onPage, onChangeCoin }: Readonly<{ tokens: string | null; met?: boolean; coin?: SaleCoinMark; onPage: boolean; onChangeCoin?: () => void }>) {
  const known = met === undefined ? <BlankLine /> : <span>{met ? CLOSED_NOW : "At most, if the target is met"}</span>;
  return <AmountOutput fit label="You get" sub={onPage ? undefined : known} trailing={coin ? <BoughtCoin coin={coin} onChange={onChangeCoin} /> : null} value={tokens === null ? "0" : `≈ ${tokens}`} zero={tokens === null} />;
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
function unreadFacts({ held, routed, onPage }: Readonly<{ held: boolean; routed: boolean; onPage: boolean }>) {
  const terms = onPage ? [] : [TARGET_MISSED, "Locked", ...(held ? [] : ["Tokens unlock"])];
  const swap = routed ? ["Blast fee"] : [];
  const labels = [
    ...(routed ? ["You commit at least"] : []),
    ...terms,
    ...swap,
    ...(onPage && !routed ? [] : ["Network fee"]),
  ];
  return labels.map((label) => ({ label, value: null }));
}

const nothing = () => undefined;

/**
 * The form while the sale is read: the same rows in the same places, off, with its button saying what it waits for. Only
 * the coin can already be changed. With a `block` the sale is not open yet, and the button says when it is.
 */
export function CommitFormLoading({ coin, quoteCoin = "COIN", quoteType, payCoin, place = "page", note, block, onChangeCoin, held }: Readonly<{
  /** The sale's own coin, where it is known before the sale is read. */
  coin?: SaleCoinMark;
  quoteCoin?: string;
  quoteType?: string;
  /** The coin the form will open on; by default the sale's own. */
  payCoin?: WalletCoinView;
  place?: CommitPlace;
  /** The page's one sentence, which it knows before the form is read. */
  note?: string;
  block?: ActionBlock;
  onChangeCoin?: () => void;
  /** What the trader already has in the sale, where that is known first. */
  held?: ReactNode;
}>): ReactNode {
  const { signedIn, sessionPending } = useSocialViewer();
  const id = useId();
  const routed = payCoin !== undefined && routedPayment({ quoteCoin, quoteType }, payCoin);
  const onPage = place === "page";
  const verb = buyVerb(coin?.symbol);
  return <div className={panelClass(place)}>
    {onPage ? null : <SaleRaiseLoading />}
    <TransactionForm
      action={{ verb, onPress: nothing, ...(block ? { block } : { waiting: "Loading presale terms" }) }}
      aria-label={verb}
      details={[]}
      dock={commitDock(place)}
      facts={unreadFacts({ held: Boolean(held), routed, onPage })}
      inputs={<>
        <AmountField {...decimalFieldProps(nothing, { locked: true })} disabled id={`${id}-amount`} label="You pay" sub={<><DollarLine usd={null} /><AmountPresets disabled /></>}
          top={<TradeBalance pending={!block && (signedIn || sessionPending === true)} />} trailing={<CoinChip coin={payCoin ?? saleQuoteCoin({ quoteCoin, quoteType })} disabled />} value="" />
        <AllocationOutput coin={coin} onChangeCoin={onChangeCoin} onPage={onPage} tokens={null} />
        {held}
      </>}
      note={note}
      settings={onPage ? undefined : <FormSection disabled id={`${id}-thesis`} label="Thesis" onToggle={nothing} open={false} value="Optional">{null}</FormSection>}
      waiting={!block}
    />
  </div>;
}
