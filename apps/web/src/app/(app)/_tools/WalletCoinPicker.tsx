"use client";

import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import clsx from "clsx";
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitWindow, KitWindowPopup } from "#web/components/blast-ui/kit/KitWindow.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { listVestingCoins, resolveVestingCoin, vestingWalletCoins } from "#web/components/vesting/creation-coins.ts";

import { publicPreferredCoins, type WalletCoinView } from "#web/components/social/coins/coin-model.ts";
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
        setError("Coin details couldn’t load. Select the coin again to retry.");
        setSelecting(false);
      }
    }
  }
  return (
    <KitWindow open={open} onOpenChange={next => { if (!next) close(); }}>
      <KitWindowPopup className={styles.picker} title="Select coin">
        <div className={clsx(pickerStyles.swapDialog, styles.body)}>
          {balances.isError ? (
            <p role="alert">
              Your coins couldn’t load.{" "}
              <KitButton size="sm" onClick={() => void balances.refetch()} type="button">
                Try again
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
              quickChoices={publicPreferredCoins()}
            />
          ) : null}
          {selecting ? <SkeletonLine label="Resolving coin details" /> : null}
          {error ? <p className={styles.error} role="alert"><DiagnosticText message={error} /></p> : null}
        </div>
      </KitWindowPopup>
    </KitWindow>
  );
}
