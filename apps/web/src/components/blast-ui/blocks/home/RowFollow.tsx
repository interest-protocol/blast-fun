"use client";

import { createContext, use, type ComponentType } from "react";

import type { DesktopCoin } from "./desktop/coin.ts";

export type RowFollowProps = Readonly<{ coin: Pick<DesktopCoin, "key" | "symbol"> & Readonly<{ address?: string }>; className?: string }>;

const Follow = createContext<ComponentType<RowFollowProps> | null>(null);

/** The screen's follow button for the coins in its lists. It reads what the viewer follows by itself, so a press draws no row again. */
export const RowFollows = Follow;

/** A coin row's follow button, the + that becomes a check. Nothing where the screen brings none. */
export function RowFollow(props: RowFollowProps) {
  const Button = use(Follow);
  return Button && <Button {...props} />;
}
