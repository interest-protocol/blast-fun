"use client";

import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { Button } from "@base-ui/react/button";
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";

import { AmountField, AmountOutput, FieldBox, FieldBoxInput } from "../../../kit/Field.tsx";
import { CoinCaretIcon, FlipArrowIcon, SearchIcon } from "../../../kit/icons.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { Spinner } from "../../../kit/Spinner.tsx";
import { ArrivedCheck, BackChevron, OutArrow, RefundArrow, RouteBolt, RouteClock } from "./bridge-icons.tsx";

/** The fields' ids, as the board names them: the host focuses them after a pick or an unready press. */
export const BRIDGE_FIELD = { query: "ws-br-q", amount: "ws-br-amt", line: "ws-br-line", details: "ws-br-det" } as const;

/** Focuses one of the Bridge fields once it is on screen. */
export function focusBridgeField(field: "query" | "amount") {
  requestAnimationFrame(() => document.getElementById(BRIDGE_FIELD[field])?.focus());
}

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
  key: string;
  tile: BridgeTile;
  /** "Solana → Sui". */
  route: string;
  /** `done` reads green; anything else pink. */
  state: "done" | "move" | "refund";
  /** "+74.2 SUI" or "On the way · 0:21". */
  text: string;
  label: string;
}>;

export type BridgeFormStep = Readonly<{
  step: "form";
  pay: Readonly<{
    coin: BridgeCoin;
    /** "From USDC on Base. Change". */
    label: string;
    /** "Balance 450 " (the board's trailing space before Max), or "". */
    balance: string;
    max: boolean;
    amount: string;
    invalid: boolean;
    /** "≈ $450.00". */
    usd: string;
    /** "MetaMask · 0x71C7…976F", "Blast wallet" or "". */
    wallet: string;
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
  }>;
  flip: Readonly<{ label: string; off: boolean; turned: boolean }>;
  /** Mayan's route and arrival time once quoting starts. */
  route: Readonly<{ name: string; eta: string }> | null;
  line: Readonly<{ text: string; err: boolean }>;
  action: Readonly<{ label: string; off: boolean; busy: boolean }>;
  cancel: boolean;
  /** The rate and, when open, its rows. */
  details: Readonly<{ rate: string; open: boolean; minimum: string; fee: string; slippage: string; /** Where the money goes if it fails; null when the route states none. */ refund: string | null }> | null;
  recent: readonly BridgeRecentRow[];
}>;

export type BridgeStatusStep = Readonly<{
  step: "status";
  /** `move` spins, `done` checks, `refund` shows the refund ring. */
  state: "move" | "done" | "refund";
  title: string;
  sub: string;
  /** 0–1. */
  progress: number;
  steps: readonly Readonly<{ key: string; label: string; value: string; state: "done" | "now" | "next" | "off" }>[];
  href: string;
  /** Sent, Got, Fee and Took once arrived. */
  receipt: Readonly<{ sent: string; got: string; fee: string; took: string }> | null;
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
  onPress: () => void;
  onCancel: () => void;
  onDetails: () => void;
  onRecent: (key: string) => void;
  onStatusButton: () => void;
}>;

/**
 * The wallet's Bridge tab (Main.dc.html, `wsBr` inside `#ws-panel`): the coin and chain picker,
 * the wallet list, the From and To form with Mayan's route, and a bridge on its way or arrived.
 * Its children sit straight in the panel, as the board draws them.
 */
export function BridgeView({ view, on }: Readonly<{ view: BridgePanelView; on: BridgeViewActions }>) {
  return (
    <>
      {view.step === "pick" ? <PickStep on={on} view={view} /> : null}
      {view.step === "wallets" ? <WalletsStep on={on} view={view} /> : null}
      {view.step === "form" ? <FormStep on={on} view={view} /> : null}
      {view.step === "status" ? <StatusStep on={on} view={view} /> : null}
      <span className="vh" role="status">{view.announce}</span>
    </>
  );
}

function StepHead({ title, onBack }: Readonly<{ title: string; onBack: () => void }>) {
  return (
    <div className="ws-pkh">
      <Button aria-label="Back" className="k-x ws-bk" onClick={onBack}><BackChevron /></Button>
      <p className="ws-pkt">{title}</p>
    </div>
  );
}

function PickStep({ view, on }: Readonly<{ view: BridgePickStep; on: BridgeViewActions }>) {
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
            <Button aria-checked={chain.on} className="ws-cht" key={chain.key} onClick={() => on.onChain(chain.key)} role="radio">
              {chain.logo ? (
                /* eslint-disable-next-line @next/next/no-img-element -- local chain mark */
                <img alt="" height={16} src={chain.logo} width={16} />
              ) : <BrandTile hidden tile={chain.tile} />}
              <span>{chain.name}</span>
            </Button>
          ))}
        </div>
      ) : null}
      {view.search ? (
        <FieldBox className="ws-sr" element="div" size="md">
          <SearchIcon />
          <FieldBoxInput aria-label="Search coins" autoComplete="off" id={BRIDGE_FIELD.query} onChange={(event) => on.onQuery(event.target.value)}
            onKeyDown={onKeyDown} placeholder={view.search.placeholder} spellCheck={false} type="search" value={view.search.query} />
        </FieldBox>
      ) : null}
      <ul aria-label={view.listLabel} className="ws-cl">
        {view.rows.map((row) => (
          <li key={row.key}>
            <Button aria-current={row.current} aria-label={row.label} className="ws-cr" onClick={() => on.onPick(row.key)}>
              <CoinMark coin={row.coin} size={32} />
              <span className="ws-crn"><b>{row.coin.symbol}</b><span>{row.name}</span></span>
              <span className="num ws-crv"><b>{row.usd}</b><span>{row.amount}</span></span>
            </Button>
          </li>
        ))}
      </ul>
      {view.none ? <p className="ws-note">{view.none}</p> : null}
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
            <Button aria-busy={row.busy} className="ws-cr" onClick={() => on.onWallet(row.key)}>
              <span className="ws-ic"><BrandTile tile={row.tile} /></span>
              <span className="ws-crn"><b>{row.name}</b><span>{row.sub}</span></span>
              <span className="ws-crv"><Spinner weight="thin" /></span>
            </Button>
          </li>
        ))}
      </ul>
      <p className="ws-note">{view.note}</p>
    </>
  );
}

function FormStep({ view, on }: Readonly<{ view: BridgeFormStep; on: BridgeViewActions }>) {
  const { pay, get, flip, action, details } = view;
  const flipRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    flipRef.current?.style.setProperty("--r", flip.turned ? "180deg" : "0deg");
  }, [flip.turned]);
  return (
    <>
      <AmountField
        aria-describedby={BRIDGE_FIELD.line}
        aria-invalid={pay.invalid}
        id={BRIDGE_FIELD.amount}
        label="From"
        {...decimalFieldProps(on.onAmount, { locked: pay.locked })}
        readOnly={pay.locked}
        sub={<><span>{pay.usd}</span><span className="num">{pay.wallet}</span></>}
        top={(
          <span className="num ws-bl">
            {pay.balance}
            {pay.max ? <Button className="ws-lk" onClick={on.onMax}>Max</Button> : null}
          </span>
        )}
        trailing={<CoinButton coin={pay.coin} label={pay.label} onClick={on.onPickPay} />}
        value={pay.amount}
      />
      <div className="sw-flipw">
        <Button aria-disabled={flip.off} aria-label={flip.label} className="sw-flip" onClick={() => { if (!flip.off) on.onFlip(); }} ref={flipRef}>
          <FlipArrowIcon />
        </Button>
      </div>
      <AmountOutput
        className="ws-get"
        fit
        key={`${get.coin.symbol}@${get.coin.chain}`}
        label="To"
        sub={<><span>{get.usd}</span><span className="num">{get.wallet}</span></>}
        top={<span className="num" />}
        trailing={<CoinButton coin={get.coin} label={get.label} onClick={on.onPickGet} />}
        value={get.amount}
        zero={get.zero}
      />
      {view.route ? (
        <div aria-live="polite" className="ws-rt">
          <span className="ws-rtn"><RouteBolt />{view.route.name}</span>
          <span className="num ws-rte"><RouteClock />{view.route.eta}</span>
        </div>
      ) : null}
      <p aria-live="polite" className="ws-line" data-err={view.line.err} id={BRIDGE_FIELD.line}>{view.line.text}</p>
      <div className="ws-go">
        <KitButton aria-disabled={action.off} onClick={on.onPress} size="xl" status={action.busy ? "busy" : "idle"} variant="primary">
          <span className="num">{action.label}</span>
        </KitButton>
        {view.cancel ? <KitButton className="swap" onClick={on.onCancel} size="xl">Cancel</KitButton> : null}
      </div>
      {details ? (
        <>
          <Button aria-controls={BRIDGE_FIELD.details} aria-expanded={details.open} className="ws-dt" onClick={on.onDetails}>
            <span className="num">{details.rate}</span>
            <span className="ws-dtl">Details<CoinCaretIcon /></span>
          </Button>
          {details.open ? (
            <dl className="ws-rows ws-q" id={BRIDGE_FIELD.details}>
              <div><dt>At least</dt><dd className="num">{details.minimum}</dd></div>
              <div><dt>Fee</dt><dd className="num">{details.fee}</dd></div>
              <div><dt>Slippage</dt><dd>{details.slippage}</dd></div>
              {details.refund ? <div><dt>If it fails</dt><dd>{details.refund}</dd></div> : null}
            </dl>
          ) : null}
        </>
      ) : null}
      {view.recent.length ? (
        <div className="ws-rc">
          <p className="ws-k">Recent</p>
          <ul aria-label="Recent bridges">
            {view.recent.map((row) => (
              <li key={row.key}>
                <Button aria-label={row.label} className="ws-rcr" onClick={() => on.onRecent(row.key)}>
                  <span className="ws-rcp"><BrandTile hidden tile={row.tile} /><span>{row.route}</span></span>
                  <span className="num ws-rcs" data-s={row.state}>{row.text}</span>
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}

function StatusStep({ view, on }: Readonly<{ view: BridgeStatusStep; on: BridgeViewActions }>) {
  const bar = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    bar.current?.style.setProperty("transform", `scaleX(${view.progress})`);
  }, [view.progress]);
  return (
    <>
      <div className="ws-st" data-s={view.state}>
        <div className="ws-sth">
          {view.state === "done" ? <ArrivedCheck /> : null}
          {view.state === "move" ? <span aria-hidden="true" className="ws-ring"><Spinner weight="thin" /></span> : null}
          {view.state === "refund" ? <span aria-hidden="true" className="ws-ring ref"><RefundArrow /></span> : null}
          <div>
            <p className="ws-stt">{view.title}</p>
            <p className="ws-sts num" data-up={view.state === "done"}>{view.sub}</p>
          </div>
        </div>
        <div aria-hidden="true" className="ws-bar"><span ref={bar} /></div>
        <ol className="ws-steps">
          {view.steps.map((item) => (
            <li data-s={item.state} key={item.key}>
              <span aria-hidden="true" className="ws-dot" />
              <span className="ws-sl">{item.label}</span>
              <span className="num ws-sv">{item.value}</span>
            </li>
          ))}
        </ol>
        <a className="ws-lk ws-ex" href={view.href} rel="noopener noreferrer" target="_blank">View on Mayan<OutArrow /></a>
      </div>
      {view.receipt ? (
        <dl className="ws-rows ws-q">
          <div><dt>Sent</dt><dd className="num">{view.receipt.sent}</dd></div>
          <div><dt>Got</dt><dd className="num" data-g="true">{view.receipt.got}</dd></div>
          <div><dt>Fee</dt><dd className="num">{view.receipt.fee}</dd></div>
          <div><dt>Took</dt><dd className="num">{view.receipt.took}</dd></div>
        </dl>
      ) : null}
      <div className="ws-go">
        <KitButton onClick={on.onStatusButton} size="xl" variant="primary"><span>{view.button}</span></KitButton>
      </div>
    </>
  );
}

function CoinButton({ coin, label, onClick }: Readonly<{ coin: BridgeCoin; label: string; onClick: () => void }>) {
  return (
    <KitButton aria-haspopup="dialog" aria-label={label} className="k-coin sw-cb ws-tk" onClick={onClick}>
      <CoinMark coin={coin} size={28} />
      <span className="ws-tkn"><b>{coin.symbol}</b><span>{coin.chain}</span></span>
      <CoinCaretIcon />
    </KitButton>
  );
}

/** The coin's logo or letter tile, with its chain's badge (`ws-ic`). A logo that fails falls back to the tile. */
function CoinMark({ coin, size }: Readonly<{ coin: BridgeCoin; size: 28 | 32 }>) {
  const img = useRef<HTMLImageElement>(null);
  const fallback = useRef<HTMLSpanElement>(null);
  return (
    <span className="ws-ic">
      {coin.img ? (
        <>
          {/* A token list logo can be on any HTTPS host; the place's rule sizes it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img alt="" height={size} onError={() => { img.current?.setAttribute("hidden", ""); fallback.current?.removeAttribute("hidden"); }}
            ref={img} referrerPolicy="no-referrer" src={coin.img} width={size} />
          <BrandTile hidden spanRef={fallback} start="hidden" tile={coin.tile} />
        </>
      ) : <BrandTile tile={coin.tile} />}
      {/* The coin's accessible label already includes the network. */}
      {/* eslint-disable-next-line @next/next/no-img-element -- local chain mark */}
      <img alt="" className="ws-bdg" height={16} key={coin.chainLogo} onError={(event) => { event.currentTarget.hidden = true; }}
        src={coin.chainLogo} width={16} />
    </span>
  );
}

/** A letter tile on brand colours; the colours go on through the CSSOM, never an inline style. */
function BrandTile({ tile, hidden = false, start, spanRef }: Readonly<{
  tile: BridgeTile;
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
    <span aria-hidden={hidden || undefined} className="k-tile" hidden={start === "hidden"} ref={ref}>
      {tile.letter}
    </span>
  );
}
