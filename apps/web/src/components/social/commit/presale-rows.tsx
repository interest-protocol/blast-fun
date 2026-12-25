"use client";

import { atomsText, qty, shortAddress, timeLeft } from "@blast/core/web/format.ts";
import { vestingDurationText } from "@blast/core/web/contracts/vesting.ts";
import { everyonePhase, saleMoney } from "@blast/core/modules/presale/presentation.ts";
import { capLabel, commitTerms, minimumLabel, type CommitInput, type CommitSale, type CommitTerms } from "@blast/core/modules/social/commit/quote.ts";

import { CoinAmount } from "#web/components/blast-ui/CoinAmount.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";

import { saleMcaps, type CommitSaleRead } from "./commit-view";

/*
 * What a presale promises, as rows: a name and one figure, never a sentence (Jose, 2026-12-24). The buy form and the
 * trader's own commitment draw the same ones, so a term reads the same before and after the press.
 */

/** The sale's own coin, for its mark. */
export function saleCoin({ presale }: CommitSaleRead) {
  return { key: presale.sale_token, coinType: presale.sale_token, symbol: presale.symbol, iconUrl: presale.icon_url || null };
}

/** When the tokens come. Buyer vesting starts at each buyer's own claim. Undefined: not read. */
export function unlockRows(vesting: NonNullable<CommitSaleRead["terms"]>["buyer_vesting"]): FormFact[] {
  if (vesting === undefined) return [{ label: "Tokens unlock", value: null }];
  if (vesting === null) return [{ label: "Tokens unlock", value: "At launch" }];
  const cliff = Number(vesting.cliff_ms);
  return [
    { label: "Tokens unlock", value: `Over ${vestingDurationText(Number(vesting.duration_ms))} from claim`, tone: "warn" },
    ...(cliff > 0 ? [{ label: "First tokens", value: `After ${vestingDurationText(cliff)}`, tone: "warn" as const }] : []),
  ];
}

/** How long after a buyer's own claim their coins come: "1 mo", "over 4 mo", "1 mo to 4 mo". */
export function unlockSpan({ cliff_ms, duration_ms }: NonNullable<NonNullable<CommitSaleRead["terms"]>["buyer_vesting"]>): string {
  const cliff = Number(cliff_ms), whole = Number(duration_ms);
  if (cliff >= whole) return vestingDurationText(whole);
  return cliff > 0 ? `${vestingDurationText(cliff)} to ${vestingDurationText(whole)}` : `over ${vestingDurationText(whole)}`;
}

/** Until when the money is locked and when the coins come. After the end of the sale nobody has their money yet: what did not get in comes back with the claim, after launch. The one sentence of the form on the presale's own page. */
export function moneyNote(vesting: NonNullable<CommitSaleRead["terms"]>["buyer_vesting"]): string {
  const locked = "Your money is locked until launch.";
  if (vesting === undefined) return locked;
  return `${locked} Coins come ${vesting === null ? "then" : `${unlockSpan(vesting)} after you claim`}.`;
}

const FULL_REFUND = "Full refund";
/** Only for a sale that has its target: under the amount it gets, and on the row of what is filled. */
export const CLOSED_NOW = "If it closed now";
export const TARGET_MISSED = "If target missed";

const walletRow = (label: string, wallet: string | null): FormFact[] => (wallet ? [{ label, value: shortAddress(wallet) }] : []);

/**
 * Who may buy, which wallet that was checked for, and when everyone may. A sale that never had a list has nothing to say
 * here. The rows of one that did stay when it opens to everyone and only change their words: the button is below them.
 */
function accessRows({ detail, input: { viewer: { allowlist }, nowMs }, wallet }: Readonly<{ detail: CommitSaleRead; input: CommitInput; wallet: string | null }>): FormFact[] {
  if (!detail.presale.allowlisted) return [];
  if (everyonePhase(detail, nowMs)) return [
    { label: "Who can join", value: "Anyone" },
    ...walletRow("Your wallet", wallet),
    { label: "Open to everyone", value: "Now" },
  ];
  const opensMs = detail.terms?.public_buy?.from_ms ?? 0;
  return [
    { label: "Who can join", value: allowlist?.on ? "Allowlist, you’re on it" : "Allowlist only", tone: allowlist?.on === false ? "warn" : undefined },
    ...walletRow(allowlist ? "Wallet checked" : "Your wallet", wallet),
    ...(opensMs > nowMs ? [{ label: "Open to everyone", value: `In ${timeLeft(opensMs - nowMs)}` }] : []),
  ];
}

/**
 * What the money comes to at the end. Short of its target a sale gives everything back. Nobody can take a commitment
 * out again, so a target once met stays met: then it takes only a part of each payment, and the rest comes back. A
 * sale that stops at its target takes only what is left of it, and the rest comes back with the buy.
 */
function outcomeRow(detail: CommitSaleRead, terms: CommitTerms): FormFact {
  const [room] = roomRow(detail, terms);
  if (room) return room;
  const { met, fill } = terms;
  if (!met) return { label: TARGET_MISSED, value: FULL_REFUND };
  const percent = fill < 1 ? Math.max(1, Math.min(99, Math.floor(fill * 100))) : 100;
  return { label: CLOSED_NOW, ...(percent < 100 ? { value: `${percent}% filled, rest refunded`, tone: "warn" as const } : { value: "100% filled" }) };
}

/** A payment over what is left of a sale that stops at its target. */
function roomRow({ presale }: CommitSaleRead, { accepted, partly }: CommitTerms): FormFact[] {
  if (!partly || accepted === 0n) return [];
  const room = saleMoney(presale, atomsText(accepted, presale.quote_decimals), accepted.toString());
  return [{ label: "Room left", value: `${room}, rest back at once`, tone: "warn" }];
}

/** What a commitment made now comes to. `held`: the trader already has one, whose own rows say when it unlocks. `wallet`: the address it comes from. */
export function presaleFacts({ detail, input, terms, held, wallet }: Readonly<{ detail: CommitSaleRead; input: CommitInput; terms: CommitTerms; held: boolean; wallet: string | null }>): FormFact[] {
  return [
    ...accessRows({ detail, input, wallet }),
    outcomeRow(detail, terms),
    { label: "Locked", value: input.sale.endMs > input.nowMs ? `Until launch, closes in ${timeLeft(input.sale.endMs - input.nowMs)}` : "Until launch" },
    ...(held ? [] : unlockRows(detail.terms?.buyer_vesting)),
  ];
}

/** What the whole coin is worth at the backers' price, and when its pool opens. */
function mcapRows(detail: CommitSaleRead): FormFact[] {
  const { entry, launch } = saleMcaps(detail);
  return [{ label: "Entry MCap", value: entry }, { label: "Launch MCap", value: launch }];
}

/** The terms of a sale that takes no commitments now. */
export function saleTermRows(detail: CommitSaleRead): FormFact[] {
  return [...mcapRows(detail), ...unlockRows(detail.terms?.buyer_vesting)];
}

/** The least and the most one wallet may put in, where the sale sets one. A sale that opens to everyone later keeps both rows from the start: the button is below them. */
function limitRows(detail: CommitSaleRead, input: CommitInput): FormFact[] {
  const minimum = minimumLabel(input), limit = capLabel(input);
  if (detail.terms?.public_buy) return [
    { label: "Minimum", value: minimum ?? (input.sale.minCommitment === null ? "None" : null) },
    { label: "Wallet limit", value: limit ?? (everyonePhase(detail, input.nowMs) ? "None" : null) },
  ];
  return [...(minimum ? [{ label: "Minimum", value: minimum }] : []), ...(limit ? [{ label: "Wallet limit", value: limit }] : [])];
}

/** The rest of the terms. `page`: the way to the presale's own page, left out on that page. */
export function presaleDetails({ detail, input, page }: Readonly<{ detail: CommitSaleRead; input: CommitInput; page?: Readonly<{ onOpen: () => void }> }>): FormFact[] {
  return [
    ...limitRows(detail, input),
    ...mcapRows(detail),
    ...(page ? [{ label: "All terms", value: <KitButtonLink href={`/presale/${detail.presale.presale_id}`} intent onClick={page.onOpen} size="xs" variant="text">Presale page</KitButtonLink> }] : []),
  ];
}

/** On the presale's own page, which says the terms around the form: only what this payment changes, and the rest behind Details. */
export function pageFormRows({ detail, input, terms, wallet }: Readonly<{ detail: CommitSaleRead; input: CommitInput; terms: CommitTerms; wallet: string | null }>): Readonly<{ facts: readonly FormFact[]; details: readonly FormFact[] }> {
  const { allowlist } = input.viewer;
  return { facts: roomRow(detail, terms), details: [...limitRows(detail, input), ...(allowlist ? walletRow("Wallet checked", wallet) : [])] };
}

/** What a commitment gets, and when. `ended`: the sale takes no more, so a missed target is certain. */
export function heldRows({ detail, sale, committed, ended = false }: Readonly<{ detail: CommitSaleRead; sale: CommitSale; committed: number; ended?: boolean }>): FormFact[] {
  const { fill, met } = commitTerms(sale, 0);
  if (ended && !met) return [{ label: "You get", value: FULL_REFUND }];
  const coin = saleCoin(detail);
  const tokens = sale.presalePrice ? Math.round((committed * fill) / sale.presalePrice) : null;
  return [
    { label: met ? "You get" : "If target met", value: tokens === null ? null : <CoinAmount amount={`≈ ${qty(tokens)}`} coinType={coin.coinType} iconUrl={coin.iconUrl} own symbol={coin.symbol} /> },
    ...unlockRows(detail.terms?.buyer_vesting),
  ];
}
