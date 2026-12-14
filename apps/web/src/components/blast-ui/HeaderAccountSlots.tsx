"use client";

import { diagnosticMessage, splitDiagnostic } from "#web/lib/errors.ts";
import { useContext } from "react";

import { AccountFace } from "./blocks/home/AccountFace";
import { shortAddress } from "@blast/core/web/format.ts";
import { compactFigure } from "#web/lib/market-format.ts";
import { useShellPrefs } from "./use-shell-prefs";
import { HeaderProfilePreview, HeaderWalletPreview } from "./header-profile-preview";
import { SkeletonBox } from "./Skeleton";
import styles from "./HeaderAccountSlots.module.css";

export function useWalletPreview() {
  const preview = useContext(HeaderWalletPreview);
  const { amountsHidden } = useShellPrefs();
  const amount = !amountsHidden && preview?.sui ? compactFigure(preview.sui, 9) : null;
  return { address: preview?.address, label: preview && shortAddress(preview.address), amountsHidden, balance: amount ? `≈${amount} SUI` : undefined };
}

export function HeaderWalletSkeleton({ text }: Readonly<{ text?: string }>) {
  return <span aria-hidden="true" className={styles.wallet}>
    {text ? <span className={styles.value}>{text}</span> : <SkeletonBox className={styles.address} />}
  </span>;
}

export function HeaderPendingProfile() {
  const avatar = useContext(HeaderProfilePreview);
  return (
    <span aria-hidden="true" className={styles.preview}>
      <AccountFace size={36} src={avatar}>
        <SkeletonBox className={styles.avatar} round />
      </AccountFace>
    </span>
  );
}

export function HeaderWalletFeedback({ error, accountError }: Readonly<{ error: boolean; accountError?: string }>) {
  if (!error) return <span data-header-wallet=""><HeaderWalletSkeleton /></span>;
  const message = accountError ?? diagnosticMessage("Account unavailable", { code: "account_read_failed" });
  const { detail } = splitDiagnostic(message);
  return (
    <span className={styles.headerWalletFeedback} data-header-wallet="" role="status" title={message}>
      Account unavailable
      {detail && <span className="err-code">{detail}</span>}
    </span>
  );
}
