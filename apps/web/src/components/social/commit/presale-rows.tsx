"use client";

import { groupedExact } from "@blast/core/web/exact-amount.ts";
import { qty, shortAddress, timeLeft } from "@blast/core/web/format.ts";
import { vestingDurationText } from "@blast/core/web/contracts/vesting.ts";
import { capLabel, commitTerms, minimumLabel, toAtoms, type CommitInput, type CommitSale, type CommitTerms } from "@blast/core/modules/social/commit/quote.ts";

import { CoinAmount } from "#web/components/blast-ui/CoinAmount.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { FactRows, type FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";

import { saleQuoteCoin } from "./commit-payment";
import { saleMcaps, type CommitSaleRead } from "./commit-view";
import styles from "./commit.module.css";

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

const REFUND: FormFact = { label: "If target missed", value: "Full refund" };

/** Who may buy, which wallet that was checked for, and when everyone may. An open sale has nothing to say here. */
function accessRows({ detail, input: { sale, viewer, nowMs }, wallet }: Readonly<{ detail: CommitSaleRead; input: CommitInput; wallet: string | null }>): FormFact[] {
  if (!sale.allowlisted) return [];
  const opensMs = detail.terms?.public_buy?.from_ms;
  return [
    { label: "Who can join", value: viewer.allowlist?.on ? "Allowlist, you’re on it" : "Allowlist only", tone: viewer.allowlist?.on === false ? "warn" : undefined },
    ...(viewer.allowlist && wallet ? [{ label: "Wallet checked", value: shortAddress(wallet) }] : []),
    ...(opensMs !== undefined && opensMs > nowMs ? [{ label: "Open to everyone", value: `In ${timeLeft(opensMs - nowMs)}` }] : []),
  ];
}

/** Past its target a sale takes only a part of each payment, and the rest comes back. */
function filledRow({ fill }: CommitTerms): FormFact {
  const percent = fill < 1 ? Math.max(1, Math.min(99, Math.round(fill * 100))) : 100;
  return { label: "Filled now", ...(percent < 100 ? { value: `${percent}%, rest refunded`, tone: "warn" as const } : { value: "100%" }) };
}

/** What a commitment made now comes to. `held`: the trader already has one, whose own rows say when it unlocks. `wallet`: the address it comes from. */
export function presaleFacts({ detail, input, terms, held, wallet }: Readonly<{ detail: CommitSaleRead; input: CommitInput; terms: CommitTerms; held: boolean; wallet: string | null }>): FormFact[] {
  return [
    ...accessRows({ detail, input, wallet }),
    filledRow(terms),
    { label: "Locked", value: input.sale.endMs > input.nowMs ? `Until close, ${timeLeft(input.sale.endMs - input.nowMs)}` : "Until launch" },
    ...(held ? [] : [...unlockRows(detail.terms?.buyer_vesting), REFUND]),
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

/** The rest of the terms. `page`: the way to the presale's own page, left out on that page. */
export function presaleDetails({ detail, input, page }: Readonly<{ detail: CommitSaleRead; input: CommitInput; page?: Readonly<{ onOpen: () => void }> }>): FormFact[] {
  const minimum = minimumLabel(input), limit = capLabel(input);
  return [
    ...(minimum ? [{ label: "Minimum", value: minimum }] : []),
    ...(limit ? [{ label: "Wallet limit", value: limit }] : []),
    ...mcapRows(detail),
    ...(page ? [{ label: "All terms", value: <KitButtonLink href={`/presale/${detail.presale.presale_id}`} intent onClick={page.onOpen} size="xs" variant="text">Presale page</KitButtonLink> }] : []),
  ];
}

/** What a commitment gets, and when. */
export function heldRows({ detail, sale, committed }: Readonly<{ detail: CommitSaleRead; sale: CommitSale; committed: number }>): FormFact[] {
  const { fill } = commitTerms(sale, 0);
  const coin = saleCoin(detail);
  const tokens = sale.presalePrice ? Math.round((committed * fill) / sale.presalePrice) : null;
  return [
    { label: "You get", value: tokens === null ? null : <CoinAmount amount={`≈ ${qty(tokens)}`} coinType={coin.coinType} iconUrl={coin.iconUrl} own symbol={coin.symbol} /> },
    ...unlockRows(detail.terms?.buyer_vesting),
    REFUND,
  ];
}

/** The trader's own commitment, in its own box: how much, what it gets, when it unlocks and how it comes back. */
export function HeldCommitment(held: Parameters<typeof heldRows>[0]) {
  const { sale, committed } = held;
  const quote = saleQuoteCoin(sale);
  const amount = groupedExact({ n: toAtoms(committed, quote.decimals), scale: quote.decimals }, quote.decimals);
  return (
    <section aria-label="Your commitment" className={styles.held} data-held-commitment="">
      <FactRows rows={[
        { label: "You committed", total: true, value: <CoinAmount amount={amount} coinType={quote.coinType} iconUrl={quote.iconUrl} own symbol={quote.symbol} /> },
        ...heldRows(held),
      ]} />
    </section>
  );
}
