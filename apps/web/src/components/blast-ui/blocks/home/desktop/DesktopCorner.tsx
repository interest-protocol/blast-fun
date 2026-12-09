"use client";

import clsx from "clsx";
import { useId, useState, type ReactNode } from "react";

import { FieldBoxInput } from "../../../kit/Field.tsx";
import { IconButton, IconButtonLink } from "../../../kit/IconButton.tsx";
import { SoundIcon } from "../../../kit/icons.tsx";
import { KitPopover, KitPopoverPopup, KitPopoverTitle, KitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { Switch } from "../../../kit/Switch.tsx";
import { DocsIcon, SoundOffIcon, TelegramIcon, XIcon } from "./desktop-icons.tsx";
import styles from "./DesktopCorner.module.css";
import { keyShortcuts } from "./hotkeys.ts";

export type DesktopCornerSound = Readonly<{
  on: boolean;
  /** 0 to 100, in steps of 5; leave out to hide the slider (no volume to keep). */
  volume?: number;
  onChange: (on: boolean, volume: number | undefined) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}>;

export type DesktopCornerProps = Readonly<{
  sound: DesktopCornerSound;
  /** The `sound` hotkey. */
  soundKey: string;
  /** The `help` hotkey, drawn on the button that opens the Hotkeys dialog. */
  helpKey: string;
  onHotkeys: () => void;
  links: Readonly<{ docs: string; x: string; telegram: string }>;
  /** The services dot: the screen passes `<ServiceStatus corner />`, which reads its own health query; a block never fetches. */
  status?: ReactNode;
}>;

/**
 * Desktop Home's corner: Sound, X, Telegram, Docs, the Hotkeys key and the live services dot,
 * floating in the bottom-right corner with no bar behind them. They sit in the page's right
 * margin, outside the 1100 px lists, so coin rows scroll past and never under them: a row where
 * the margin is wide enough, a column where it is not.
 */
export function DesktopCorner({ sound, soundKey, helpKey, onHotkeys, links, status }: DesktopCornerProps) {
  return (
    <div aria-label="Sound, links and hotkeys" className={styles.corner} data-desktop-corner="" role="group">
      <SoundButton hotkey={soundKey} sound={sound} />
      <IconButtonLink aria-label="X, opens in a new tab" href={links.x} rel="noopener noreferrer" size="xs" target="_blank" title="X" tone="muted"><XIcon /></IconButtonLink>
      <IconButtonLink aria-label="Telegram, opens in a new tab" href={links.telegram} rel="noopener noreferrer" size="xs" target="_blank" title="Telegram" tone="muted"><TelegramIcon /></IconButtonLink>
      <IconButtonLink aria-label="Docs, opens in a new tab" href={links.docs} rel="noopener noreferrer" size="xs" target="_blank" title="Docs" tone="muted"><DocsIcon /></IconButtonLink>
      <IconButton aria-haspopup="dialog" aria-keyshortcuts={keyShortcuts(helpKey)} aria-label="Hotkeys" onClick={onHotkeys} size="xs" title="Hotkeys" tone="muted">
        <kbd className={styles.key}>{helpKey}</kbd>
      </IconButton>
      {status}
    </div>
  );
}

/**
 * The sound control: the switch itself while there is nothing else to set, and the board's
 * popover once there is a volume to go with it.
 *
 * With no volume the popover held one switch, so turning the sound off took two presses and a panel
 * for what the button under the pointer already says: its icon is the state. The same key on the
 * keyboard turned it off in one press and read the new state out, so the control did two different
 * things depending on how you reached it. Now both do the same thing, and the panel comes back the
 * day it has a second thing in it.
 */
function SoundButton({ sound, hotkey }: Readonly<{ sound: DesktopCornerSound; hotkey: string }>) {
  const [own, setOwn] = useState(false);
  const labelId = useId();
  const shown = sound.open ?? own;
  const face = sound.on ? <SoundIcon /> : <SoundOffIcon />;
  const label = `Sound, ${sound.on ? "on" : "off"}`;
  if (sound.volume === undefined) {
    return (
      <IconButton aria-keyshortcuts={keyShortcuts(hotkey)} aria-label={label} hotkey={{ key: hotkey }}
        onClick={() => sound.onChange(!sound.on, undefined)} size="xs" title="Sound" tone="muted">
        {face}
      </IconButton>
    );
  }
  return (
    <KitPopover onOpenChange={(open) => { setOwn(open); sound.onOpenChange?.(open); }} open={shown}>
      <KitPopoverTrigger render={
        <IconButton aria-keyshortcuts={keyShortcuts(hotkey)} aria-label={label} hotkey={{ key: hotkey }} size="xs" title="Sound" tone="muted">
          {face}
        </IconButton>
      } />
      <KitPopoverPopup className="lane-pop sm" placement="above-end">
        <KitPopoverTitle>Sound</KitPopoverTitle>
        <div className={clsx("bb-vol", styles.soundRow)}>
          <span id={labelId}>Sound</span>
          <Switch aria-labelledby={labelId} checked={sound.on} onCheckedChange={(on) => sound.onChange(on, sound.volume)} size="sm" />
        </div>
        <div className={clsx("bb-vol", styles.volume)}>
          <span>Volume</span>
          {/* The kit has no slider; the board's native range, which kit.css tints. */}
          <FieldBoxInput aria-label="Volume" max={100} min={0} onChange={(event) => sound.onChange(sound.on, Number(event.target.value))} step={5} type="range" value={sound.volume} />
          <span className="num">{sound.volume}%</span>
        </div>
      </KitPopoverPopup>
    </KitPopover>
  );
}
