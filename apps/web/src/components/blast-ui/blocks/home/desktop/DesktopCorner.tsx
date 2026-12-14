"use client";

import type { ReactNode } from "react";
import { AudioMenu } from "../../../AudioMenu.tsx";
import { IconButtonLink } from "../../../kit/IconButton.tsx";
import { DocsIcon, TelegramIcon, XIcon } from "./desktop-icons.tsx";
import styles from "./DesktopCorner.module.css";
import { keyShortcuts } from "./hotkeys.ts";

export type DesktopCornerProps = Readonly<{
  sound: Readonly<{ on: boolean; onChange: (enabled: boolean) => void }>;
  /** The `sound` hotkey, where the page teaches letters; the button simply loses its shortcut without one. */
  soundKey?: string;
  links: Readonly<{ docs: string; x: string; telegram: string }>;
  /** The services dot: the screen passes `<ServiceStatus corner />`, which reads its own health query; a block never fetches. */
  status?: ReactNode;
}>;

/**
 * Desktop Home's corner: Sound, X, Telegram, Docs and the live services dot,
 * floating in the bottom-right corner with no bar behind them. They sit in the page's right
 * margin, outside the 1100 px lists, so coin rows scroll past and never under them: a row where
 * the margin is wide enough, a column where it is not.
 */
export function DesktopCorner({ sound, soundKey, links, status }: DesktopCornerProps) {
  return (
    <div aria-label="Sound and links" className={styles.corner} data-desktop-corner="" role="group">
      <AudioMenu dock enabled={sound.on} onToggle={sound.onChange} shortcut={soundKey ? keyShortcuts(soundKey) : undefined} />
      <IconButtonLink aria-label="X, opens in a new tab" href={links.x} rel="noopener noreferrer" size="xs" target="_blank" title="X" tone="muted"><XIcon /></IconButtonLink>
      <IconButtonLink aria-label="Telegram, opens in a new tab" href={links.telegram} rel="noopener noreferrer" size="xs" target="_blank" title="Telegram" tone="muted"><TelegramIcon /></IconButtonLink>
      <IconButtonLink aria-label="Docs, opens in a new tab" href={links.docs} rel="noopener noreferrer" size="xs" target="_blank" title="Docs" tone="muted"><DocsIcon /></IconButtonLink>
      {status}
    </div>
  );
}
