"use client";

import clsx from "clsx";
import type { ComponentPropsWithRef } from "react";
import styles from "./BoardAction.module.css";
import { ActionButton } from "./ActionButton.tsx";

/** Interactive rows and triggers on the design boards. Ordinary actions use KitButton. */
const surfaces = {
  postOpen: "hp-body hp-open",
  postReply: "hp-n hp-rk",
  postShare: "hp-n hp-rk hp-sh",
  phonePostOpen: "hp-open",
  phonePostAction: "hp-act",
  phonePostRocket: "hp-act hp-rk",
  call: "hp-rr",
  newPosts: "np",
  walletChain: "ws-cht",
  walletChoice: "ws-cr",
  walletLink: "ws-lk",
  walletDetails: "ws-dt",
  walletRecent: "ws-rcr",
  swapPick: "sw-hpi",
  swapRow: "k-row sw-row",
  searchShortcut: "sr-hk",
  navigation: "nav press",
  tab: "tab press",
  profileTab: "tab press m-pf",
  openTab: "tb-open",
  account: "mp press",
  balance: "mp press num",
  hotCoin: styles.card,
  firstBuy: styles.firstBuyButton,
  /** A profile position row: the name presses, and its hit area covers the row. */
  positionRow: styles.positionRow,
  /** No look of its own: the block's layout class gives it one (a list row, a back link, a figure that opens a sheet). */
  plain: styles.plain,
} as const;

export function BoardAction({ surface, className, ...props }: Omit<ComponentPropsWithRef<"button">, "style"> & {
  surface: keyof typeof surfaces;
  focusableDisabled?: boolean;
}) {
  return <ActionButton {...props} className={clsx(surfaces[surface], className)} />;
}
