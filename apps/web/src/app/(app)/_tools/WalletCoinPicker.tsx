"use client";

import clsx from "clsx";
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitDialogHeader, KitDialogPopup } from "#web/components/blast-ui/kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup } from "#web/components/blast-ui/kit/KitSheet.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { listVestingCoins, resolveVestingCoin, vestingWalletCoins } from "#web/components/vesting/creation-coins.ts";

import { PUBLIC_PREFERRED_COINS, type WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { TokenPicker } from "#web/components/social/coins/TokenPicker.tsx";
import pickerStyles from "#web/components/social/coins/coins.module.css";
import styles from "./WalletCoinPicker.module.css";

/**
 * Picks any coin, the wallet's own first, for tools that accept every coin (Vesting, Airdrop):
 * Swap's picker (title, search, quick chips and rows) in a dialog, a bottom sheet on phones.
 * The chosen coin arrives with its metadata resolved and the wallet's balance of it.
 */
export function WalletCoinPicker({ open, onClose, owner, current, hidden, onChoose }: Readonly<{
  open: boolean;
  onClose: () => void;
  /** The wallet whose balances list first; null while signed out. */
  owner: string | null;
  current: WalletCoinView | null;
  hidden: boolean;
  onChoose: (coin: WalletCoinView) => void;
}>) {
  const balances = useQuery({
    queryKey: ["blast", "me", "vesting-coins", owner],
    enabled: open && !!owner,
    queryFn: ({ signal }) => vestingWalletCoins(owner!, signal),
  });
  const [selecting, setSelecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selection = useRef(0);
  const phone = usePhoneLayout();
  const Popup = phone ? KitSheetPopup : KitDialogPopup;
  const Heading = phone ? KitSheetHeader : KitDialogHeader;
  function close() {
    selection.current += 1;
    setSelecting(false);
    setError(null);
    onClose();
  }
  async function pick(coin: WalletCoinView) {
    const request = ++selection.current;
    setSelecting(true);
    setError(null);
    try {
      const resolved = await resolveVestingCoin(coin.coinType, undefined, coin.atoms);
      if (selection.current !== request) return;
      onChoose(resolved);
      close();
    } catch {
      if (selection.current === request) {
        setError("Coin details could not load. Select the coin again to retry.");
        setSelecting(false);
      }
    }
  }
  return (
    <KitSheet open={open} onOpenChange={next => { if (!next) close(); }}>
      <Popup className={styles.picker}>
        <Heading title="Select coin" />
        <div className={clsx(pickerStyles.swapDialog, styles.body)}>
          {balances.isError ? (
            <p role="alert">
              Your coins could not load.{" "}
              <KitButton variant="line" size="sm" onClick={() => void balances.refetch()} type="button">
                Retry
              </KitButton>
            </p>
          ) : null}
          {open ? (
            <TokenPicker
              current={current}
              wallet={balances.data ?? []}
              pins={[]}
              hidden={hidden}
              listCoins={listVestingCoins}
              onPick={(coin) => void pick(coin)}
              purpose="vesting"
              balancesKnown={!!owner && balances.isSuccess}
              balancesPending={!!owner && balances.isPending}
              quickChoices={PUBLIC_PREFERRED_COINS}
            />
          ) : null}
          {selecting ? <SkeletonLine label="Resolving coin details" /> : null}
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
        </div>
      </Popup>
    </KitSheet>
  );
}
