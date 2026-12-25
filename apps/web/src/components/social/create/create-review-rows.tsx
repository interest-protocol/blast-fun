import type { ReactNode } from "react";

import type { CreateBuyerVesting, CreateDraft, CreateIssue } from "@blast/core/web/contracts/create.ts";
import { presaleTargetDecimals } from "@blast/core/modules/social/create/minimum-raise.ts";
import { VESTING_UNIT_LABEL } from "@blast/core/web/contracts/vesting.ts";
import { draftQuote, draftTerms } from "@blast/core/modules/social/create/model.ts";
import { ppmPct, utc } from "@blast/core/web/format.ts";
import { pctText, venueName } from "@blast/core/lib/format.ts";

import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";

import { SignLabelText } from "./fields";
import { CoinAmount, RaiseAmount } from "./amounts.tsx";
import { feePortions, raisePortions, tokenPortions } from "./create-splits.ts";
import { liftsFromStart, walletLabel } from "./create-field-model";
import { PRESALE_WALLET_STEPS, presaleFeeText, presaleSignLabel, reviewLinks } from "./create-review-model";
import type { CreateState } from "./create-store";
import { quoteDisplaySymbol } from "./quote-coins";
import { linkRows } from "./link-rows.tsx";
import type { ReviewGroup, ReviewWallet } from "./ReviewParts.tsx";

const DAY = 86_400_000;
const LIFT_LABELS: Readonly<Record<number, string>> = { 1: "Last hour", 6: "Last 6 hours", 24: "Last day" };

type Recipient = Readonly<{ label: string; address: string; bps: number; vest: boolean }> & CreateBuyerVesting;
type ReviewInput = Pick<CreateState, "draft" | "fees" | "logoPreview" | "logoUrl" | "selfAddress"> & Readonly<{ allowlistWallets: number | null }>;
/** The sections of the form a group stands for, so a wrong value in one is said on its line. */
type Group = ReviewGroup & Readonly<{ sections: readonly CreateIssue["section"][] }>;

/** What creating a presale costs, on the Raise step and above Publish. */
export const presaleFeeRow = (fee: bigint | null): FormFact => ({ label: "Presale fee", value: fee === null ? null : presaleFeeText(fee), total: true });

export const dayCount = (count: number) => (count === 1 ? "1 day" : `${count} days`);
const wallets = (count: number) => (count > 0 ? count.toLocaleString("en-US") : "—");

/** An amount the creator typed; a field still empty is a dash, never `0`. */
const money = (draft: CreateDraft, amount: number): ReactNode => (amount > 0 ? <RaiseAmount amount={amount} draft={draft} /> : "—");

/** An amount worked out from the split: one that was rounded to be shown says so. From a million up it is whole, so its coin fits beside it. */
function about(draft: CreateDraft, amount: number): ReactNode {
  const shown = Number(amount.toFixed(amount < 1_000_000 ? presaleTargetDecimals(draft.quote_type) : 0));
  if (shown === 0) return money(draft, amount);
  return <>{Math.abs(shown - amount) > 1e-7 ? "About " : null}<RaiseAmount amount={shown} draft={draft} /></>;
}

/** How long a share vests, and its cliff on a line of its own: a schedule saved in milliseconds is long. */
const vesting = (row: CreateBuyerVesting, vests: string, cliff: string): readonly FormFact[] => [
  { label: vests, value: `${row.duration} ${VESTING_UNIT_LABEL[row.duration_unit]}` },
  ...(row.cliff ? [{ label: cliff, value: `${row.cliff} ${VESTING_UNIT_LABEL[row.cliff_unit]}` }] : []),
];

/** Every wallet a share is paid to: "1. 5% · Team wallet", its address in full. */
const recipients = (rows: readonly Recipient[]): readonly ReviewWallet[] =>
  rows.map(({ address, bps, label }, index) => ({ label: `${index + 1}. ${pctText(bps)} · ${walletLabel(label.trim() || "Recipient")}`, address }));

/** When each of those wallets can take its share, by the same number. */
const walletVesting = (rows: readonly Recipient[]): readonly FormFact[] =>
  rows.flatMap((row, index) => (row.vest ? vesting(row, `Wallet ${index + 1} vests`, `Wallet ${index + 1} cliff`) : []));

function coinGroup(input: ReviewInput): Group {
  const { draft } = input;
  const after = draft.burnable ? "Burn only" : "Fixed supply";
  return {
    title: "Coin", value: `${after} · ${draft.decimals} decimals`, sections: ["token"], payees: [],
    rows: [
      { label: "Total supply", value: <CoinAmount amount={draft.supply} state={input} /> },
      { label: "After launch", value: after },
      { label: "Decimals", value: draft.decimals },
    ],
  };
}

/** The least and the number of wallets as the sale opens; a list sets its own limits. */
const openingLimits = (draft: CreateDraft): readonly FormFact[] => (draft.eligibility === "open" ? [
  { label: "Least per wallet", value: money(draft, draft.min_commitment) },
  { label: "Most wallets", value: wallets(draft.max_wallets) },
] : []);

/** The limits that still hold once the wallet cap lifts for anyone. On an open sale whoever could join before still can, at the least set for them. */
function liftedLimits(draft: CreateDraft, least: string, most: string): readonly FormFact[] {
  return [
    // The list sets no least of its own, and a listed wallet keeps its way in.
    ...(draft.eligibility === "open" ? [] : [{ label: "Listed wallets’ least", value: "None" }]),
    { label: least, value: money(draft, draft.eligibility === "open" ? Math.min(draft.min_commitment, draft.lift_min) : draft.lift_min) },
    { label: most, value: wallets(draft.lift_max_wallets) },
  ];
}

const stopsAtTarget = (draft: CreateDraft, label: string): readonly FormFact[] => (draft.launch_when_filled || draft.lift_hard_cap ? [{ label, value: "At the target" }] : []);

/** The phase that lifts the cap is as long as the sale: only the limits that hold are said. */
function uncappedRows(draft: CreateDraft, joins: string): readonly FormFact[] {
  const everyone = draft.lift_access === "anyone";
  return [
    { label: "Who can join", value: everyone ? "Anyone" : joins },
    { label: "Most per wallet", value: "No cap" },
    ...(everyone ? liftedLimits(draft, draft.eligibility === "open" ? "Least per wallet" : "Others’ least", "Most wallets") : openingLimits(draft)),
    ...stopsAtTarget(draft, "Stops"),
  ];
}

/** What changes once the wallet cap lifts. */
function liftRows(draft: CreateDraft): readonly FormFact[] {
  if (!draft.lift) return [{ label: "Wallet cap ends", value: "Never" }];
  const everyone = draft.lift_access === "anyone";
  return [
    { label: "Wallet cap ends", value: LIFT_LABELS[draft.lift_hours] },
    { label: "Then open to", value: everyone ? "Anyone" : "The same wallets" },
    ...(everyone ? liftedLimits(draft, draft.eligibility === "open" ? "Then least" : "Others’ least", "Then most wallets") : []),
    ...stopsAtTarget(draft, "Then stops"),
  ];
}

/** Who can join, how much, and until when the limits hold. */
function joinRows(draft: CreateDraft, allowlistWallets: number | null): readonly FormFact[] {
  const open = draft.eligibility === "open";
  const listed = allowlistWallets === null ? "—" : `${allowlistWallets.toLocaleString("en-US")} listed wallets`;
  const joins = open ? "Anyone" : listed;
  if (liftsFromStart(draft)) return uncappedRows(draft, joins);
  return [
    { label: "Who can join", value: joins },
    { label: "Most per wallet", value: open ? money(draft, draft.wallet_cap) : "Set in your list" },
    ...openingLimits(draft),
    ...liftRows(draft),
  ];
}

function raiseGroup({ draft, allowlistWallets }: ReviewInput): Group {
  // Without a start of its own the sale opens when it is published, so it has no date to name yet.
  const closes = draft.start_ms === null ? `${dayCount(draft.days)} after it opens` : utc(draft.start_ms + draft.days * DAY);
  const target = money(draft, draft.target);
  return {
    title: "Raise", value: <>{target} · {dayCount(draft.days)}</>, sections: ["raise", "join"], payees: [],
    rows: [
      { label: "Target", value: target },
      { label: "Opens", value: draft.start_ms === null ? "When you publish" : utc(draft.start_ms) },
      { label: "Runs for", value: dayCount(draft.days) },
      ...(draft.launch_when_filled ? [{ label: "Closes", value: "At the target" }, { label: "Latest close", value: closes }] : [{ label: "Closes", value: closes }]),
      ...joinRows(draft, allowlistWallets),
    ],
  };
}

function tokenGroup({ draft, fees }: ReviewInput): Group {
  const { buyer_vesting: buyers } = draft;
  return {
    title: "Token split", value: `Buyers ${pctText(draft.buyers_bps)} · pool ${pctText(draft.pool_bps)}`, sections: ["split"], payees: recipients(draft.token_recipients),
    split: { portions: tokenPortions({ draft, fees }) },
    rows: [
      ...(buyers.vest ? [...vesting(buyers, "Buyers vest", "Buyers’ cliff"), { label: "Vesting starts", value: "At each buyer’s claim" }] : [{ label: "Buyers vest", value: "No" }]),
      ...walletVesting(draft.token_recipients),
    ],
  };
}

function raiseSplitGroup({ draft, fees }: ReviewInput): Group {
  const pool = pctText(Math.max(0, draftTerms(draft, fees).lpBps));
  return {
    title: "Raise split", value: `Pool ${pool}`, sections: ["rsplit"], payees: recipients(draft.raise_recipients),
    split: { portions: raisePortions({ draft, fees }) }, rows: walletVesting(draft.raise_recipients),
  };
}

function launchGroup(input: ReviewInput): Group {
  const { draft, fees } = input;
  const terms = draftTerms(draft, fees);
  const venue = venueName(draft.venue);
  return {
    title: "Pool", value: `${venue} · ${ppmPct(draft.pool_fee)}`, sections: ["launch"], payees: [],
    rows: [
      { label: "Venue", value: venue },
      { label: "Pool fee", value: ppmPct(draft.pool_fee) },
      { label: "Can launch", value: draft.launch_when_filled ? "At the target" : "At the scheduled end" },
      { label: "Launch window", value: `${dayCount(draft.lp_days)} after close` },
      { label: "If not launched", value: "Anyone can refund all" },
      { label: "Pool tokens", value: <CoinAmount amount={Number(terms.poolTokens.toPrecision(15))} exact state={input} /> },
      { label: "Raise in pool", value: about(draft, terms.poolQuote) },
    ],
  };
}

function feesGroup({ draft, fees, selfAddress }: ReviewInput): Group {
  const symbol = quoteDisplaySymbol(draftQuote(draft).symbol);
  const self = draft.fee_recipients.find((row) => row.self);
  return {
    title: "Trading fees", value: `Holders ${pctText(draft.holders_bps)}${self ? ` · you ${pctText(self.bps)}` : ""}`, sections: ["fees"],
    split: { portions: feePortions({ draft }), note: fees.lp_fee_meme_bps === fees.lp_fee_quote_bps ? `Of the other ${pctText(10_000 - fees.lp_fee_quote_bps)}` : "Of what Blast leaves" },
    rows: [
      ...(fees.lp_fee_meme_bps === fees.lp_fee_quote_bps
        ? [{ label: "Blast", value: `${pctText(fees.lp_fee_quote_bps)} of all fees` }]
        : [{ label: "Blast, tokens", value: `${pctText(fees.lp_fee_meme_bps)} of fees` }, { label: `Blast, ${symbol}`, value: `${pctText(fees.lp_fee_quote_bps)} of fees` }]),
      ...(draft.holders_bps > 0 ? [{ label: "Holder rewards", value: "Daily" }] : []),
    ],
    payees: draft.fee_recipients.map((row, index) => ({
      label: `${index + 1}. ${pctText(row.bps)} of the rest · ${row.self ? "You" : row.label.trim() || "Recipient"}`,
      address: row.self ? selfAddress ?? "" : row.address,
    })),
  };
}

function aboutGroup({ draft }: ReviewInput): Group {
  const rows = linkRows(reviewLinks(draft));
  const added = rows.length + (draft.tagline.trim() ? 1 : 0);
  return { title: "Description & links", value: added > 0 ? `${added} added` : "None", sections: ["links"], rows, payees: [], said: [draft.tagline] };
}

function signaturesGroup({ draft }: ReviewInput): Group {
  return {
    title: "Signatures", value: `${PRESALE_WALLET_STEPS.length} in your wallet`, sections: [], payees: [],
    rows: PRESALE_WALLET_STEPS.map((step, index) => ({ label: `Signature ${index + 1}`, value: <SignLabelText label={presaleSignLabel(step, draft.symbol)} /> })),
  };
}

/** The name, ticker and logo stand above the groups, so their issues mark none. */
const HEAD_PATHS: ReadonlySet<string> = new Set(["name", "symbol", "logo"]);

/** The pool and its fee are set on the Raise card, but Review shows them in the Pool group. */
const POOL_PATHS: ReadonlySet<string> = new Set(["venue", "pool_fee"]);

/** Every term the presale locks and every wallet a share is paid to, in the order of the form. The step bar is the one way back to edit. */
export function presaleReviewGroups(input: ReviewInput, issues: readonly CreateIssue[]): readonly ReviewGroup[] {
  const groups = [aboutGroup, coinGroup, raiseGroup, tokenGroup, raiseSplitGroup, launchGroup, feesGroup, signaturesGroup].map((group) => group(input));
  const wrong = new Set(issues.filter(({ path }) => !HEAD_PATHS.has(path)).map(({ path, section }) => (POOL_PATHS.has(path) ? "launch" : section)));
  return groups.map(({ sections, ...group }) => (sections.some((section) => wrong.has(section)) ? { ...group, warning: `Check ${group.title.toLowerCase()}` } : group));
}
