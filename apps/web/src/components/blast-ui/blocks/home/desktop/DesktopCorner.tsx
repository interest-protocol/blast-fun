"use client";

import type { ReactNode } from "react";
import { MapIcon } from "../../../Icons.tsx";
import { AudioMenu } from "../../../AudioMenu.tsx";
import { IconButtonLink } from "../../../kit/IconButton.tsx";
import { DocsIcon, TelegramIcon, XIcon } from "./desktop-icons.tsx";
import styles from "./DesktopCorner.module.css";
import { keyShortcuts } from "./hotkeys.ts";

export type DesktopCornerProps = Readonly<{
  sound: Readonly<{ on: boolean; onChange: (enabled: boolean) => void }>;
  /** The `sound` hotkey, where the page teaches letters; the button simply loses its shortcut without one. */
  soundKey?: string;
  links: Readonly<{ docs: string; map: string; x: string; telegram: string }>;
  /** The services dot: the screen passes `<ServiceStatus corner />`, which reads its own health query; a block never fetches. */
  status?: ReactNode;
}>;

/** Sound, social links, documentation and service status in the desktop page's right gutter. */
export function DesktopCorner({ sound, soundKey, links, status }: DesktopCornerProps) {
  return (
    <div aria-label="Sound and links" className={styles.corner} data-desktop-corner="" role="group">
      <AudioMenu dock enabled={sound.on} onToggle={sound.onChange} shortcut={soundKey ? keyShortcuts(soundKey) : undefined} />
      <IconButtonLink aria-label="X, opens in a new tab" href={links.x} rel="noopener noreferrer" size="xs" target="_blank" title="X" tone="muted"><XIcon /></IconButtonLink>
      <IconButtonLink aria-label="Telegram, opens in a new tab" href={links.telegram} rel="noopener noreferrer" size="xs" target="_blank" title="Telegram" tone="muted"><TelegramIcon /></IconButtonLink>
      <IconButtonLink aria-label="Docs, opens in a new tab" href={links.docs} rel="noopener noreferrer" size="xs" target="_blank" title="Docs" tone="muted"><DocsIcon /></IconButtonLink>
      <IconButtonLink aria-label="How Blast works, opens in a new tab" href={links.map} rel="noopener noreferrer" size="xs" target="_blank" title="How Blast works" tone="muted"><MapIcon /></IconButtonLink>
      {status}
    </div>
  );
}
