import type { AllowlistProof } from "@interest-protocol/blast-sdk/presale";

import type { CommitFacts } from "./commit-kit";
import { exactDecimal } from "@blast/core/web/exact-amount.ts";
import { atomsValue, qm, qs, quoteOf, readsInCoin, timeLeft, venueName, personName } from "@blast/core/web/format.ts";
import { short } from "@blast/core/lib/compact-dollars.ts";
import { everyonePhase, isCapped } from "@blast/core/modules/presale/presentation.ts";
import type { SocialWallet } from "@blast/core/web/contracts/coins.ts";
import type { FeedItem } from "@blast/core/web/contracts/items.ts";
import { SOCIAL_ENTRY_ID_PATTERN } from "@blast/core/web/contracts/viewer-state.ts";
import type { PresalePhase, SocialPresaleDetail, SocialPresaleViewerEntry } from "@blast/core/web/contracts/presales.ts";
import type { CommitPayCoin, CommitSale, CommitViewer } from "@blast/core/modules/social/commit/quote.ts";

import { parQuoteTypes } from "@blast/core/modules/social/contracts/create.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

/**
 * The commit and sale dialogs' view model (FEATURE-MAP §4 and §11): pure
 * functions from the reads the host already has to the values the panel needs.
 * Every number the panel works in is **whole coins of the sale's own quote
 * coin**, because that is what the chain counts the minimum, the wallet cap,
 * the raise and the allocation in. The reads give USD, so the conversion
 * happens once, here.
 */

/**
 * The part of `GET /api/social/presales/{presale_id}` the dialogs read. A full
 * `SocialPresaleDetail` is assignable to it, so the sale page can hand over
 * what it already has, and the dialog's own fetch validates exactly this and
 * nothing more — a runtime guard over the whole detail (momentum, backers,
 * theses, the activity list, the raise chart) would be a second copy of a
 * contract this ticket does not own.
 */
export type CommitSaleRead = Readonly<{
  quote_price?: SocialPresaleDetail["quote_price"];
  presale: Readonly<{
    presale_id: string;
    coin_type?: string;
    name: string;
    symbol: string;
    icon_url: string;
    phase: PresalePhase;
    venue: string;
    start_ms: number;
    end_ms: number;
    target_usd: string | null;
    raised_usd: string | null;
    fill_bps: number;
    participants: number;
    interested: number;
    multiple: string | null;
    quote_symbol: string;
    quote_type: string;
    /** R3-40: the quote's decimals and the sale's figures in quote atoms (a SUI sale reads and counts in SUI). */
    quote_decimals: number;
    target_atoms: string;
    raised_atoms: string;
    sale_token: string;
    sale_decimals: number;
    allowlisted: boolean;
    min_commitment_usd: string | null;
    wallet_cap_usd: string | null;
    min_commitment_atoms: string | null;
    wallet_cap_atoms: string | null;
  }>;
  terms: Readonly<{ eligible_uncapped_from_ms?: number; hard_cap_from_ms?: number; public_buy?: NonNullable<SocialPresaleDetail["terms"]>["public_buy"]; buyer_vesting?: NonNullable<SocialPresaleDetail["terms"]>["buyer_vesting"]; presale_price_usd: string | null; presale_price_quote: string | null; launch_price_usd?: string | null; launch_price_quote?: string | null; supply: Readonly<{ total: string }> }> | null;
  vesting: Readonly<{ start_ms: number; cliff_end_ms: number; end_ms: number }> | null;
}>;

/** A full detail is one of these: the assignment fails to compile if it drifts. */
export type DetailIsReadable = SocialPresaleDetail extends CommitSaleRead ? true : never;

const DECIMAL = /^-?(0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

/** A decimal string from a contract, or null. */
export function decimal(value: string | null | undefined): number | null {
  if (typeof value !== "string" || !DECIMAL.test(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** A quote's display symbol; its exact payment type comes from the presale. */
export function quoteCoinOf(symbol: string): CommitPayCoin | null {
  const upper = symbol.toUpperCase();
  return upper || null;
}

/** The coin type of a pay coin, for the SDK's `quoteType`. */
export const COMMIT_COIN_TYPES: Readonly<Record<CommitPayCoin, string>> = Object.freeze({
  USDC: USDC_COIN_TYPE,
  SUI: SUI_COIN_TYPE,
});

/** Atoms per whole coin of each quote coin the product holds: USDC 6, SUI 9. */
export const COMMIT_COIN_DECIMALS: Readonly<Record<CommitPayCoin, number>> = Object.freeze({ USDC: 6, SUI: 9 });

const U64 = /^(0|[1-9][0-9]*)$/;

/**
 * The viewer's allowlist leaf (`GET /api/presale/presales/{id}/proof`) as the
 * panel and the transaction need it. The route answers the wallet cap as an
 * on-chain u64, in quote atoms, so the panel's cap is scaled to whole quote
 * coins here, once, and the transaction keeps the atoms and the proof exactly
 * as the route gave them: `commit_allowlisted` verifies the leaf against the
 * sale's root, so nothing in it may be rounded. Null for a leaf that is not
 * well formed, which the host treats as an unreadable list.
 */
export function allowlistLeafOf(
  leaf: Readonly<{ index: string; wallet_cap: string; proof: readonly string[] }>,
  wallet: string,
  quoteCoin: CommitPayCoin,
  decimals: number = COMMIT_COIN_DECIMALS[quoteCoin],
): Readonly<{ cap: number; proof: AllowlistProof }> | null {
  if (!U64.test(leaf.index) || !U64.test(leaf.wallet_cap) || !Number.isInteger(decimals) || decimals < 0 || decimals > 255) return null;
  const walletCap = BigInt(leaf.wallet_cap);
  return {
    cap: atomsValue(walletCap, decimals) ?? 0,
    proof: { index: BigInt(leaf.index), wallet, walletCap, proof: [...leaf.proof] },
  };
}

/** The phase any wallet may buy in, while it takes money. */
const publicBuyOf = (detail: CommitSaleRead, nowMs: number) =>
  detail.presale.phase === "open" && nowMs < detail.presale.end_ms ? everyonePhase(detail, nowMs) : null;

function freshQuoteUsd(price: CommitSaleRead["quote_price"], nowMs: number): number | undefined {
  if (!price) return undefined;
  const age = nowMs - price.as_of_ms;
  const usd = decimal(price.usd_price);
  return 0 <= age && age <= PORTFOLIO_PRICE_MAX_AGE_MS && usd !== null && usd > 0 ? usd : undefined;
}

/**
 * The sale, in its own quote coin and exact on-chain type.
 *
 * R3-41: every figure comes from the sale's own atoms and the view's decimals
 * (R3-40), never back from its dollars. Before, a SUI sale's minimum, cap,
 * raise and price were its dollar figures divided by today's SUI price — an
 * approximation of a number the chain holds exactly, and nothing at all
 * without a price, so the minimum vanished from a SUI sale's panel whenever
 * the price row was stale. The minimum the panel compares (`Minimum is 25 SUI`)
 * is now the chain's own `min_commitment`, with or without a price.
 */
export function commitSaleOf(
  detail: CommitSaleRead,
  prices: Readonly<{ suiUsd: number | null }>,
  nowMs = Date.now(),
): CommitSale | null {
  const presale = detail.presale;
  const quoteCoin = quoteCoinOf(presale.quote_symbol);
  if (!quoteCoin) return null;
  void prices;
  const quoteUsd = freshQuoteUsd(detail.quote_price, nowMs);
  const publicBuy = publicBuyOf(detail, nowMs);
  const coins = (atoms: string | null | undefined): number | null => atomsValue(atoms, presale.quote_decimals);
  return {
    presaleId: presale.presale_id,
    name: presale.name,
    symbol: presale.symbol,
    lifecycle: presale.phase === "open" ? "open" : presale.phase,
    endMs: presale.end_ms,
    quoteCoin,
    quoteType: presale.quote_type,
    ...(quoteUsd === undefined ? {} : { quoteUsd }),
    quoteDecimals: presale.quote_decimals,
    minCommitment: publicBuy ? coins(publicBuy.min_atoms) : presale.allowlisted ? null : coins(presale.min_commitment_atoms),
    walletCap: publicBuy || presale.allowlisted ? null : coins(presale.wallet_cap_atoms),
    allowlisted: !publicBuy && presale.allowlisted,
    ...(detail.terms?.eligible_uncapped_from_ms === undefined ? {} : { eligibleUncappedFromMs: detail.terms.eligible_uncapped_from_ms }),
    ...(publicBuy ? { publicBuy: true } : {}),
    hardCapped: isCapped(detail, nowMs),
    remainingAtoms: (BigInt(presale.target_atoms) - BigInt(presale.raised_atoms)).toString(),
    raised: coins(presale.raised_atoms) ?? 0,
    target: coins(presale.target_atoms) ?? 0,
    presalePrice: decimal(detail.terms?.presale_price_quote ?? null),
  };
}

function refreshCommitQuote(facts: CommitFacts, nowMs: number): CommitFacts {
  const { sale, detail, wallet, viewer } = facts;
  if (!sale?.quoteType) return facts;
  const quoteUsd = freshQuoteUsd(detail.quote_price, nowMs);
  if (sale.quoteUsd === quoteUsd) return facts;

  const refreshedSale = { ...sale, quoteUsd };
  const walletPrice = walletCoin(wallet, sale.quoteType).usdPrice;
  return {
    ...facts,
    sale: refreshedSale,
    viewer: { ...viewer, quoteUsd: commitQuoteUsd(refreshedSale, { ...viewer, quoteUsd: walletPrice }) },
  };
}

/** Whether one read of a sale is older than another. Nothing leaves an open sale, so the smaller raise is the older one. */
export function isOlderRead(read: CommitSaleRead, other: CommitSaleRead): boolean {
  const raised = ({ presale }: CommitSaleRead) => atomsValue(presale.raised_atoms, presale.quote_decimals) ?? 0;
  return raised(read) < raised(other);
}

/** A sale's read with the raise of a newer read of it. */
export function withRaise(detail: CommitSaleRead, newer: CommitSaleRead | undefined): CommitSaleRead {
  if (!newer || !isOlderRead(detail, newer)) return detail;
  const { raised_atoms, raised_usd, fill_bps, participants } = newer.presale;
  return { ...detail, presale: { ...detail.presale, raised_atoms, raised_usd, fill_bps, participants } };
}

/** The cached facts now: their price and eligibility as the hold or public window progresses, and the raise of `newer`, a later read of the sale. */
export function commitFactsAt(facts: CommitFacts, nowMs: number, newer?: CommitSaleRead): CommitFacts;
export function commitFactsAt(facts: CommitFacts | null, nowMs: number, newer?: CommitSaleRead): CommitFacts | null;
export function commitFactsAt(facts: CommitFacts | null, nowMs: number, newer?: CommitSaleRead): CommitFacts | null {
  if (!facts) return null;
  facts = refreshCommitQuote(facts, nowMs);
  const detail = withRaise(facts.detail, newer);
  if (detail !== facts.detail) facts = { ...facts, detail, sale: commitSaleOf(detail, { suiUsd: facts.viewer.suiUsd }, nowMs) };
  if (!facts.sale) return facts;
  const everyone = publicBuyOf(facts.detail, nowMs) !== null;
  if ((facts.sale.hardCapped ?? false) !== isCapped(facts.detail, nowMs) || (everyone && !facts.sale.publicBuy)) {
    facts = { ...facts, sale: commitSaleOf(facts.detail, { suiUsd: facts.viewer.suiUsd }, nowMs) };
  }
  if (!everyone || (!facts.proof && !facts.viewer.allowlist && !facts.blockers.includes("allowlist_unavailable"))) return facts;
  return {
    ...facts,
    viewer: { ...facts.viewer, allowlist: null },
    proof: null,
    blockers: facts.blockers.filter((reason) => reason !== "allowlist_unavailable"),
  };
}

/** The coin's whole-coin balance in the Blast wallet, and its USD price. */
export function walletCoin(wallet: SocialWallet | null, coinType: string): Readonly<{ amount: number; usdPrice: number | null }> {
  const coin = wallet?.coins?.find((candidate) => candidate.coin_type === coinType);
  if (!coin || coin.decimals === null) return { amount: 0, usdPrice: null };
  return { amount: atomsValue(coin.atoms, coin.decimals) ?? 0, usdPrice: decimal(coin.usd_price) };
}

/**
 * What the viewer brings. `committed` is the signing wallet’s commitment in
 * the quote coin, and `allowlist` stays null until
 * the leaf has actually been read, so the panel never claims someone is off a
 * list it has not looked at.
 */
export function commitViewerOf(input: Readonly<{
  wallet: SocialWallet | null;
  sale: CommitSale | null;
  entry: SocialPresaleViewerEntry | null | undefined;
  allowlist: Readonly<{ on: boolean; cap: number | null }> | null;
}>): CommitViewer {
  const usdc = walletCoin(input.wallet, USDC_COIN_TYPE);
  const sui = walletCoin(input.wallet, SUI_COIN_TYPE);
  const sale = input.sale;
  const quote = sale?.quoteType ? walletCoin(input.wallet, sale.quoteType) : null;
  return {
    usdc: usdc.amount,
    sui: sui.amount,
    suiUsd: sui.usdPrice,
    ...(sale && quote ? {
      quoteCoin: sale.quoteCoin,
      quoteBalance: quote.amount,
      quoteUsd: commitQuoteUsd(sale, { quoteCoin: sale.quoteCoin, quoteUsd: quote.usdPrice, suiUsd: sui.usdPrice }),
    } : {}),
    committed: sale ? ownCommitment(sale, input.entry).wallet : 0,
    allowlist: input.allowlist,
  };
}

/**
 * R3-41: what the viewer has in the sale, in its own coin from its atoms (no price needed). `wallet`: from the wallet
 * they pay with, which its limit and minimum count. `total`: from all their linked wallets, as the presale's page says it.
 */
export function ownCommitment(sale: CommitSale, entry: SocialPresaleViewerEntry | null | undefined): Readonly<{ wallet: number; total: number }> {
  const decimals = sale.quoteDecimals ?? COMMIT_COIN_DECIMALS[sale.quoteCoin];
  return {
    wallet: atomsValue(entry?.mine?.claim_wallet_commitment_atoms, decimals) ?? 0,
    total: atomsValue(entry?.mine?.commitment_atoms, decimals) ?? 0,
  };
}

/** USD per whole quote coin for both direct and swap-funded commitments. */
export function commitQuoteUsd(sale: CommitSale, viewer: Pick<CommitViewer, "quoteCoin" | "quoteUsd" | "suiUsd">): number | null {
  const quoteType = sale.quoteType ?? COMMIT_COIN_TYPES[sale.quoteCoin];
  if (parQuoteTypes().includes(quoteType)) return 1;
  const walletPrice = viewer.quoteCoin === sale.quoteCoin ? viewer.quoteUsd : null;
  return sale.quoteUsd ?? walletPrice ?? (quoteType === SUI_COIN_TYPE ? viewer.suiUsd : null);
}

/**
 * The post a sale page's URL credits (`?via=<entry_id>`, T-024), or null for
 * none or for anything that is not an entry id. Whether it credits anyone is
 * the route's call: it stores the source only if the entry is visible.
 */
export function viaEntryOf(search: string): string | null {
  const via = new URLSearchParams(search).get("via");
  return via !== null && SOCIAL_ENTRY_ID_PATTERN.test(via) ? via : null;
}

/** The dialog's accessible name, exactly as the reference labels it. */
export function commitDialogLabel(saleName: string): string {
  return `Blast into ${saleName}`;
}

/** The "Through <name>'s post" line's name: the source item's actor, when it is named and not the viewer's own. */
export function sourceThroughName(item: FeedItem | null, viewerCallsign: string | null): string | null {
  const actor = item?.actor;
  if (!actor || actor.type !== "account") return null;
  if (viewerCallsign !== null && actor.callsign === viewerCallsign) return null;
  // The reference takes the first word of the display name, and the callsign otherwise.
  return personName(actor).split(" ")[0] ?? actor.callsign;
}

/**
 * What the whole coin is worth at the backers' price, and at the price its pool opens with: in dollars for every sale
 * (Jose, 2026-12-25), both at the one price of the read. While that coin has no price both read in the coin, so the two
 * always compare.
 */
export function saleMcaps(detail: CommitSaleRead): Readonly<{ entry: string | null; launch: string | null }> {
  const { terms } = detail;
  const inCoin = { entry: coinMcap(detail, terms?.presale_price_quote), launch: coinMcap(detail, terms?.launch_price_quote) };
  const inDollars = { entry: dollarMcap(detail, terms?.presale_price_usd), launch: dollarMcap(detail, terms?.launch_price_usd) };
  const unpriced = (inCoin.entry !== null && inDollars.entry === null) || (inCoin.launch !== null && inDollars.launch === null);
  return unpriced ? inCoin : inDollars;
}

/** A dollar price per token times the total supply, compact. */
function dollarMcap({ presale, terms }: CommitSaleRead, priceUsd: string | null | undefined): string | null {
  const price = decimal(priceUsd ?? null);
  const supply = atomsValue(terms?.supply.total ?? null, presale.sale_decimals);
  return price === null || supply === null ? null : short(price * supply);
}

/** A price per token in the sale's coin times the total supply, compact and exact from the atoms. Null for a sale in dollars. */
function coinMcap({ presale, terms }: CommitSaleRead, priceQuote: string | null | undefined): string | null {
  const quote = quoteOf(presale);
  const price = exactDecimal(priceQuote);
  const total = terms?.supply.total;
  if (!readsInCoin(quote) || price === null || !total || !U64.test(total)) return null;
  return qs({ symbol: quote.symbol, decimals: price.scale + presale.sale_decimals }, { usd: null, atoms: (price.n * BigInt(total)).toString() });
}

/**
 * The §11 line for a sale that is not taking commitments, in the reference's
 * own words per lifecycle. A `closed` sale (its end passed, the chain has not
 * settled it) has no line in the reference, which has no such phase: it gets
 * the honest one.
 */
export function saleDialogLine(detail: CommitSaleRead, nowMs: number): string {
  const sale = detail.presale;
  const target = decimal(sale.target_usd);
  const raised = decimal(sale.raised_usd);
  // R3-40: the target in the sale's own coin (`qm`): `Needs $400,000`, `Needs 100,000 SUI`.
  const needs = qm(quoteOf(sale), { usd: sale.target_usd, atoms: sale.target_atoms });
  switch (sale.phase) {
    case "pending":
      return `Needs ${needs ?? "its target"} to succeed. ${sale.interested.toLocaleString("en-US")} ${sale.interested === 1 ? "person is" : "people are"} following it.`;
    case "funded":
      return `Funded, ${target && raised ? (raised / target).toFixed(2) : "1.00"}× oversubscribed. Claims open when trading starts on ${venueName(sale.venue)}.`;
    case "trading": {
      const times = decimal(sale.multiple);
      return times === null
        ? `Trading on ${venueName(sale.venue)}.`
        : `Trading on ${venueName(sale.venue)} at ${times.toFixed(1)}× the presale price.`;
    }
    case "cancelled":
      return `${BigInt(sale.raised_atoms) < BigInt(sale.target_atoms) ? "The target was missed" : "The sale was cancelled"}, so everyone can claim a full refund.`;
    case "closed":
      return "It closed. Blast is settling it on Sui; claims open once it has.";
    default:
      return `Closes in ${timeLeft(Math.max(0, sale.end_ms - nowMs))}.`;
  }
}

