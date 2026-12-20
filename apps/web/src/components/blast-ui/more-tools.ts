import type { ComponentType } from "react";

import { AirdropIcon, HistoryIcon, LockIcon } from "./kit/icons.tsx";
import { AIRDROP_PATH, HISTORY_PATH, VESTING_PATH, type ShellNavKey } from "./nav.ts";

export type MoreTool = Readonly<{ item: ShellNavKey; href: string; label: string; Icon: ComponentType<{ className?: string }> }>;

/**
 * Blast's tools beyond trading: the desktop rail's More menu and the phone's Profile menu list
 * these, in this order, so a new tool is one row here (Jose, 2026-12-18).
 */
export const MORE_TOOLS: readonly MoreTool[] = [
  { item: "history", href: HISTORY_PATH, label: "History", Icon: HistoryIcon },
  { item: "vesting", href: VESTING_PATH, label: "Vesting", Icon: LockIcon },
  { item: "airdrop", href: AIRDROP_PATH, label: "Airdrop", Icon: AirdropIcon },
];

/** Whether the page is one of the tools, so the rail's More reads as current. */
export function isMoreTool(current: ShellNavKey | null): boolean {
  return MORE_TOOLS.some((tool) => tool.item === current);
}
