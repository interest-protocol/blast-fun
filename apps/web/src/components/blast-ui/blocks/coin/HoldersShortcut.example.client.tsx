"use client";

import { HeaderFacts } from "./HeaderFacts.tsx";
import { HoldersShortcut } from "./HoldersShortcut.tsx";

/** The holder shortcut alone, or in the coin header's facts; its click handler needs a client tree. */
export function HoldersShortcutExample({ count, volume }: Readonly<{ count: string; volume?: string }>) {
  if (!volume) return <HoldersShortcut count={count} />;
  return <HeaderFacts facts={[{ label: "24h volume", value: volume }, { label: "Holders", value: <HoldersShortcut count={count} /> }]} />;
}
