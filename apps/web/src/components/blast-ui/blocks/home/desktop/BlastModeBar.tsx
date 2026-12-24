"use client";

import clsx from "clsx";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";

import { latestNews, useOwnTrades, type OwnTrade } from "#web/components/blast-feel/trade-show.ts";
import dock from "#web/components/blast-ui/HomeDock.module.css";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { BoltIcon, CheckIcon, CloseIcon, MinusIcon, PlusIcon } from "../../../Icons.tsx";
import { DisclosureButton } from "../../../kit/DisclosureButton.tsx";
import { FieldBoxInput } from "../../../kit/Field.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import type { PayCoin } from "../../../kit/icons-coin.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { KitPopoverTrigger, type KitPopoverTriggerProps } from "../../../kit/KitPopover.tsx";
import { Seg } from "../../../kit/Seg.tsx";
import { Tile } from "../../../kit/Tile.tsx";
import { useIsMac } from "../../../platform.ts";
import { useShellPrefs } from "../../../use-shell-prefs.ts";
import { customPresetAmount } from "../quick-preset.ts";
import { stepAmount } from "./blast-mode-amount.ts";
import styles from "./BlastModeBar.module.css";
import { PayLogo, TradeLight } from "./BuyMode.tsx";
import { newsLine, ownTradeView, tradeWords, type BuyModeNews } from "./buy-mode.ts";
import { keyShortcuts } from "./hotkeys.ts";

export type BlastModeBarProps = Readonly<{
  /** The press on a coin right now. */
  news: StoreApi<BuyModeNews>;
  /** Whether the wallet holds the coin under the mouse, null when that is not known. */
  aim: StoreApi<boolean | null>;
  /** The wallet whose trades the bar shows, "" while it is not known. */
  wallet: string;
  /** The Quick Buy setting itself: what one click spends, and the coin it pays with. */
  amount: string;
  pay: PayCoin;
  onAmount: (amount: string) => void;
  onPay: (coin: PayCoin) => void;
  /** What the trader is typing as the amount, null while nobody does. It may be no amount yet. */
  draft: string | null;
  onDraft: (draft: string | null) => void;
  /** What the wallet has of each, as shown. */
  balances: Readonly<Record<PayCoin, string>>;
  /** Opens Quick Buy Settings, as the dock's own button does. */
  presetTrigger: KitPopoverTriggerProps;
  presetKey?: string;
  onExit: () => void;
}>;

const PAY_COINS: readonly PayCoin[] = ["USDC", "SUI"];

/** Stands in the dock's place while Blast mode is on: what each mouse button does, the amount and the coin it pays with, the trades on their way, and Exit. */
export function BlastModeBar({ news, aim, wallet, amount, pay, onAmount, onPay, draft, onDraft, balances, presetTrigger, presetKey, onExit }: BlastModeBarProps) {
  const pressed = useStore(news, (now) => now);
  const trades = useOwnTrades(wallet);
  const view = pressed && !("note" in pressed.view) ? pressed.view : null;
  const held = view && { side: view.side, step: view.step, ...tradeWords(view) };
  const done = latestNews(trades.filter(({ end }) => end === "confirmed"));
  return <>
    <div aria-hidden="true" className={styles.frame} data-side={held?.side} data-step={held?.step}>
      <i className={styles.edge} />
      <i className={styles.hot} />
      {done && <i className={styles.burst} data-side={done.side} key={done.id} />}
    </div>
    <div aria-label="Blast mode" className={clsx(dock.place, styles.bar)} data-shell-dock="" data-side={held?.side} data-step={held?.step} role="group">
      <span aria-hidden="true" className={styles.skin}>{done && <i className={styles.flash} data-side={done.side} key={done.id} />}</span>
      <span className={styles.who}><span className={styles.bolt}><BoltIcon /></span><b>Blast mode</b></span>
      <span className={styles.acts}>
        <span className={styles.act} title="Left click buys">
          <Mouse button="left" /><span className="vh">Left click</span><b>Buy</b>
          <Amount amount={amount} holds={held?.side === "buy" ? held.figure : undefined} draft={draft} onAmount={onAmount} onDraft={onDraft} pay={pay} presetKey={presetKey} presetTrigger={presetTrigger} />
          <PaySwitch balances={balances} done={done} onPay={onPay} pay={pay} />
        </span>
        <SellHint aim={aim} says={held?.side === "sell" ? held.verb : "Sell 25%"} />
        <span className={styles.hold} data-waits={trades.length ? "" : undefined} title="Hold for more">
          <b>Hold</b><span className="vh">for more</span><span aria-hidden="true" className={styles.steps}><i /><i /><i /><i /></span>
        </span>
      </span>
      <span className={styles.end}>
        <Trades trades={trades} />
        <KitButton aria-keyshortcuts="Escape" className={styles.exit} hotkey="Esc" onClick={onExit} size="sm">Exit</KitButton>
      </span>
      <Said news={pressed} trade={latestNews(trades)} />
    </div>
  </>;
}

function Said({ news, trade }: Readonly<{ news: BuyModeNews; trade: OwnTrade | undefined }>) {
  const { amountsHidden } = useShellPrefs();
  const now = news ?? (trade && { symbol: trade.symbol, view: ownTradeView(trade, amountsHidden) });
  return <span className="vh" role="status">{now && newsLine(now)}</span>;
}

/** The mouse with the button to press in pink. */
function Mouse({ button }: Readonly<{ button: "left" | "right" }>) {
  return <svg aria-hidden="true" className={styles.mouse} height={34} viewBox="0 0 24 34" width={24}>
    <rect className={styles.body} height="32.5" rx="11.25" width="22.5" x=".75" y=".75" />
    <path data-on={button === "left" ? "" : undefined} d="M11.4 3.02A9 9 0 0 0 3 12v2.1A1.4 1.4 0 0 0 4.4 15.5H10a1.4 1.4 0 0 0 1.4-1.4z" />
    <path data-on={button === "right" ? "" : undefined} d="M12.6 3.02A9 9 0 0 1 21 12v2.1a1.4 1.4 0 0 1-1.4 1.4H14a1.4 1.4 0 0 1-1.4-1.4z" />
    <rect className={styles.wheel} height="6" rx="1.8" width="3.6" x="10.2" y="6.8" />
  </svg>;
}

type AmountProps = Pick<BlastModeBarProps, "amount" | "pay" | "draft" | "onDraft" | "onAmount" | "presetTrigger" | "presetKey"> & Readonly<{
  /** What the press being held would spend. */
  holds: string | undefined;
}>;

/** What one click spends. Every amount typed here is saved at once, so a click always spends what the bar shows. */
function Amount({ amount, pay, holds, draft, onDraft, onAmount, presetTrigger, presetKey }: AmountProps) {
  const typed = draft === null ? amount : customPresetAmount(draft);
  const blank = typed === null;
  const type = (text: string) => {
    onDraft(text);
    const next = customPresetAmount(text);
    if (next !== null) onAmount(next);
  };
  const move = (way: "less" | "more") => {
    const next = stepAmount(pay, amount, way);
    if (next === null) return;
    onDraft(null);
    onAmount(next);
  };
  // The setting can change elsewhere: words that no longer say it are not shown.
  const own = blank || typed === amount ? draft : null;
  const shown = holds ?? own ?? amount;
  return <span className={styles.field}>
    <IconButton aria-label="Less" className={styles.round} disabled={stepAmount(pay, amount, "less") === null} onClick={() => move("less")} size="xs" steps><MinusIcon /></IconButton>
    <label className={styles.amount} data-blank={blank ? "" : undefined}>
      <PayLogo coin={pay} />
      <span className={styles.number} data-text={shown}>
        <FieldBoxInput aria-invalid={blank || undefined} aria-label={`${pay} per click`} autoComplete="off" enterKeyHint="done" inputMode="decimal" maxLength={16} value={shown}
          {...decimalFieldProps(type, { locked: holds !== undefined })}
          onBlur={() => onDraft(null)}
          onKeyDown={(event) => { if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur(); }} />
      </span>
    </label>
    <IconButton aria-label="More" className={styles.round} disabled={stepAmount(pay, amount, "more") === null} onClick={() => move("more")} size="xs" steps><PlusIcon /></IconButton>
    <KitPopoverTrigger {...presetTrigger} aria-keyshortcuts={presetKey && keyShortcuts(presetKey)} data-guide-preset=""
      render={<DisclosureButton aria-label="Quick Buy Settings" className={clsx(styles.round, styles.settings)} iconOnly size="sm" />} />
  </span>;
}

/** The coin a buy pays with, and a sale pays out in. Both balances are there: a press on the other one changes it. */
function PaySwitch({ pay, balances, done, onPay }: Pick<BlastModeBarProps, "pay" | "balances" | "onPay"> & Readonly<{ done: OwnTrade | undefined }>) {
  // A buy paid it, a sale brought it in.
  const moved = done?.side === "sell" ? done.into : done && tradeWords({ text: done.money ?? done.amount }).pay;
  return <Seg aria-label="Buy with, sell to" className={styles.pays} fit onValueChange={onPay} size="sm" value={pay}
    items={PAY_COINS.map((coin) => ({
      value: coin,
      "aria-label": `Pay with ${coin}. You have ${balances[coin]}`,
      className: "num",
      icon: <PayLogo coin={coin} />,
      // It answers a trade that is done: less after a buy, more after a sale.
      label: <span className={styles.balance} data-balance={coin} data-turn={moved === coin ? done?.side : undefined} key={moved === coin ? done?.id : ""}>{balances[coin]}</span>,
    }))} />;
}

/** Under the mouse a coin the wallet does not hold has nothing to sell, and the bar says so before a click does. */
function SellHint({ aim, says }: Readonly<{ aim: StoreApi<boolean | null>; says: string }>) {
  const none = useStore(aim, (held) => held === false);
  const mac = useIsMac();
  return <span className={styles.act} data-none={none ? "" : undefined} data-sell="" title={mac ? "Right click sells: two fingers, or Control + click" : "Right click sells"}>
    <Mouse button="right" /><span className="vh">Right click</span>
    <span className={styles.two}><b>{says}</b><span aria-hidden={!none}>None to sell</span></span>
  </span>;
}

/** The trades on their way, each as its coin's picture with a light running round it, then a check or a cross. */
function Trades({ trades }: Readonly<{ trades: readonly OwnTrade[] }>) {
  const shown = trades.length > 3 ? trades.slice(-2) : trades;
  return <span aria-hidden="true" className={styles.trades}>
    {trades.length > shown.length && <b>+{trades.length - shown.length}</b>}
    {shown.map(({ id, side, end, coin, symbol, iconUrl }) => <span className={styles.trade} data-end={end ?? "wait"} data-side={side} key={id}>
      <Tile className={styles.picture} decorative face src={iconUrl} symbol={symbol} toneKey={coin} />
      {end ? <i className={styles.closed} /> : <TradeLight />}
      {end && <span className={styles.mark}>{end === "confirmed" ? <CheckIcon /> : <CloseIcon />}</span>}
    </span>)}
  </span>;
}
