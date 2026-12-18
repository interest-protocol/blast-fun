"use client";
import clsx from "clsx";
import theme from "../WorkspaceTheme.module.css";
import { DisclosureButton } from "#web/components/blast-ui/Button.tsx";

import { useCallback, useId, useState } from "react";
import type { SocialWallet } from "@blast/core/web/contracts/coins.ts";
import { Sheet, SheetClose, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import pickerStyles from "#web/components/social/coins/coins.module.css";
import { TokenPicker } from "#web/components/social/coins/TokenPicker.tsx";
import { walletCoinViews, type WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { fetchListedTradeCoins } from "#web/components/social/coins/swap-client.ts";
import { ECOSYSTEM_COIN_VIEWS, tradableCoinView } from "#web/components/social/coins/swap-model.ts";
import { useSwapPickerHoldings } from "#web/components/social/coins/use-wallet.ts";
import { baseSwapCoin, swapPayDefault } from "#web/components/social/coins/pay-route.ts";
import { useSettledPayDefault } from "#web/components/social/coins/use-settled-pay-default.ts";
import styles from "./CoinTrade.module.css";
import { counterFacts, type Choice } from "./counter-facts";

/**
 * The payment (buy) or receive (sell) coin, never the coin being traded. Until the person picks one, a buy pays
 * with the routing order's first wallet coin (SUI above its gas reserve, USDC, then the largest priced balance),
 * decided once when the wallet listing first answers (`settle.read`) and kept, so a poll or a price move never
 * swaps the coin under a typed amount; an amount already typed by then keeps USDC, the old default. Until then
 * the buy is `pending` and cannot go. A sell receives the first base coin, so a USDC panel never opens on a
 * USDC-for-USDC pair (audit Buy/Sell).
 */
export function useCoinCounter(side:"buy"|"sell",wallet:SocialWallet|null,coinType:string,settle:Readonly<{read:boolean;editing:boolean;identity:string}>) {
  const [choices,setChoices]=useState<Partial<Record<"buy"|"sell",Choice>>>({});
  const listCoins=useCallback(async(q:string|null,signal?:AbortSignal,cursor?:string|null)=>{
    const page=await fetchListedTradeCoins({q,cursor},signal);
    return {coins:page.coins.map(tradableCoinView),nextCursor:page.next_cursor};
  },[]);
  const base=baseSwapCoin(coinType);
  const buyDefault=useSettledPayDefault(side === "buy" && settle.read ? counterDefault("buy",wallet,coinType) : undefined,settle.editing,settle.identity);
  const choice=choices[side] ?? {coin:side === "buy" ? buyDefault.coin ?? base : base};
  const pending=side === "buy" && choices.buy === undefined && !buyDefault.settled;
  return {choice,pending,facts:counterFacts(choice,wallet),listCoins,
    pick:(coin:WalletCoinView)=>{
      const next={coin};
      setChoices(current=>({...current,[side]:next}));
    }};
}

/** The counter coin before a pick, as the wallet reads now (`useCoinCounter` settles it once). */
export function counterDefault(side:"buy"|"sell",wallet:SocialWallet|null,coinType:string):WalletCoinView {
  return side === "buy" ? swapPayDefault(walletCoinViews(wallet),coinType) : baseSwapCoin(coinType);
}

export function CoinCounterPicker({active=true,side,counter,wallet,hidden,disabled,onChange}:Readonly<{
  active?:boolean;side:"buy"|"sell";counter:ReturnType<typeof useCoinCounter>;wallet:SocialWallet|null;hidden:boolean;disabled:boolean;onChange:()=>void;
}>) {
  const [open,setOpen]=useState(false);
  const [lastActive,setLastActive]=useState(active);
  if(lastActive !== active){setLastActive(active);if(!active)setOpen(false);}
  const title=useId();
  const listHoldings=useSwapPickerHoldings();
  const label=side === "buy" ? "Pay with" : "Receive";
  return <>
    <DisclosureButton variant="secondary" size="md" className={styles.pay} type="button" disabled={disabled} aria-label={`${label} ${counter.facts.symbol}`} title={`${label} ${counter.facts.symbol}`} aria-haspopup="dialog" aria-expanded={open && !disabled} onClick={()=>setOpen(true)}
      leadingIcon={<CoinMark coin={counter.choice.coin} size={22}/>}>
      <span className={styles.payText}><span className={styles.payLabel}>{label}</span><span className={styles.paySymbol}>{counter.facts.symbol}</span></span>
    </DisclosureButton>
    <Sheet className={clsx(theme.theme, pickerStyles.pickerSheet)} open={open && !disabled} onRequestClose={()=>setOpen(false)} labelledBy={title}>
      <SheetClose onClick={()=>setOpen(false)}/><SheetHeading id={title} title={label}/>
      {open && !disabled && <TokenPicker current={counter.choice.coin} wallet={walletCoinViews(wallet)} pins={[]} hidden={hidden} listCoins={counter.listCoins} listHoldings={listHoldings} catalogCoins={ECOSYSTEM_COIN_VIEWS} onPick={coin=>{if(disabled)return;onChange();counter.pick(coin);setOpen(false);}}/>}
    </Sheet>
  </>;
}
