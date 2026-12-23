"use client";

import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { useEffect, useEffectEvent, useId, useState } from "react";
import { Sheet, SheetClose, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import pickerStyles from "../coins/coins.module.css";
import { CoinChip } from "../coins/CoinChip";
import { TokenPicker } from "../coins/TokenPicker";
import { CoinIdentity } from "#web/components/social/coins/CoinIdentity.tsx";
import { PUBLIC_BASE_COINS, type WalletCoinView } from "../coins/coin-model";
import { useSwapPickerHoldings } from "../coins/use-wallet";
import { fetchListedTradeCoins } from "../coins/swap-client";
import { tradableCoinView } from "../coins/swap-model";
import styles from "./commit.module.css";

async function listPaymentCoins(query: string | null, signal: AbortSignal, cursor?: string | null) {
  const page = await fetchListedTradeCoins({ q: query, cursor }, signal);
  return { coins: page.coins.map(tradableCoinView), nextCursor: page.next_cursor };
}

/** Every presale surface uses Swap's searchable picker, holdings read, and catalog. Opening or searching reads the holdings again: the rows show balances as they are now. */
export function PaymentCoinSelector({ id, coins, busy, selected, accepted, onPick, purchase, inField = false, open, onOpenChange }: Readonly<{
  id?: string; coins: readonly WalletCoinView[]; busy: boolean; selected: WalletCoinView; accepted: WalletCoinView; onPick: (coin: WalletCoinView) => void;
  purchase: boolean; inField?: boolean;
  /** Set together, when something else on the page opens the list too. */
  open?: boolean; onOpenChange?: (open: boolean) => void;
}>) {
  const [ownOpen, setOwnOpen] = useState(false);
  // Opened with one finger while another pressed the action: what is being paid can no longer be picked.
  if (busy && ownOpen) setOwnOpen(false);
  const opened = open ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;
  // An owner's list closes with the picker it belongs to, so it never opens again by itself.
  const closeWithPicker = useEffectEvent(() => setOpen(false));
  useEffect(() => () => closeWithPicker(), []);
  const title = useId();
  const { amountsHidden } = useShellPrefs();
  const listHoldings = useSwapPickerHoldings(true);
  const choices = [...new Map([...PUBLIC_BASE_COINS, accepted, ...coins, selected].map(coin => [coin.coinType, coin])).values()];
  const button = { id, "aria-label": `Pay with ${selected.symbol}`, "aria-haspopup": "dialog", "aria-expanded": opened, disabled: busy, onClick: () => setOpen(true) } as const;
  function pick(coin: WalletCoinView) {
    // The list can still be pressed while it closes.
    if (!opened) return;
    onPick(coin);
    setOpen(false);
  }
  return <>
    {inField
      ? <CoinChip {...button} coin={selected} />
      : <DisclosureButton {...button} className={purchase ? styles.currencyChoice : styles.paymentCoin}><CoinIdentity coin={selected} showName={false} /></DisclosureButton>}
    <Sheet className={pickerStyles.pickerSheet} labelledBy={title} onRequestClose={() => setOpen(false)} open={opened}>
      <SheetClose onClick={() => setOpen(false)} />
      <SheetHeading id={title} title="Select payment coin" />
      <p className={styles.context}>Sui mainnet</p>
      <TokenPicker quickChoices={[accepted]} current={selected} wallet={choices} pins={[]} hidden={amountsHidden} listCoins={listPaymentCoins} listHoldings={listHoldings} onPick={pick} />
    </Sheet>
  </>;
}
