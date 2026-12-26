"use client";

import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { uiSlots } from "#web/components/blast-ui/control-classes.ts";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import clsx from "clsx";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";

import { AmountField, AmountOutput, FieldBox, FieldBoxInput } from "../../../kit/Field.tsx";
import { DiagnosticText } from "../../../DiagnosticText.tsx";
import { DisclosureButton } from "../../../kit/DisclosureButton.tsx";
import { AlertCircleIcon, BridgeIcon, CheckIcon, ClockIcon, CoinCaretIcon, ExternalIcon, RefundIcon, SearchIcon } from "../../../Icons.tsx";
import dock from "../../../kit/window-dock.module.css";
import { FlipButton } from "../../../kit/IconButton.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { MainAction, type MainActionProps } from "../../../kit/MainAction.tsx";
import { Spinner } from "../../../kit/Spinner.tsx";
import { CopyAddress } from "../../../CopyAddress.tsx";
import { BackButton } from "../../../PageBack.tsx";
import { SkeletonText } from "../../../Skeleton.tsx";
import { EASE_DRAWER, EASE_IN_OUT, T3 } from "../../../motion-tokens.ts";
import { reducedMotion, useSlideIn } from "../../../use-slide-in.ts";
import { OwnAmount, useShellPrefs } from "../../../use-shell-prefs.ts";
import { BRIDGE_UNIT_LOGO } from "./bridge-brands.ts";
import { BRIDGE_FIELD, focusBridgeField } from "./bridge-fields.ts";
import { shortBridgeAmount } from "./bridge-amount.ts";
import styles from "./BridgeView.module.css";

/** A chain's or coin's letter on its brand colours (the board's inline `--k-tile-bg` and `--k-tile-fg`). */
export type BridgeTile = Readonly<{ letter: string; bg: string; fg: string }>;

/** A coin on a chain: its logo or letter tile, with the chain's badge. */
export type BridgeCoin = Readonly<{
  symbol: string;
  /** The chain's name under the symbol on the coin button ("Base", "Sui"). */
  chain: string;
  img: string | null;
  /** Drawn when there is no logo, or the logo fails. */
  tile: BridgeTile;
  chainLogo: string;
}>;

export type BridgeChainOption = Readonly<{ key: string; name: string; logo?: string; tile: BridgeTile; on: boolean }>;

export type BridgePickRow = Readonly<{
  key: string;
  coin: BridgeCoin;
  name: string;
  /** What you hold in USD, or "". */
  usd: string;
  /** "0.42 ETH", or "". */
  amount: string;
  /** "ETH on Base, 0.42 held". */
  label: string;
  current: boolean;
}>;

export type BridgePickStep = Readonly<{
  step: "pick";
  /** "From", "To", "Get on Sui" or "Send from Blast". */
  title: string;
  /** The other chain's tiles, on its side only; `more` opens the rest. */
  chains: Readonly<{ options: readonly BridgeChainOption[] }> | null;
  search: Readonly<{ query: string; placeholder: string }> | null;
  /** "Coins on Base". */
  listLabel: string;
  rows: readonly BridgePickRow[];
  /** "No coin matches on Base. Try the ticker." */
  none: string | null;
}>;

export type BridgeWalletRow = Readonly<{ key: string; name: string; tile: BridgeTile; sub: string; busy: boolean }>;

export type BridgeWalletsStep = Readonly<{
  step: "wallets";
  /** "Connect Base wallet". */
  title: string;
  rows: readonly BridgeWalletRow[];
  note: string;
}>;

export type BridgeRecentRow = Readonly<{
  /** Explorer tickers alone do not identify a token contract. */
  unverifiedSymbols?: boolean;
  key: string;
  logo: string | null;
  /** "Solana → Sui". */
  route: string;
  /** `done` reads green, `unknown` muted; anything else pink. */
  state: "done" | "move" | "refund" | "unknown";
  /** "+74.2 SUI" or "On the way · 0:21". */
  text: string;
  /** Its status is still being read: a skeleton stands in the text's place. */
  waiting?: boolean;
  label: string;
}>;

export type BridgeMainAction = Pick<MainActionProps, "verb" | "block" | "waiting" | "working" | "onPress" | "asPressed" | "terms">;

export type BridgeFormStep = Readonly<{
  step: "form";
  pay: Readonly<{
    coin: BridgeCoin;
    /** "From USDC on Base. Change". */
    label: string;
    /** "450", or "". */
    balance: string;
    max: boolean;
    amount: string;
    invalid: boolean;
    /** "≈ $450.00". */
    usd: string;
    /** "MetaMask · 0x71C7…976F", "Blast wallet" or "". */
    wallet: string;
    /** The full address behind that line, where there is one: the line copies it. */
    walletAddress?: string | null;
    /** No typing while a wallet is asked. */
    locked: boolean;
  }>;
  get: Readonly<{
    coin: BridgeCoin;
    label: string;
    /** The quoted amount, "…" while asking, "0" with none. */
    amount: string;
    /** Muted: no quote yet. */
    zero: boolean;
    usd: string;
    wallet: string;
    /** The full address behind that line, where there is one: the line copies it. */
    walletAddress?: string | null;
  }>;
  flip: Readonly<{ label: string; off: boolean }>;
  /** No other coin or chain while a wallet is asked: it was asked for these. */
  coinsLocked: boolean;
  /** Mayan's route and arrival time once quoting starts. */
  route: Readonly<{ name: string; eta: string }> | null;
  /** Nothing typed yet, so the places under the fields are not opened and `line` stands under the button. */
  bare: boolean;
  /** A rate is on its way: the facts rows stand in their places, waiting for their figures. */
  quoting: boolean;
  /**
   * Whether this direction states a fee of its own. Inbound does; outbound's fees are already taken
   * out of the minimum, so it has none to show. It comes from the direction rather than from the
   * quote so that the rows waiting for a first rate are the same rows that land.
   */
  fees: boolean;
  /** `href`: the Solana transaction the line speaks of. */
  line: Readonly<{ text: string; err: boolean; href?: string }>;
  /** The main button, which also says why it is off. */
  action: BridgeMainAction;
  cancel: boolean;
  /** The rate and, when open, its rows. */
  details: Readonly<{ rate: string; open: boolean; minimum: string; /** True where a fee set at redemption can still move the figure, so it is not a floor. */ mayChange: boolean; fee: string; slippage: string; /** Where the money goes if it fails; null when the route states none. */ refund: string | null }> | null;
  recent: readonly BridgeRecentRow[];
}>;

export type BridgeStatusStep = Readonly<{
  /** Explorer tickers alone do not identify a token contract. */
  unverifiedSymbols?: boolean;
  step: "status";
  /** `move` spins, `done` checks, `refund` shows the refund ring, `unknown` a warning. */
  state: "move" | "done" | "refund" | "unknown";
  title: string;
  /** Its status is still being read: a skeleton stands in the title's place. */
  waiting?: boolean;
  sub: string;
  /** 0–1. */
  progress: number;
  route: Readonly<{
    wallets?: Readonly<Record<"from" | "to", Readonly<{ text: string; address: string }>>>;
    from: string; to: string; fromLogo: string | null; toLogo: string | null; sent: string; got: string;
  }>;
  href: string;
  /** Each "" while it is not known. */
  receipt: Readonly<{ fee: string; took: string }> | null;
  button: string;
}>;

/** The Bridge tab's one step and what the polite status reads out. */
export type BridgePanelView = (BridgePickStep | BridgeWalletsStep | BridgeFormStep | BridgeStatusStep) & Readonly<{ announce: string }>;

export type BridgeViewActions = Readonly<{
  onBack: () => void;
  onChain: (key: string) => void;
  onQuery: (query: string) => void;
  onPick: (key: string) => void;
  onWallet: (key: string) => void;
  onAmount: (text: string) => void;
  onMax: () => void;
  onPickPay: () => void;
  onPickGet: () => void;
  onFlip: () => void;
  onCancel: () => void;
  onDetails: () => void;
  onRecent: (key: string) => void;
  onStatusButton: () => void;
}>;

/** The picker and wallets open over the form and go back to it; so does a bridge's status. */
const DEPTH: Readonly<Record<BridgePanelView["step"], number>> = { form: 0, pick: 1, wallets: 1, status: 1 };

/**
 * The wallet's Bridge tab (Main.dc.html, `wsBr` inside `#ws-panel`): the coin and chain picker,
 * the wallet list, the From and To form with Mayan's route, and a bridge on its way or arrived.
 * A step slides in over the one before it and takes the focus with it.
 *
 * `flippedRef` outlives this view for a host that mounts a new one per direction, so the flip still plays.
 */
export function BridgeView({ view, on, flippedRef }: Readonly<{ view: BridgePanelView; on: BridgeViewActions; flippedRef?: RefObject<boolean> }>) {
  const stepRef = useRef<HTMLDivElement>(null);
  const ownFlipRef = useRef(false);
  useSlideIn(stepRef, DEPTH[view.step]);
  useStepFocus(stepRef, view.step);
  const markFlip = useFlip(stepRef, flippedRef ?? ownFlipRef, view.step === "form" ? view.flip.label : "");
  const acts: BridgeViewActions = { ...on, onFlip: () => { markFlip(); on.onFlip(); } };
  return (
    <>
      <div className={styles.step} data-ws-step={view.step} ref={stepRef}>
        {view.step === "pick" ? <PickStep on={on} view={view} /> : null}
        {view.step === "wallets" ? <WalletsStep on={on} view={view} /> : null}
        {view.step === "form" ? <FormStep on={acts} view={view} /> : null}
        {view.step === "status" ? <StatusStep key={view.href} on={on} view={view} /> : null}
      </div>
      <span className="vh" role="status">{view.announce}</span>
    </>
  );
}

/** A picker opens on its picked row (or its first); going back returns to the button that opened it. */
function useStepFocus(rootRef: RefObject<HTMLElement | null>, step: BridgePanelView["step"]) {
  const lastRef = useRef(step);
  const openerRef = useRef<string | null>(null);
  useEffect(() => {
    const note = (event: FocusEvent) => {
      const button = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-ws-opens]") : null;
      if (button) openerRef.current = button.dataset.wsOpens ?? null;
    };
    const element = rootRef.current;
    element?.addEventListener("focusin", note);
    return () => element?.removeEventListener("focusin", note);
  }, [rootRef]);
  useLayoutEffect(() => {
    const before = lastRef.current;
    lastRef.current = step;
    if (before === step) return;
    const picking = step === "pick" || step === "wallets";
    const root = rootRef.current;
    // A selector list takes the first match in the document, not the first selector, so the coin you are
    // on is asked for alone; only a list that does not hold it starts at the top.
    const landing = picking
      ? (root?.querySelector<HTMLElement>(".ws-cr[aria-current=true]") ?? root?.querySelector<HTMLElement>(".ws-cr"))
      : step === "form" && openerRef.current
        ? root?.querySelector<HTMLElement>(`[data-ws-opens="${openerRef.current}"]`)
        : null;
    landing?.focus({ preventScroll: true });
    // Focusing never scrolls: that is what kept Chrome from dragging the drawer sideways toward an
    // off-screen tab. A picked coin far down its list would then be focused out of sight, so the row
    // asks for itself, by the least the list can move and without touching the sideways position.
    if (picking) landing?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [rootRef, step]);
}

/** Returns what a press calls first. The flip, once the other direction is drawn: the two coins trade places and the arrow drops through, still pointing down. */
function useFlip(rootRef: RefObject<HTMLElement | null>, flippedRef: RefObject<boolean>, direction: string) {
  useLayoutEffect(() => {
    const step = rootRef.current;
    if (!direction || !flippedRef.current || !step) return;
    flippedRef.current = false;
    const button = step.querySelector<HTMLElement>(".sw-flip");
    button?.focus({ preventScroll: true });
    if (!button || reducedMotion() || typeof button.animate !== "function") return;
    button.querySelector("svg")?.animate(
      [
        { transform: "none", opacity: 1 },
        { transform: "translateY(0.5rem)", opacity: 0, offset: 0.45 },
        { transform: "translateY(-0.5rem)", opacity: 0, offset: 0.46 },
        { transform: "none", opacity: 1 },
      ],
      { duration: T3, easing: EASE_IN_OUT },
    );
    step.querySelectorAll(".k-amt-row").forEach((row, index) => {
      row.animate([{ transform: `translateY(${index === 0 ? "1rem" : "-1rem"})`, opacity: 0 }, { transform: "none", opacity: 1 }], { duration: T3, easing: EASE_DRAWER });
    });
  }, [rootRef, flippedRef, direction]);
  return () => { flippedRef.current = true; };
}

function StepHead({ title, onBack }: Readonly<{ title: string; onBack: () => void }>) {
  return (
    <div className="ws-pkh">
      <BackButton className={styles.back} onClick={onBack} />
      <p className="ws-pkt">{title}</p>
    </div>
  );
}

function PickStep({ view, on }: Readonly<{ view: BridgePickStep; on: BridgeViewActions }>) {
  const { amountsHidden } = useShellPrefs();
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || !view.rows[0]) return;
    event.preventDefault();
    on.onPick(view.rows[0].key);
  };
  return (
    <>
      <StepHead onBack={on.onBack} title={view.title} />
      {view.chains ? (
        <div aria-label="Chain" className="ws-chg" role="radiogroup">
          {view.chains.options.map((chain) => (
            <BoardAction surface="walletChain" aria-checked={chain.on} key={chain.key} onClick={() => on.onChain(chain.key)} role="radio">
              {chain.logo ? (
                /* eslint-disable-next-line @next/next/no-img-element -- local chain mark */
                <img alt="" height={16} src={chain.logo} width={16} />
              ) : <BrandTile hidden tile={chain.tile} />}
              <span>{chain.name}</span>
            </BoardAction>
          ))}
        </div>
      ) : null}
      {view.search ? (
        <FieldBox className={kitSlots.walletSearch} element="div" size="md" surface="toolbar">
          <SearchIcon />
          <FieldBoxInput aria-label="Search coins" autoComplete="off" id={BRIDGE_FIELD.query} onChange={(event) => on.onQuery(event.target.value)}
            onKeyDown={onKeyDown} placeholder={view.search.placeholder} spellCheck={false} type="search" value={view.search.query} />
        </FieldBox>
      ) : null}
      <ul aria-label={view.listLabel} className="ws-cl">
        {view.rows.map((row) => {
          const amount = row.amount && amountsHidden ? HIDDEN_AMOUNT : row.amount;
          return <li key={row.key}>
            <BoardAction surface="walletChoice" aria-current={row.current} aria-label={amount ? `${row.label}, ${amount} held` : row.label} onClick={() => on.onPick(row.key)}>
              <CoinMark coin={row.coin} size={32} />
              <span className="ws-crn"><b>{row.coin.symbol}</b><span>{row.name}</span></span>
              <span className="num ws-crv">
                {row.usd ? <b>{row.usd}</b> : null}
                {amount ? <span className={row.usd ? undefined : styles.amount}>{amount}</span> : null}
              </span>
            </BoardAction>
          </li>;
        })}
      </ul>
      {view.none ? <EmptyState compact icon={<SearchIcon />} role="status" title={view.none}
        action={view.search?.query.trim() && <KitButton onClick={() => { on.onQuery(""); focusBridgeField("query"); }} size="lg">Clear search</KitButton>} /> : null}
    </>
  );
}

function WalletsStep({ view, on }: Readonly<{ view: BridgeWalletsStep; on: BridgeViewActions }>) {
  return (
    <>
      <StepHead onBack={on.onBack} title={view.title} />
      <ul aria-label="Wallets" className="ws-cl">
        {view.rows.map((row) => (
          <li key={row.key}>
            <BoardAction surface="walletChoice" aria-busy={row.busy} onClick={() => on.onWallet(row.key)}>
              <span className="ws-ic"><BrandTile tile={row.tile} /></span>
              <span className="ws-crn"><b>{row.name}</b><span>{row.sub}</span></span>
              <span className="ws-crv"><Spinner weight="thin" /></span>
            </BoardAction>
          </li>
        ))}
      </ul>
      <p className="ws-note">{view.note}</p>
    </>
  );
}

function FormStep({ view, on }: Readonly<{ view: BridgeFormStep; on: BridgeViewActions }>) {
  const { pay, get, flip, coinsLocked, action, details, line } = view;
  const [editing, setEditing] = useState(false);
  const compact = shortBridgeAmount(pay.amount);
  const display = editing || pay.invalid ? pay.amount : compact;
  const output = shortBridgeAmount(get.amount);
  const shortened = display !== pay.amount;
  return (
    <>
      <AmountField
        // Without a line the button names what is wrong.
        aria-describedby={line.text ? BRIDGE_FIELD.line : (pay.invalid && BRIDGE_FIELD.action) || undefined}
        onFocus={() => setEditing(true)}
        onBlur={() => setEditing(false)}
        title={shortened ? pay.amount : undefined}
        aria-invalid={pay.invalid}
        id={BRIDGE_FIELD.amount}
        label={shortened ? "From ≈" : "From"}
        {...decimalFieldProps(on.onAmount, { locked: pay.locked })}
        readOnly={pay.locked}
        sub={<><span>{pay.usd}</span><WalletLine address={pay.walletAddress} text={pay.wallet} /></>}
        top={(
          <span className="num ws-bl">
            {pay.balance ? <span className={styles.held}>Balance <b><OwnAmount text={pay.balance} /></b></span> : null}
            {pay.max ? <BoardAction surface="walletLink" onClick={on.onMax}>Max</BoardAction> : null}
          </span>
        )}
        trailing={<CoinButton coin={pay.coin} label={pay.label} off={coinsLocked} opens="pay" onClick={on.onPickPay} />}
        value={display}
      />
      <FlipButton label={flip.label} off={flip.off} onFlip={on.onFlip} />
      <AmountOutput
        className={kitSlots.walletReceive}
        fit
        key={`${get.coin.symbol}@${get.coin.chain}`}
        label="To"
        sub={<><span>{get.usd}</span><WalletLine address={get.walletAddress} text={get.wallet} /></>}
        top={<span className="num" />}
        trailing={<CoinButton coin={get.coin} label={get.label} off={coinsLocked} opens="get" onClick={on.onPickGet} />}
        value={output}
        zero={get.zero}
      />
      <QuoteFacts view={view} />
      {/*
        * Directly above the button: the worst case and what it costs, as two rows a trader reads at a
        * glance, plus a sentence when something needs explaining. The rows stay whenever there is a
        * quote, so the terms of the trade are never only behind a press.
        */}
      <div className={clsx("ws-go", dock.dock, styles.go)} data-ws-dock="">
        <MainAction {...action} aria-describedby={line.text ? BRIDGE_FIELD.line : undefined} id={BRIDGE_FIELD.action} />
        {view.cancel ? <KitButton className={kitSlots.swapAction} onClick={on.onCancel} size="xl">Cancel</KitButton> : null}
      </div>
      {/* This row holds its place on the form step like the ones above the button, so Recent stays put.
          Until something is typed it says what went wrong while the panel opened: the button stays. */}
      <div className={styles.rate}>
        <div aria-live="polite">{view.bare ? <FormLine line={line} /> : null}</div>
        {details ? (
          <DisclosureButton rate={amountIcons(details.rate, pay.coin)} aria-controls={BRIDGE_FIELD.details} aria-expanded={details.open} onClick={on.onDetails}>
            Details
          </DisclosureButton>
        ) : null}
      </div>
      {/* Opening the details is the trader's own press, so this is the one thing under here that grows. */}
      <QuoteDetails view={view} />
      {view.recent.length ? (
        <div className="ws-rc">
          <p className="ws-k">Recent</p>
          <ul aria-label="Recent bridges">
            {view.recent.map((row) => (
              <li key={row.key}>
                <BoardAction surface="walletRecent" aria-label={row.label} onClick={() => on.onRecent(row.key)}>
                  <span className="ws-rcp"><ChainLogo src={row.logo} /><span>{row.route}</span></span>
                  <span className="num ws-rcs" data-s={row.state}>
                    {row.waiting ? <SkeletonText>{row.text}</SkeletonText> : row.unverifiedSymbols ? row.text : amountIcons(row.text)}
                  </span>
                </BoardAction>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}

function QuoteDetails({ view }: Readonly<{ view: BridgeFormStep }>) {
  const { pay, get, details, quoting } = view;
  if (!details?.open) return null;
  return (
    <dl className="ws-rows ws-q" id={BRIDGE_FIELD.details}>
      {shortBridgeAmount(pay.amount) !== pay.amount ? <div><dt>Exact input</dt><dd className="num">{pay.amount} {pay.coin.symbol}</dd></div> : null}
      {shortBridgeAmount(get.amount) !== get.amount ? <div><dt>Quoted output</dt><dd className="num">{get.amount} {get.coin.symbol}</dd></div> : null}
      <div><dt>Slippage</dt><dd>{quoting ? <SkeletonText>{details.slippage}</SkeletonText> : details.slippage}</dd></div>
      {details.refund ? <div><dt>If it fails</dt><dd>{quoting ? <SkeletonText>{details.refund}</SkeletonText> : amountIcons(details.refund)}</dd></div> : null}
    </dl>
  );
}

function ChainLogo({ src }: Readonly<{ src: string | null }>) {
  if (!src) return null;
  // eslint-disable-next-line @next/next/no-img-element -- bundled chain artwork
  return <img alt="" className={styles.network} height={20} src={src} width={20} />;
}

function StatusStep({ view, on }: Readonly<{ view: BridgeStatusStep; on: BridgeViewActions }>) {
  const { route, receipt } = view;
  const amount = (text: string) => view.unverifiedSymbols ? text.replaceAll("\u00a0", " ") : amountIcons(text);
  const bar = useRef<HTMLSpanElement>(null);
  const furthest = useRef(0);
  useLayoutEffect(() => {
    // A re-indexed start time or stale poll must not rewind the same transfer.
    furthest.current = Math.max(furthest.current, view.progress);
    bar.current?.style.setProperty("transform", `scaleX(${furthest.current})`);
  }, [view.progress]);
  return (
    <>
      <div className="ws-st" data-s={view.state}>
        <div className="ws-sth">
          {view.state === "done" ? <CheckIcon className="k-ok lg" strokeWidth={2} /> : null}
          {view.state === "move" ? <span aria-hidden="true" className="ws-ring"><Spinner weight="thin" /></span> : null}
          {view.state === "refund" ? <span aria-hidden="true" className="ws-ring ref"><RefundIcon size={20} /></span> : null}
          {view.state === "unknown" ? <span aria-hidden="true" className="ws-ring ref"><AlertCircleIcon /></span> : null}
          <div>
            <p className="ws-stt">{view.waiting ? <SkeletonText>{view.title}</SkeletonText> : view.title}</p>
            <p className="ws-sts num" data-up={view.state === "done"}>{amount(view.sub)}</p>
          </div>
        </div>
        <div aria-hidden="true" className="ws-bar"><span ref={bar} /></div>
        <div className={styles.transfer}>
          <div>
            <span><ChainLogo src={route.fromLogo} />{route.from}</span>
            <strong className="num">{amount(route.sent)}</strong>
            {route.wallets ? <WalletLine {...route.wallets.from} /> : null}
          </div>
          <span aria-hidden="true">→</span>
          <div>
            <span><ChainLogo src={route.toLogo} />{route.to}</span>
            <strong className="num" data-arrived={view.state === "done"}>{amount(route.got)}</strong>
            {route.wallets ? <WalletLine {...route.wallets.to} /> : null}
          </div>
        </div>
        <dl className="ws-rows">
          {receipt?.fee ? <div><dt>Estimated fee</dt><dd className="num">{amount(receipt.fee)}</dd></div> : null}
          {/* The time lands with the arrival: its line is there before, so the button under it stays. */}
          {receipt?.took ? <div><dt>Took</dt><dd className="num">{receipt.took}</dd></div> : <div aria-hidden="true"><dt>{"\u00a0"}</dt><dd /></div>}
        </dl>
        <a className="ws-lk ws-ex" href={view.href} rel="noopener noreferrer" target="_blank">View on Mayan<ExternalIcon size={14} /></a>
      </div>
      <div className={clsx("ws-go", dock.dock, styles.go)} data-ws-dock="">
        <KitButton onClick={on.onStatusButton} size="xl" variant="primary"><span>{view.button}</span></KitButton>
      </div>
    </>
  );
}

function CoinButton({ coin, label, off, opens, onClick }: Readonly<{ coin: BridgeCoin; label: string; off: boolean; opens: "pay" | "get"; onClick: () => void }>) {
  return (
    <KitButton aria-disabled={off} aria-haspopup="dialog" aria-label={label} className={kitSlots.walletCoin} data-ws-opens={opens} onClick={onClick}>
      <CoinMark coin={coin} size={28} />
      <span className="ws-tkn"><b>{coin.symbol}</b><span>{coin.chain}</span></span>
      <CoinCaretIcon />
    </KitButton>
  );
}

/**
 * The wallet under a field. Where we hold the address it is the shared copy control, so the whole line
 * copies the exact wallet; where we do not ("Blast wallet", before one is linked) it stays plain words.
 */
function WalletLine({ text, address }: Readonly<{ text: string; address?: string | null }>) {
  if (!text || !address) return <span className="num">{text}</span>;
  return <CopyAddress className={uiSlots.number} copyLabel="Copy the wallet address" inline name={text} value={address} />;
}

/** The coin's logo or letter tile, with its chain's badge (`ws-ic`). A logo that fails falls back to the tile. */
/**
 * What the trader is about to agree to, directly above the button: the route, the worst case, the fee
 * and anything that needs saying.
 *
 * The form opens without this room (`bare`): holding 130 px for an empty form left the button floating
 * (Jose, 2026-12-11). It never depends on what is still loading, such as the account or a remembered
 * wallet, or a read that failed, so nothing moves while the panel opens (Jose, 2026-12-23). The trader's first amount opens
 * the room once, and from then on both slots are held in either direction: a rate on its way, a quote,
 * a flip, a cleared amount, a short balance, a moved rate or a wallet that said no moves nothing.
 */
function QuoteFacts({ view }: Readonly<{ view: BridgeFormStep }>) {
  const { action, details, line, route } = view;
  /*
   * The rows are the terms of a trade the trader can make, so they stay through a moved rate or a
   * wallet that said no, where a press still commits to them, and while the wallet asks. They go
   * when the button says a reason: a worst case for a trade that cannot be made would only mislead,
   * and the line, with its code, needs the room.
   */
  const terms = (details !== null || view.quoting) && !action.block;
  return (
    <div className={styles.facts} data-open={!view.bare}>
      <div>
        <div aria-live="polite" className={clsx("ws-rt", styles.route)}>
          {route ? (
            <>
              <span className="ws-rtn"><BridgeIcon size={16} />{route.name}</span>
              {route.eta ? <span className="num ws-rte"><ClockIcon size={14} strokeWidth={2} />{route.eta}</span> : null}
            </>
          ) : null}
        </div>
        <div aria-live="polite" className={styles.line}>
          {terms ? <FactRows details={details} fees={view.fees} pay={view.pay.coin} quoting={view.quoting} /> : null}
          {view.bare ? null : <FormLine line={line} />}
        </div>
      </div>
    </div>
  );
}

function FormLine({ line }: Pick<BridgeFormStep, "line">) {
  if (!line.text) return null;
  return (
    <p className="ws-line" data-err={line.err} id={BRIDGE_FIELD.line}>
      <DiagnosticText message={line.text} />
      {line.href ? <> <a className="ws-lk" href={line.href} rel="noopener noreferrer" target="_blank">View on Solana</a></> : null}
    </p>
  );
}

/** The two figures, or their places while the rate is still coming. */
function FactRows({ details, fees, pay, quoting }: Readonly<{ pay: BridgeCoin; details: BridgeFormStep["details"]; fees: boolean; quoting: boolean }>) {
  /* A rate in flight makes the figures on screen the previous amount's, so they wait rather than lie. */
  const shown = quoting ? null : details;
  return (
    <dl aria-label={shown ? undefined : "Getting the rate"} className="ws-rows" role={shown ? undefined : "status"}>
      <div>
        {/* Only a route that cannot be re-priced at redemption gets to promise a floor. The two
            predicates that decide it are the same ones V1 uses, so the label cannot drift from the
            figure. V1 words the floor case "Minimum received"; this keeps the shorter label Jose
            approved for a key/value row and changes only the case where it would be untrue. */}
        <dt>{shown?.mayChange ? "Estimated after fees" : "At least"}</dt>
        <dd className="num">{shown ? amountIcons(shown.minimum) : <SkeletonText>0.000 SUI</SkeletonText>}</dd>
      </div>
      {/* Outbound states no fee of its own: Mayan's fees are already taken out of the minimum above,
          so the row would be a dash in every outbound state. It is left out rather than shown empty,
          and because the slot above the button is reserved, leaving it out moves nothing. */}
      {fees ? (
        <div>
          <dt>Fee</dt>
          <dd className="num">{shown ? amountIcons(shown.fee, pay) : <SkeletonText>$0.00</SkeletonText>}</dd>
        </div>
      ) : null}
    </dl>
  );
}

/** Only replace units attached to figures. A chain name or a wallet name stays text. */
function amountIcons(text: string, pay?: BridgeCoin) {
  return text.split(/(\d[ \u00a0])([A-Z]+)(?=\s|$)/).map((part, index) => {
    if (index % 3 !== 2) return part;
    const src = BRIDGE_UNIT_LOGO.get(part);
    // A catalog token sharing a ticker with a built-in asset may be a different coin.
    if (!src || (pay?.symbol === part && pay.img !== src)) return part;
    return <AmountIcon key={part + index} src={src} symbol={part} />;
  });
}

function AmountIcon({ src, symbol }: Readonly<{ src: string; symbol: string }>) {
  const [failed, setFailed] = useState(false);
  if (failed) return symbol;
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- bundled token artwork */}
      <img alt="" aria-hidden="true" className={styles.rowCoin} height={16} onError={() => setFailed(true)} src={src} title={symbol} width={16} />
      <span className="vh">{symbol}</span>
    </>
  );
}

function CoinMark({ coin, size }: Readonly<{ coin: BridgeCoin; size: 28 | 32 }>) {
  const img = useRef<HTMLImageElement>(null);
  const fallback = useRef<HTMLSpanElement>(null);
  /* The chain mark that would not load, so a coin on another chain still tries its own. */
  const [badgeOff, setBadgeOff] = useState<string | null>(null);
  const badge = badgeOff !== coin.chainLogo;
  /* The cutout belongs to the badge: with no badge over it, a cut coin only looks bitten. */
  const mark = badge ? styles.mark : undefined;
  return (
    <span className="ws-ic">
      {coin.img ? (
        <>
          {/* A token list logo can be on any HTTPS host; the place's rule sizes it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img alt="" className={mark} height={size} onError={() => { img.current?.setAttribute("hidden", ""); fallback.current?.removeAttribute("hidden"); }}
            ref={img} referrerPolicy="no-referrer" src={coin.img} width={size} />
          <BrandTile className={mark} hidden spanRef={fallback} start="hidden" tile={coin.tile} />
        </>
      ) : <BrandTile className={mark} tile={coin.tile} />}
      {/* The coin's accessible label already includes the network. */}
      {/* It stays in the tree while it is hidden: the phone sheet's `:has(>.ws-bdg)` rules size the coin. */}
      {/* eslint-disable-next-line @next/next/no-img-element -- local chain mark */}
      <img alt="" className="ws-bdg" height={16} hidden={!badge} key={coin.chainLogo} onError={() => setBadgeOff(coin.chainLogo)}
        src={coin.chainLogo} width={16} />
    </span>
  );
}

/** A letter tile on brand colours; the colours go on through the CSSOM, never an inline style. */
function BrandTile({ tile, className, hidden = false, start, spanRef }: Readonly<{
  tile: BridgeTile;
  /** The badge's cutout, while a badge is showing. */
  className?: string;
  /** Decorative beside its name. */
  hidden?: boolean;
  /** `hidden`: kept for a logo that may fail. */
  start?: "hidden";
  spanRef?: React.RefObject<HTMLSpanElement | null>;
}>): ReactNode {
  const own = useRef<HTMLSpanElement>(null);
  const ref = spanRef ?? own;
  useLayoutEffect(() => {
    ref.current?.style.setProperty("--k-tile-bg", tile.bg);
    ref.current?.style.setProperty("--k-tile-fg", tile.fg);
  }, [ref, tile.bg, tile.fg]);
  return (
    <span aria-hidden={hidden || undefined} className={clsx("k-tile", className)} hidden={start === "hidden"} ref={ref}>
      {tile.letter}
    </span>
  );
}
