"use client";

import { use, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import type { SigningChainConfig } from "@blast/core/modules/launchpad-coin/signing-chain.ts";
import { SellAllFor } from "#web/components/blast-ui/blocks/home/portfolio/SellAll.tsx";
import { SellAllForm, type SellAllFormProps, type SellAllLine } from "#web/components/blast-ui/blocks/home/portfolio/SellAllForm.tsx";
import { quickPayCoin } from "#web/components/blast-ui/coin-brand.ts";
import { headerAmount } from "#web/components/blast-ui/header-figures.ts";
import type { ActionBlock } from "#web/components/blast-ui/kit/MainAction.tsx";
import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { dismissToast } from "#web/components/blast-ui/toast-actions.ts";
import { CurveTradeSetupContext } from "#web/components/launchpad/trade/curve-trade-context.ts";
import { useLaunchpadChain } from "#web/components/launchpad/trade/use-launchpad-chain.ts";

import { useTradeKit } from "../../feed-ui/shell-bridge";
import { useCaptureViewerScope } from "../../SignInGate";
import { sellAllCoins, type KeptReason, type SaleStop } from "../../trade/sell-all-send.ts";
import { impactText, impactTone } from "../../trades/trade-quote-view.ts";
import type { QuickPay } from "../app-home-model";
import { sheetDollars } from "../desktop/desktop-home-model";
import type { CurveChain } from "./sell-all-estimate.ts";
import { lossBps, payoutDollars, saleDollars, sellAllFigure, sellAllGroups, sellAllPicks, sellAllPlaces, sellAllRow, sellAllTotals, tickedFirst, type SellAllGroups, type SellAllRow, type SellAllSource } from "./sell-all-model.ts";
import { runSellAll, showSaleStarted } from "./sell-all-run.ts";
import { usePortfolioSales, type ManySale } from "./use-portfolio-sales.tsx";
import { useSellAllPrices } from "./use-sell-all-prices.ts";

export type SellAllPanelProps = Readonly<{
  source: SellAllSource;
  payout: QuickPay;
  /** The page is open, and not only on its way out. */
  live: boolean;
  phone: boolean;
  /** The sale under way in this wallet. */
  running: ManySale | null;
  onBack: () => void;
}> & Pick<SellAllFormProps, "onOpenCoin">;

export function SellAllPanel(props: SellAllPanelProps) {
  return <WithCurves>{(curves) => <Panel {...props} curves={curves} />}</WithCurves>;
}

/** The button's figure, from the same prices as the list, so the list opens with them already in. It asks once: a portfolio can stay open for hours. */
export function SellAllFigure({ source }: Pick<SellAllPanelProps, "source">) {
  return <WithCurves>{(curves) => <Figure curves={curves} source={source} />}</WithCurves>;
}

function Figure({ source, curves }: Pick<SellAllPanelProps, "source"> & Readonly<{ curves: CurveChain | null }>) {
  const { payout } = source;
  const coins = source.coins.filter(tickedFirst);
  const value = sellAllFigure({ coins, payout, ...useSellAllPrices({ source: { ...source, coins }, payout, curves, live: true, shownOn: "button" }) });
  return value === null ? null : <SellAllFor value={value} />;
}

type CurvesChild = Readonly<{ children: (curves: CurveChain | null) => ReactNode }>;

/** Curve coins are priced on the curve itself, where this deployment can read it. */
function WithCurves({ children }: CurvesChild) {
  const curves = use(CurveTradeSetupContext)?.availability;
  return curves?.status === "available" ? <ReadCurves config={curves.config}>{children}</ReadCurves> : children(null);
}

function ReadCurves({ config, children }: CurvesChild & Readonly<{ config: SigningChainConfig }>) {
  return children(useLaunchpadChain(config));
}

/** Past it the list is drawn with what is known, and a late price fills its row. */
const ORDER_WITHIN_MS = 4_000;

function useOrderIsLate(): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), ORDER_WITHIN_MS);
    return () => clearTimeout(timer);
  }, []);
  return late;
}

/** What the trader set, and what the last sale left behind. */
type Choices = Readonly<{
  picks: ReadonlyMap<string, boolean>;
  refused: ReadonlyMap<string, KeptReason>;
  stopped: SaleStop | null;
  /** They have ticked, unticked or pressed Sell since the page opened. A coin a sale keeps gives up its tick, not this. */
  chose: boolean;
}>;
const NO_CHOICES: Choices = { picks: new Map(), refused: new Map(), stopped: null, chose: false };

/**
 * A coin's tick once the list stands. `waits`: nobody knew its value yet, so it stays unticked until its first price is
 * judged. `judged`: a price ticked it. `off`: only the trader ticks it now, whatever its price does.
 */
type Stand = "waits" | "judged" | "off";

/** Where a row stands now. `chose`: the trader has begun to choose, so a coin that waits is theirs to tick. */
function standOf({ picked, estimate, unknown }: SellAllRow, stand: Stand | undefined, chose: boolean): Stand | undefined {
  if (stand === "off" || (stand === "waits" && chose)) return "off";
  if (unknown) return stand === "judged" || chose ? "off" : "waits";
  if (!estimate) return stand;
  return picked ? "judged" : "off";
}

/** The coins with their prices and ticks, in places that hold while prices move: no row leaves from under a finger. */
function useRows({ source, payout, curves, live, running, choices }: Pick<SellAllPanelProps, "source" | "payout" | "live" | "running"> & Readonly<{ curves: CurveChain | null; choices: Choices }>) {
  const { estimates, payoutUsd, late: rateLate, askAgain } = useSellAllPrices({ source, payout, curves, live: live && running === null, shownOn: "list" });
  const [order, setOrder] = useState<SellAllGroups | null>(null);
  const [stands, setStands] = useState<ReadonlyMap<string, Stand>>(() => new Map());
  const late = useOrderIsLate();
  // What the sale leaves out counts no more, so the figures are what the wallet is asked to sign.
  const left = running?.step?.kept;
  const inSale = running && new Set(running.coins.filter((coinType) => !left?.has(coinType)));
  const sold = new Set(order?.sold);
  const untouched = (coinType: string) => {
    const stand = stands.get(coinType);
    return stand === "off" || (stand === "waits" && !estimates.has(coinType)) ? false : undefined;
  };
  const rows = source.coins.map((coin) => sellAllRow(coin, {
    estimate: estimates.get(coin.coinType),
    pick: inSale ? inSale.has(coin.coinType) : choices.picks.get(coin.coinType) ?? untouched(coin.coinType),
    refused: left?.get(coin.coinType) ?? choices.refused.get(coin.coinType),
    sold: sold.has(coin.coinType) || undefined,
  }));
  const read = rows.every(({ picked, estimate }) => picked === null || estimate !== undefined);
  if (order === null && rows.length > 0 && (read || late || running !== null)) setOrder(sellAllGroups(rows));
  const [hasSold, setHasSold] = useState(false);
  if (running && !hasSold) setHasSold(true);
  // For as long as the page is open: a coin that comes after a sale is the trader's to tick too.
  const chose = choices.chose || hasSold;
  const moved = order === null ? [] : rows.flatMap((row): (readonly [string, Stand])[] => {
    const { coinType } = row.coin;
    const now = stands.get(coinType);
    // A sale has begun, here or before this page opened: what it left out is the trader's to tick, and the rest was judged.
    const next = inSale ? (now === "waits" ? "off" : now ?? (inSale.has(coinType) ? "judged" : "off")) : standOf(row, now, chose);
    return next && next !== now ? [[coinType, next]] : [];
  });
  if (moved.length > 0) setStands(new Map([...stands, ...moved]));
  return { rows, places: sellAllPlaces(rows, order), ordered: order !== null || rows.length === 0, payoutUsd, rateLate, askAgain };
}

/** How often `value` has changed. */
function useChanges(value: string): number {
  const [seen, setSeen] = useState({ value, times: 0 });
  if (seen.value !== value) setSeen({ value, times: seen.times + 1 });
  return seen.times;
}

function Panel({ source, payout, live, phone, running, curves, onBack, onOpenCoin }: SellAllPanelProps & Readonly<{ curves: CurveChain | null }>) {
  const kit = useTradeKit();
  const queue = usePortfolioSales();
  const captureViewer = useCaptureViewerScope();
  const [choices, setChoices] = useState(NO_CHOICES);
  const { rows, places, ordered, payoutUsd, rateLate, askAgain } = useRows({ source, payout, curves, live, running, choices });
  // A sale can end after its page has closed: it then leaves the screen as it is.
  const onScreen = useRef(false);
  // The button says how the sale goes, so its message only shows once the page is away.
  const pageOpens = useEffectEvent(() => { if (running) dismissToast(running.id); });
  const pageLeaves = useEffectEvent(() => { if (running) showSaleStarted(running); });
  useLayoutEffect(() => {
    if (!live) return undefined;
    onScreen.current = true;
    pageOpens();
    return () => {
      onScreen.current = false;
      pageLeaves();
    };
  }, [live]);

  const picks = sellAllPicks(rows);
  const offers = useChanges([payout, ...rows.filter(({ picked }) => picked).map(({ coin, estimate }) => `${coin.coinType}:${coin.atoms}:${estimate?.status}`)].join());
  const ticked = rows.filter(({ picked }) => picked).length;
  const waiting = !ordered || rateLate || picks.length < ticked;
  const figures = figuresOf({ payout, payoutUsd, hidden: source.hidden });
  const line = (row: SellAllRow) => lineOf(row, figures);
  const unknown = rows.filter((row) => row.unknown);
  const unknownKeys = unknown.map(({ coin }) => coin.coinType);
  const pick = (keys: readonly string[], picked: boolean) => setChoices((now) => ({ ...now, picks: new Map([...now.picks, ...keys.map((key) => [key, picked] as const)]), stopped: null, chose: true }));

  const sell = async () => {
    if (!kit || running) return;
    setChoices((now) => ({ ...now, stopped: null, chose: true }));
    const result = await runSellAll({ sellAll: (input) => sellAllCoins(kit, input), queue, source, payout, picks, sameViewer: captureViewer() });
    if (!result) return;
    const { kept, stopped } = result;
    if (kept.size === 0 && stopped === null) {
      if (onScreen.current) onBack();
      return;
    }
    // A coin that was kept gives up its tick: the trader ticks it again at the new price.
    askAgain([...kept.keys()]);
    setChoices((now) => ({ ...now, picks: new Map([...now.picks].filter(([type]) => !kept.has(type))), refused: new Map([...now.refused, ...kept]), stopped }));
  };

  return (
    <SellAllForm
      action={{
        verb: `Sell ${ticked} ${ticked === 1 ? "coin" : "coins"}`,
        block: blockOf(rows.length, ticked), waiting: waiting || kit === null, working: running && workingWords(running),
        // Counted, so a press does nothing even if the coins changed under it and changed back.
        asPressed: true, terms: String(offers),
        onPress: () => void sell(),
      }}
      facts={factsOf(picks, waiting, figures, running?.step?.walletPays)} waiting={waiting}
      {...stoppedWords(choices.stopped)}
      kept={places.kept.map(line)} loading={!ordered} locked={running !== null} onOpenCoin={onOpenCoin} phone={phone} sold={places.sold.map(line)}
      unknown={{ keys: unknownKeys, picked: unknown.every(({ picked }) => picked), onPick: (picked) => pick(unknownKeys, picked) }}
      onPick={(key, picked) => pick([key], picked)} />
  );
}

function blockOf(coins: number, ticked: number): ActionBlock | null {
  if (coins === 0) return { reason: "No coins to sell" };
  return ticked === 0 ? { reason: "Pick a coin" } : null;
}

function workingWords({ step, coins }: ManySale): string {
  if (step?.phase !== "signing" || !step.asks) return step?.sold ? `Sold ${step.sold} of ${coins.filter((coinType) => !step.kept.has(coinType)).length}…` : "Selling…";
  return step.more || step.sale > 1 ? `Confirm sale ${step.sale} in your wallet…` : "Confirm in your wallet…";
}

/** A no in the wallet is a calm line; a failure says what went wrong. */
function stoppedWords(stopped: SaleStop | null): Readonly<{ error: string | null; notice: string | null }> {
  if (stopped?.kind === "failed") return { error: stopped.message, notice: null };
  if (stopped?.kind === "cancelled") return { error: null, notice: stopped.message };
  return { error: null, notice: stopped ? "Sent. Sui has not confirmed it yet." : null };
}

type Figures = Readonly<{
  /** "3,038 SUI". */
  coins: (atoms: bigint) => string;
  /** In dollars; null without a rate, or while balances are hidden. */
  usd: (atoms: bigint) => number | null;
  payout: QuickPay;
}>;

function figuresOf({ payout, payoutUsd, hidden }: Readonly<{ payout: QuickPay; payoutUsd: number | null; hidden: boolean }>): Figures {
  const coin = quickPayCoin(payout);
  return {
    coins: (atoms) => hidden ? HIDDEN_AMOUNT : headerAmount(atoms, coin),
    usd: (atoms) => hidden ? null : payoutDollars(atoms, payout, payoutUsd),
    payout,
  };
}

function lineOf({ coin, picked, estimate, note, href }: SellAllRow, { coins, usd }: Figures): SellAllLine {
  const priced = estimate?.status === "priced" ? estimate : null;
  const impact = priced?.impactBps ?? 0;
  const ofItsValue = priced !== null && impact === lossBps(priced.share);
  const tone = impactTone(impact);
  const worth = priced && usd(priced.out);
  const line = { key: coin.coinType, symbol: coin.symbol, name: coin.name, logo: coin.icon, verified: coin.verified, verifiedCommunity: coin.verifiedCommunity, picked, gets: priced && coins(priced.out), href, presaleId: coin.presaleId };
  if (note) return { ...line, note };
  if (tone !== "plain") return { ...line, note: `−${impactText(impact)} ${ofItsValue ? "of its value" : "price impact"}`, tone };
  return { ...line, note: worth === null ? null : sheetDollars(worth) };
}

/** What the press brings now, and the least it can bring: below that the sale does not go through. */
function factsOf(picks: Parameters<typeof sellAllTotals>[0], waiting: boolean, { coins, usd, payout }: Figures, walletPays = false): readonly FormFact[] {
  const { out, minOut } = sellAllTotals(picks);
  // USDC says its dollars itself.
  const dollars = payout === "sui" ? saleDollars(usd(out)) : null;
  return [
    { label: walletPays ? "You get, before network fees" : "You get", value: waiting ? null : `${dollars ? `${dollars} · ` : ""}${coins(out)}`, total: true },
    { label: walletPays ? "At least, before network fees" : "At least", value: waiting ? null : coins(minOut) },
  ];
}
