"use client";

import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { uiSlots } from "#web/components/blast-ui/control-classes.ts";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { useRef } from "react";

import { guardDoubleTap } from "../../../kit/double-tap.ts";
import { AmountField, FieldBox, FieldBoxInput, Presets } from "../../../kit/Field.tsx";
import { CheckIcon, CoinCaretIcon, SearchIcon, WalletIcon } from "../../../Icons.tsx";
import { PAY_COIN_ICON, type PayCoin } from "../../../kit/icons-coin.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { MainAction, type MainActionProps } from "../../../kit/MainAction.tsx";
import { CopyAddress } from "../../../CopyAddress.tsx";
import { TransactionButton } from "../../../TransactionLink.tsx";
import { PasteChip } from "../../../kit/PasteChip.tsx";
import { VerifiedMark } from "../../../kit/Tag.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import dock from "../../../kit/window-dock.module.css";
import { ActionGlyph } from "./wallet-icons.tsx";
import styles from "./WalletWithdraw.module.css";

/** The fields' ids, as the board names them: the host focuses them after a pick, a change or a press on what is missing. */
const WITHDRAW_FIELD = { query: "ws-wd-q", amount: "ws-wd-amt", to: "ws-wd-to" } as const;
/** What describes a field: the line of what is sent, or the button's reason while the field is wrong. */
const LINE_ID = "ws-wd-line";
const ACTION_ID = "ws-wd-go";

/** Focuses one of the Withdraw fields once it is on screen. */
export function focusWithdrawField(field: keyof typeof WITHDRAW_FIELD) {
  requestAnimationFrame(() => document.getElementById(WITHDRAW_FIELD[field])?.focus());
}

/** A coin's mark: SUI and USDC draw their local logo; any other coin its tile (logo or letter on a tint). */
export type WalletCoinMark = Readonly<{
  symbol: string;
  pay: PayCoin | null;
  src: string | null;
  toneKey: string;
  tone?: TileTone;
}>;

export type WalletWithdrawRow = Readonly<{
  key: string;
  mark: WalletCoinMark;
  name: string;
  /** The check the coin wears; `aria` says it. */
  verified?: boolean;
  verifiedCommunity?: boolean;
  /** "$4,298.42", or "" without a price. */
  usd: string;
  /** "29.04M AUG". */
  amount: string;
  /** "AUG, 29.04M, worth $4,298.42. Withdraw". */
  aria: string;
}>;

export type WithdrawPreset = 25 | 50 | 75 | 100;
const PRESETS = [25, 50, 75, 100].map((n) => ({ value: String(n) as `${WithdrawPreset}`, label: n === 100 ? "Max" : `${n}%` }));

export type WalletWithdrawView =
  | Readonly<{
      step: "list";
      query: string;
      onQuery: (text: string) => void;
      /** Null while the wallet loads. */
      rows: readonly WalletWithdrawRow[] | null;
      onPick: (key: string) => void;
      /** Under the list: no match, or nothing to withdraw yet. */
      note: string | null;
    }>
  | Readonly<{
      step: "form";
      mark: WalletCoinMark;
      /** "Available 140.1 SUI". */
      available: string;
      amount: string;
      onAmount: (text: string) => void;
      amountBad: boolean;
      /** "≈ $6.40". */
      usd: string;
      preset: WithdrawPreset | null;
      onPreset: (preset: WithdrawPreset) => void;
      to: string;
      onTo: (text: string) => void;
      toBad: boolean;
      /** Who pays the network fee. */
      fee: "sponsored" | "wallet";
      /** What Withdraw sends and the whole address it goes to, or why the last send failed. */
      line: Readonly<{ text: string; address: string | null; err: boolean }>;
      /** The button: "Withdraw 2 SUI", why it cannot yet, or the send under way, which holds the form still. */
      action: Pick<MainActionProps, "verb" | "block" | "waiting" | "working" | "onPress" | "terms">;
      /** Sent and not confirmed yet: the form holds still, and the button only asks after it. */
      checking?: boolean;
      /** The 3 s before the send: Undo shows. */
      counting: boolean;
      onUndo: () => void;
      onChange: () => void;
      announce: string;
    }>
  | Readonly<{
      step: "done";
      /** "2 SUI to pal.sui". */
      sub: string;
      /** "2 SUI · $6.40". */
      amount: string;
      to: string;
      fee: "sponsored" | "wallet";
      /** The transaction that sent it. */
      digest: string;
      onDone: () => void;
      announce: string;
    }>;

function Mark({ mark, size }: Readonly<{ mark: WalletCoinMark; size: 28 | 32 }>) {
  return (
    <span className="ws-ic">
      {mark.pay ? (
        // eslint-disable-next-line @next/next/no-img-element -- a local coin mark, as the board draws it
        <img alt="" height={size} src={PAY_COIN_ICON[mark.pay]} width={size} />
      ) : (
        <Tile src={mark.src} symbol={mark.symbol} tone={mark.tone} toneKey={mark.toneKey} />
      )}
    </span>
  );
}

function FeeRow({ fee }: Readonly<{ fee: "sponsored" | "wallet" }>) {
  return (
    <div>
      <dt>Network fee</dt>
      {fee === "sponsored" ? <dd>Paid by Blast</dd> : <dd>Paid in SUI</dd>}
    </div>
  );
}

/**
 * The wallet's Withdraw tab (Main.dc.html `#ws-panel` when Withdraw is picked): pick a coin you hold,
 * then the amount with Max and presets, where it goes (0x address or name.sui), the 3 s Undo and Sent.
 */
/** The wallet a withdrawal leaves from: its name for the line, its address for the copy. */
export type WithdrawFrom = Readonly<{ name: string; address: string }>;

export function WalletWithdraw({ view, from, onDeposit }: Readonly<{ view: WalletWithdrawView; /** The wallet it leaves from, where nothing else on screen names it. */ from?: WithdrawFrom; /** An empty wallet's way forward: the Deposit page. */ onDeposit?: () => void }>) {
  const announcement = view.step === "list" ? (view.rows === null ? "Loading your coins" : "") : view.announce;
  return (
    <>
      {view.step === "list" ? <WithdrawList onDeposit={onDeposit} view={view} /> : view.step === "form" ? <WithdrawForm from={from} view={view} /> : <WithdrawDone view={view} />}
      <span className="vh" role="status">{announcement}</span>
    </>
  );
}

function WithdrawList({ view, onDeposit }: Readonly<{ view: Extract<WalletWithdrawView, { step: "list" }>; onDeposit?: () => void }>) {
  const results = useRef<HTMLDivElement>(null);
  return (
    <>
      <FieldBox className={kitSlots.walletSearch} element="div" size="md" surface="toolbar">
        <SearchIcon />
        <FieldBoxInput
          aria-label="Search your coins"
          autoComplete="off"
          id={WITHDRAW_FIELD.query}
          onChange={(event) => {
            if (results.current) results.current.scrollTop = 0;
            view.onQuery(event.currentTarget.value);
          }}
          placeholder="Search coin"
          spellCheck={false}
          type="search"
          value={view.query}
        />
      </FieldBox>
      <div className={styles.results} data-ws-results="" ref={results}>
        {view.rows === null ? (
          <div className="k-sk-visual"><SkeletonCoins /></div>
        ) : (
          <ul aria-label="Your coins" className="ws-cl">
            {view.rows.map((row) => (
              <li key={row.key}>
                <BoardAction surface="walletChoice" aria-label={row.aria} onClick={() => view.onPick(row.key)}>
                  <Mark mark={row.mark} size={32} />
                  <span className="ws-crn"><b>{row.mark.symbol}{row.verified || row.verifiedCommunity ? <> <VerifiedMark labelled={false} /></> : null}</b><span>{row.name}</span></span>
                  <span className="num ws-crv"><b>{row.usd}</b><span>{row.amount}</span></span>
                </BoardAction>
              </li>
            ))}
          </ul>
        )}
        {view.note ? <EmptyState compact icon={view.query.trim() ? <SearchIcon /> : <WalletIcon />} role="status" title={view.note}
          action={view.query.trim() ? <KitButton onClick={() => { view.onQuery(""); focusWithdrawField("query"); }} size="lg">Clear search</KitButton>
            : onDeposit && <KitButton icon={<ActionGlyph tab="deposit" />} onClick={onDeposit} size="lg">Deposit</KitButton>} /> : null}
      </div>
    </>
  );
}

/**
 * The coin list before it arrives. Each bar sits in `.ws-cr`'s own flex row, so a stand-in row is
 * the same 56px as a real one and the coins land where the bars stood instead of pushing the panel
 * down. The list carries the breathing, so three rows are one animation.
 */
function SkeletonCoins({ count = 3 }: Readonly<{ count?: number }>) {
  return (
    <ul aria-busy="true" aria-label="Your coins" className="ws-cl k-sk-list">
      {Array.from({ length: count }, (_, index) => (
        <li aria-hidden="true" key={index}>
          <span className="ws-cr">
            <span className="k-sk k-sk-tile sm" />
            <span className="ws-crn"><span className="k-sk k-sk-l1" /></span>
            <span className="ws-crv"><span className="k-sk k-sk-fig" /></span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function WithdrawForm({ view, from }: Readonly<{ view: Extract<WalletWithdrawView, { step: "form" }>; from?: WithdrawFrom }>) {
  // While it counts, sends or waits to be confirmed, the amount, coin and address hold still.
  const held = view.checking === true || Boolean(view.action.working);
  const to = useRef<HTMLInputElement>(null);
  return (
    <>
      <AmountField
        aria-describedby={view.amountBad ? ACTION_ID : LINE_ID}
        aria-invalid={view.amountBad}
        id={WITHDRAW_FIELD.amount}
        label="Send"
        {...decimalFieldProps(view.onAmount, { locked: held })}
        readOnly={held}
        // What they set, not what they are: a share of the coin you hold.
        sub={<><span>{view.usd}</span><Presets
          aria-label="Send a share of your balance"
          disabled={held}
          onPick={(value) => view.onPreset(Number(value) as WithdrawPreset)}
          options={PRESETS}
          surface="toolbar"
          value={view.preset === null ? undefined : (String(view.preset) as `${WithdrawPreset}`)}
        /></>}
        top={<span className="num">{view.available}</span>}
        trailing={
          <KitButton aria-disabled={held || undefined} aria-label={`${view.mark.symbol}. Change coin`} className={kitSlots.walletCoin} onClick={view.onChange}>
            <Mark mark={view.mark} size={28} />
            <span className="ws-tkn"><b>{view.mark.symbol}</b></span>
            <CoinCaretIcon />
          </KitButton>
        }
        value={view.amount}
      />
      {from ? <CopyAddress className={clsx(uiSlots.number, styles.from)} copyLabel="Copy the sending wallet address" inline label="From" name={from.name} value={from.address} /> : null}
      <FieldBox className={clsx(kitSlots.walletRecipient, styles.to)} element="div">
        <FieldBoxInput
          aria-describedby={view.toBad ? ACTION_ID : LINE_ID}
          aria-invalid={view.toBad}
          aria-label="To address or name.sui"
          autoComplete="off"
          id={WITHDRAW_FIELD.to}
          // React holds `onChange` back for the same text, and the same name pasted again must be looked up again.
          onInput={(event) => view.onTo(event.currentTarget.value)}
          placeholder="To: 0x… or name.sui"
          readOnly={held}
          ref={to}
          spellCheck={false}
          value={view.to}
        />
        <PasteChip disabled={held} target={to} value={view.to} />
      </FieldBox>
      <dl className="ws-rows">
        <FeeRow fee={view.fee} />
        <div><dt>Arrives</dt><dd>In seconds</dd></div>
      </dl>
      <div className={clsx(dock.dock, styles.send)} data-ws-dock="">
        <p aria-live="polite" className={clsx("ws-line", styles.line)} data-err={view.line.err ? "true" : "false"} id={LINE_ID}>
          {view.line.text}
          {/* A phone's field cuts an address and a name hides it, so the whole one is read here, beside the button. */}
          {view.line.address === null ? null : <><span className={styles.address}>{view.line.address}</span>Transfers can’t be reversed.</>}
        </p>
        <div className="ws-go">
          <MainAction {...view.action} id={ACTION_ID} />
          {view.counting ? <KitButton className={kitSlots.swapAction} onClick={(event) => { guardDoubleTap(event); view.onUndo(); }} size="xl">Undo</KitButton> : null}
        </div>
      </div>
    </>
  );
}

function WithdrawDone({ view }: Readonly<{ view: Extract<WalletWithdrawView, { step: "done" }> }>) {
  return (
    <>
      <div className="ws-dn">
        <CheckIcon className="k-ok lg" strokeWidth={2} />
        <p className="ws-stt">Sent</p>
        <p className="ws-sts num">{view.sub}</p>
      </div>
      <dl className="ws-rows ws-q">
        <div><dt>Amount</dt><dd className="num">{view.amount}</dd></div>
        <div><dt>To</dt><dd className="num">{view.to}</dd></div>
        <FeeRow fee={view.fee} />
      </dl>
      <div className={clsx("ws-go", styles.sent)}>
        <TransactionButton digest={view.digest} />
        <KitButton onClick={view.onDone} size="xl" variant="primary">Done</KitButton>
      </div>
    </>
  );
}
