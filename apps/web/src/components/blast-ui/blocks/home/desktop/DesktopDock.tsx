"use client";

import clsx from "clsx";
import { useId, useRef, useState, type KeyboardEvent } from "react";

import { Chip, ChipGroup } from "../../../kit/Chip.tsx";
import { FieldBox, FieldBoxInput } from "../../../kit/Field.tsx";
import { Glass } from "../../../kit/Glass.tsx";
import { IconButton, IconButtonLink } from "../../../kit/IconButton.tsx";
import { BOLT_PATH, PAY_COIN_ICON, type PayCoin } from "../../../kit/icons-coin.tsx";
import { SoundIcon, SwapIcon } from "../../../kit/icons.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { KitDialog, KitDialogHeader, KitDialogPopup, KitDialogTitle } from "../../../kit/KitDialog.tsx";
import { KitPopover, KitPopoverPopup, KitPopoverTitle, KitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { Seg } from "../../../kit/Seg.tsx";
import { Switch } from "../../../kit/Switch.tsx";
import { DocsIcon, SoundOffIcon, TelegramIcon, XIcon } from "./desktop-icons.tsx";
import { useDockFit } from "./dock-fit.ts";
import styles from "./DesktopDock.module.css";
import { DesktopPortfolio, type DesktopPortfolioProps } from "./DesktopPortfolio.tsx";
import type { DesktopHomeTab } from "./DesktopTabs.tsx";
import { DEFAULT_HOTKEYS, HOME_ACTIONS, hotkeyName, hotkeyOf, hotkeysChanged, keyShortcuts, setHotkey, type HomeAction, type HomeHotkeys, type HotkeyId } from "./hotkeys.ts";
import keyStyles from "./key-capture.module.css";
import { useLandFocus } from "./land-focus.ts";
import { presetSaid, type QuickPreset } from "../quick-preset.ts";

export type DesktopDockQuickBuy = Readonly<{
  /** What one tap spends in the pay coin, as shown ("2"); null before one is set ("Set"). */
  amount: string | null;
  /** One-tap shares of the pay coin held (25, 50, 75, 100%), each with the amount it sets; null until the balance is read. */
  presets: readonly QuickPreset[];
  /** The trader hides amounts: presets are named by their share alone. */
  amountsHidden?: boolean;
  /** A preset, or the custom amount from Done or Enter (digits and a dot). */
  onAmount: (amount: string) => void;
  slippage: string;
  /** "0.5", "1", "3": shown with a % sign. */
  slippages: readonly string[];
  onSlippage: (slippage: string) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}>;

export type DesktopDockSound = Readonly<{
  on: boolean;
  /** 0 to 100, in steps of 5; leave out to hide the slider (no volume to keep). */
  volume?: number;
  onChange: (on: boolean, volume: number | undefined) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}>;

export type DesktopDockHotkeys = Readonly<{
  keys: HomeHotkeys;
  /** The tabs in the user's order: the dialog's Tabs group follows it. */
  tabOrder: readonly DesktopHomeTab[];
  /** The keys after a change or Reset; the screen keeps them (the board saves "blast.keys"). */
  onChange: (keys: HomeHotkeys) => void;
  /** Actions the screen does not offer yet (Blast mode): their rows stay out; their keys still clash. */
  hidden?: readonly HomeAction[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}>;

export type DesktopDockProps = Readonly<{
  /**
   * Signed in: the portfolio total, today's change and the portfolio sheet (its key is the
   * `portfolio` hotkey), and your balance of each pay coin. Null is the signed-out dock: no
   * portfolio, and the pay switch names the coins instead.
   */
  account: Readonly<{
    portfolio: Omit<DesktopPortfolioProps, "hotkey"> | null;
    /** Each pay coin's balance as shown ("140.1", "1,930"). */
    balances: Readonly<Record<PayCoin, string>>;
  }> | null;
  /** The coin every quick buy pays with. */
  pay: PayCoin;
  onPay: (coin: PayCoin) => void;
  quickBuy: DesktopDockQuickBuy;
  onSwap: () => void;
  onWallet?: () => void;
  sound: DesktopDockSound;
  hotkeys: DesktopDockHotkeys;
  links: Readonly<{ docs: string; x: string; telegram: string }>;
  /** What a hotkey just did, read out ("Sound off", "Pay with USDC", "Grid"). */
  announce?: string;
}>;

const PAY_COINS: readonly PayCoin[] = ["SUI", "USDC"];

/**
 * The desktop Home dock: the portfolio total with today's change and Deposit, Withdraw and Bridge,
 * then the quick-buy amount, the pay coin with your balances, Swap, Sound and links. Every key it shows comes from `hotkeys`, so a key changed in the Hotkeys dialog
 * shows here at once. The kit's bottom notices clear the dock.
 */
export function DesktopDock({ account, pay, onPay, quickBuy, onSwap, onWallet, sound, hotkeys, links, announce }: DesktopDockProps) {
  const keys = hotkeys.keys.actions;
  const portfolio = account?.portfolio ? { ...account.portfolio, hotkey: keys.portfolio } : null;
  const dock = useRef<HTMLElement>(null);
  // Every figure the dock draws: when one gets longer the row needs more room, and the dock's own
  // box does not move, so a resize alone would miss it.
  useDockFit(dock, portfolio !== null, [portfolio?.total, portfolio?.compactTotal, portfolio?.today?.amount, account?.balances.SUI, account?.balances.USDC, quickBuy.amount, pay].join("|"));
  return (
    <div className={clsx("gut gut-dock", styles.gut)}>
      <DesktopPortfolio onWallet={account ? onWallet : undefined} portfolio={portfolio}>
        {(left) => (
        <Glass aria-label="Portfolio and quick buy" className={clsx("k-dock", styles.dock)} render={<footer ref={dock} />}>
          {left}
          <div className="bb-right">
            <QuickBuyAmount pay={pay} quickBuy={quickBuy} />
            <Seg aria-keyshortcuts={keyShortcuts(keys.pay)} aria-label="Pay with" className={styles.paySegment} fit hotkey={{ key: keys.pay }} inGlass onValueChange={onPay} size="sm" value={pay}
              items={PAY_COINS.map((coin) => {
                const balance = account?.balances[coin];
                return {
                  value: coin,
                  // A local static icon at a fixed size.
                  // eslint-disable-next-line @next/next/no-img-element
                  icon: <img alt="" className={styles.payIcon} height={16} src={PAY_COIN_ICON[coin]} width={16} />,
                  label: <span className={styles.payLabel}>{coin}{balance ? <span title={balance}>{balance}</span> : null}</span>,
                  "aria-label": balance ? `Pay with ${coin}, balance ${balance}` : `Pay with ${coin}`,
                  className: "num",
                };
              })} />
            <KitButton aria-haspopup="dialog" aria-keyshortcuts={keyShortcuts(keys.swap)} className="bb-swap" hotkey={keys.swap} icon={<SwapIcon />} onClick={onSwap} size="xs" variant="line">
              Swap
            </KitButton>
            <div className={styles.tools}>
              <div className="bb-tools">
                <div>
                  <SoundButton hotkey={keys.sound} sound={sound} />
                </div>
                <IconButtonLink aria-label="X, opens in a new tab" href={links.x} rel="noopener noreferrer" size="xs" target="_blank" title="X" tone="muted"><XIcon /></IconButtonLink>
                <IconButtonLink aria-label="Telegram, opens in a new tab" href={links.telegram} rel="noopener noreferrer" size="xs" target="_blank" title="Telegram" tone="muted"><TelegramIcon /></IconButtonLink>
              </div>
              <IconButtonLink aria-label="Docs, opens in a new tab" href={links.docs} rel="noopener noreferrer" size="xs" target="_blank" title="Docs" tone="muted"><DocsIcon /></IconButtonLink>
            </div>
          </div>
        </Glass>
        )}
      </DesktopPortfolio>
      <HotkeysDialog hotkeys={hotkeys} />
      <span className="vh" role="status">{announce}</span>
    </div>
  );
}

/** Keeps only digits and one run of dots, at most 10 characters, as the board's field does. */
function cleanAmount(text: string): string {
  return text.replace(/[^0-9.]/g, "").slice(0, 10);
}

function QuickBuyAmount({ pay, quickBuy }: Readonly<{ pay: PayCoin; quickBuy: DesktopDockQuickBuy }>) {
  const [own, setOwn] = useState(false);
  const [draft, setDraft] = useState("");
  const slipId = useId();
  const popId = useId();
  const shown = quickBuy.open ?? own;
  // The board opens on the Custom field, ready to type.
  useLandFocus(shown, popId, ".lane-amt input");
  const setOpen = (open: boolean) => {
    setOwn(open);
    if (!open) setDraft("");
    quickBuy.onOpenChange?.(open);
  };
  const { amount } = quickBuy;
  const picked = draft ? "" : (quickBuy.presets.find((preset) => amount !== null && preset.amount !== null && parseFloat(preset.amount) === parseFloat(amount))?.label ?? "");
  const apply = () => {
    const value = parseFloat(draft);
    if (value > 0) quickBuy.onAmount(String(value));
    setOpen(false);
  };
  return (
    <div className="bb-qb">
      <KitPopover onOpenChange={setOpen} open={shown}>
        <KitPopoverTrigger render={<Chip aria-label={`Quick buy amount${amount === null ? ", not set" : `: ${amount} ${pay}`}`} num title="Quick buy" />}>
          {/* Inside the button, not beside it: the bolt is part of the answer, so it lights up with it. */}
          <svg aria-hidden="true" className="bb-qbi" fill="currentColor" viewBox="0 0 24 24"><path d={BOLT_PATH} /></svg>
          {amount ?? "Set"}
          {/* In letters, not a coin mark: the balance beside it already draws that mark for what you hold. */}
          {amount === null ? null : <span className="bb-qbc">{pay}</span>}
        </KitPopoverTrigger>
        <KitPopoverPopup className="lane-pop sm" id={popId} placement="above-start">
          <KitPopoverTitle>Quick buy</KitPopoverTitle>
          <ChipGroup aria-label="Quick buy" className={clsx("bb-slip", styles.shares)} num value={picked}
            onValueChange={(label) => {
              const preset = quickBuy.presets.find((each) => each.label === label)?.amount;
              if (!preset) return;
              quickBuy.onAmount(preset);
              setOpen(false);
            }}
            options={quickBuy.presets.map((preset) => ({
              value: preset.label, label: preset.label, disabled: preset.amount === null,
              "aria-label": presetSaid(preset, pay, quickBuy.amountsHidden),
            }))} />
          <FieldBox className={clsx("lane-amt", styles.amount)} element="div" num size="md">
            <svg aria-hidden="true" fill="currentColor" viewBox="0 0 24 24"><path d={BOLT_PATH} /></svg>
            <FieldBoxInput aria-label={`Custom quick buy amount in ${pay}`} autoComplete="off" inputMode="decimal" placeholder="Custom" value={draft}
              onChange={(event) => setDraft(cleanAmount(event.target.value))}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                apply();
              }} />
            {/* eslint-disable-next-line @next/next/no-img-element -- a local static icon at a fixed size */}
            <img alt={pay} className="ps-coin" height={16} src={PAY_COIN_ICON[pay]} width={16} />
          </FieldBox>
          <div className="bb-sl">
            <span id={slipId}>Slippage</span>
            <ChipGroup aria-labelledby={slipId} className={styles.inline} num onValueChange={quickBuy.onSlippage} value={quickBuy.slippage}
              options={quickBuy.slippages.map((slip) => ({ value: slip, label: `${slip}%`, "aria-label": `Slippage ${slip}%` }))} />
          </div>
          <div className={clsx("k-actions", styles.actions)}>
            <KitButton onClick={apply} variant="primary">Done</KitButton>
          </div>
        </KitPopoverPopup>
      </KitPopover>
    </div>
  );
}

/**
 * The dock's sound control: the switch itself while there is nothing else to set, and the board's
 * popover once there is a volume to go with it.
 *
 * With no volume the popover held one switch, so turning the sound off took two presses and a panel
 * for what the button under the pointer already says: its icon is the state. The same key on the
 * keyboard turned it off in one press and read the new state out, so the control did two different
 * things depending on how you reached it. Now both do the same thing, and the panel comes back the
 * day it has a second thing in it.
 */
function SoundButton({ sound, hotkey }: Readonly<{ sound: DesktopDockSound; hotkey: string }>) {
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

function HotkeysDialog({ hotkeys }: Readonly<{ hotkeys: DesktopDockHotkeys }>) {
  const { keys, tabOrder, onChange, hidden = [] } = hotkeys;
  const [editing, setEditing] = useState<HotkeyId | null>(null);
  const [error, setError] = useState<Readonly<{ id: HotkeyId; text: string }> | null>(null);
  const [message, setMessage] = useState("");
  const uid = useId();
  const dialogId = `${uid}-dialog`;

  const setOpen = (open: boolean) => {
    setEditing(null);
    setError(null);
    setMessage("");
    hotkeys.onOpenChange(open);
  };

  const capture = (id: HotkeyId) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (editing !== id) return;
    const { key } = event;
    if (key === "Shift" || key === "Control" || key === "Alt" || key === "Meta" || key === "CapsLock") return;
    if (key === "Tab") {
      setEditing(null);
      setError(null);
      return;
    }
    if (event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (key === "Escape") {
      setEditing(null);
      setError(null);
      setMessage("Hotkey unchanged");
      return;
    }
    const change = setHotkey(keys, id, key, event.altKey);
    if ("why" in change) {
      setError({ id, text: change.why });
      setMessage(change.why);
      return;
    }
    if (change.keys !== keys) onChange(change.keys);
    setEditing(null);
    setError(null);
    setMessage(change.said);
  };

  const groups: readonly Readonly<{ title: string; rows: readonly HotkeyId[] }>[] = [
    { title: "Home", rows: HOME_ACTIONS.filter((action) => !hidden.includes(action)).map((action): HotkeyId => `a:${action}`) },
    { title: "Tabs", rows: tabOrder.map((tab): HotkeyId => `t:${tab}`) },
  ];

  return (
    <KitDialog onOpenChange={setOpen} open={hotkeys.open}>
      <KitDialogPopup className={styles.hotkeys} id={dialogId} strongBackdrop>
        <KitDialogHeader>
          <div className={styles.hotkeysHeader}>
            <KitDialogTitle>Hotkeys</KitDialogTitle>
            <KitButton aria-disabled={!hotkeysChanged(keys)} size="sm" variant="text"
              onClick={() => {
                onChange(DEFAULT_HOTKEYS);
                setEditing(null);
                setError(null);
                setMessage("Hotkeys reset");
                document.getElementById(dialogId)?.querySelector<HTMLElement>(".tb-kb")?.focus();
              }}>Reset</KitButton>
          </div>
        </KitDialogHeader>
        {groups.map((group, index) => (
          <div className="ky-g" key={group.title}>
              <span className="ky-gh" id={`${uid}-g${index}`}>{group.title}</span>
              <ul aria-labelledby={`${uid}-g${index}`} className="tb-list">
                {group.rows.map((id) => {
                  const name = hotkeyName(id);
                  const key = hotkeyOf(keys, id);
                  const edit = editing === id;
                  const errId = `${uid}-e-${id.replace(":", "-")}`;
                  return (
                    <li className="ky-r" data-ky={id} key={id}>
                      <span className="tb-n">{name}</span>
                      <span className="tb-k">
                        <Chip aria-describedby={errId} aria-label={edit ? `Press a key for ${name}, Escape cancels` : `${name} hotkey, ${key}. Change`}
                          className={`tb-kb ${keyStyles.key}`} onKeyDown={capture(id)} pressed={edit}
                          onClick={() => {
                            setEditing(edit ? null : id);
                            setError(null);
                            setMessage(edit ? "Hotkey unchanged" : `Press a key for ${name}`);
                          }}>{edit ? "Press a key" : key}</Chip>
                        <span className="tb-err" id={errId}>{error?.id === id ? error.text : ""}</span>
                      </span>
                    </li>
                  );
                })}
            </ul>
          </div>
        ))}
        <span className="vh" role="status">{message}</span>
      </KitDialogPopup>
    </KitDialog>
  );
}
