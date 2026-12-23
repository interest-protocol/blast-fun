import type { CreateBuyerVesting, CreateIssue } from "@blast/core/web/contracts/create.ts";
import { VESTING_UNIT_LABEL } from "@blast/core/web/contracts/vesting.ts";
import { draftQuote, draftTerms, pctText } from "@blast/core/modules/social/create/model.ts";
import { fieldNumber, ppmPct, utc } from "@blast/core/web/format.ts";
import { venueName } from "@blast/core/lib/format.ts";

import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";

import { SignLabelText } from "./fields";
import { draftMoney, draftTarget } from "./create-money";
import { walletLabel } from "./create-field-model";
import { PRESALE_WALLET_STEPS, presaleSignLabel, reviewLinks } from "./create-review-model";
import type { CreateState } from "./create-store";
import { quoteDisplaySymbol } from "./quote-coins";
import { linkRows, type ReviewGroup, type ReviewWallet } from "./ReviewParts.tsx";

const DAY = 86_400_000;
const LIFT_LABELS: Readonly<Record<number, string>> = { 1: "Last hour", 6: "Last 6 hours", 24: "Last day" };

type Recipient = Readonly<{ label: string; address: string; bps: number; vest: boolean }> & CreateBuyerVesting;
type ReviewInput = Pick<CreateState, "draft" | "fees" | "nowMs" | "selfAddress"> & Readonly<{ allowlistWallets: number | null }>;
/** The sections of the form a group stands for, so a wrong value in one is said on its line. */
type Group = ReviewGroup & Readonly<{ sections: readonly CreateIssue["section"][] }>;

const days = (count: number) => (count === 1 ? "1 day" : `${count} days`);
const vests = (row: CreateBuyerVesting) => `${row.duration} ${VESTING_UNIT_LABEL[row.duration_unit]}${row.cliff ? `, ${row.cliff}-${VESTING_UNIT_LABEL[row.cliff_unit]} cliff` : ""}`;

/** Every wallet a share is paid to: "1. 5% · Team wallet", its address in full. */
const wallets = (rows: readonly Recipient[]): readonly ReviewWallet[] =>
  rows.map(({ address, bps, label }, index) => ({ label: `${index + 1}. ${pctText(bps)} · ${walletLabel(label.trim() || "Recipient")}`, address }));

/** When each of those wallets can take its share, by the same number. */
const walletVesting = (rows: readonly Recipient[]): readonly FormFact[] =>
  rows.flatMap((row, index) => (row.vest ? [{ label: `Wallet ${index + 1} vests`, value: vests(row) }] : []));

function coinGroup({ draft }: ReviewInput): Group {
  const after = draft.burnable ? "Burn only" : "Fixed supply";
  return {
    title: "Coin", value: `${after} · ${draft.decimals} decimals`, sections: ["token"], wallets: [],
    rows: [
      { label: "Total supply", value: fieldNumber(draft.supply) },
      { label: "After launch", value: after },
      { label: "Decimals", value: draft.decimals },
    ],
  };
}

function raiseGroup({ draft, nowMs, allowlistWallets }: ReviewInput): Group {
  // The window runs from the scheduled start, else from the publish.
  const closes = utc((draft.start_ms ?? nowMs) + draft.days * DAY);
  const open = draft.eligibility === "open";
  const stops = draft.launch_when_filled || draft.lift_hard_cap;
  return {
    title: "Raise", value: `${draftTarget(draft)} · ${days(draft.days)}`, sections: ["raise", "join"], wallets: [],
    rows: [
      { label: "Target", value: draftTarget(draft) },
      { label: "Opens", value: draft.start_ms === null ? "When you publish" : utc(draft.start_ms) },
      { label: "Runs for", value: days(draft.days) },
      ...(draft.launch_when_filled ? [{ label: "Closes", value: "At the target" }, { label: "Latest close", value: closes }] : [{ label: "Closes", value: closes }]),
      ...(open ? [
        { label: "Who can join", value: "Anyone" },
        { label: "Least per wallet", value: draftMoney(draft, draft.min_commitment) },
        { label: "Most per wallet", value: draftMoney(draft, draft.wallet_cap) },
        { label: "Most wallets", value: draft.max_wallets.toLocaleString("en-US") },
      ] : [{ label: "Who can join", value: `${(allowlistWallets ?? 0).toLocaleString("en-US")} listed wallets` }]),
      { label: "No limits", value: draft.lift ? LIFT_LABELS[draft.lift_hours] : "Never" },
      ...(draft.lift ? [
        { label: "No limits for", value: draft.lift_access === "anyone" ? "Anyone" : "The same wallets" },
        ...(stops ? [{ label: "Then stops", value: "At the target" }] : []),
      ] : []),
    ],
  };
}

function tokenGroup({ draft, fees }: ReviewInput): Group {
  const { buyer_vesting: vesting } = draft;
  return {
    title: "Token split", value: `Buyers ${pctText(draft.buyers_bps)} · pool ${pctText(draft.pool_bps)}`, sections: ["split"], wallets: wallets(draft.token_recipients),
    rows: [
      { label: "Buyers", value: pctText(draft.buyers_bps) },
      { label: "Pool", value: pctText(draft.pool_bps) },
      { label: "Blast", value: pctText(fees.token_bps) },
      { label: "Buyers vest", value: vesting.vest ? vests(vesting) : "No" },
      ...(vesting.vest ? [{ label: "Vesting starts", value: "At each buyer’s claim" }] : []),
      ...walletVesting(draft.token_recipients),
    ],
  };
}

function raiseSplitGroup({ draft, fees }: ReviewInput): Group {
  const pool = pctText(Math.max(0, draftTerms(draft, fees).lpBps));
  return {
    title: "Raise split", value: `Pool ${pool}`, sections: ["rsplit"], wallets: wallets(draft.raise_recipients),
    rows: [
      { label: "Pool", value: pool },
      { label: "Blast", value: pctText(fees.raise_bps) },
      ...walletVesting(draft.raise_recipients),
    ],
  };
}

function launchGroup({ draft, fees }: ReviewInput): Group {
  const terms = draftTerms(draft, fees);
  const venue = venueName(draft.venue);
  return {
    title: "Pool", value: `${venue} · ${ppmPct(draft.pool_fee)}`, sections: ["launch"], wallets: [],
    rows: [
      { label: "Venue", value: venue },
      { label: "Pool fee", value: ppmPct(draft.pool_fee) },
      { label: "Launches", value: draft.launch_when_filled ? "At the target" : "At the scheduled end" },
      { label: "Launch window", value: `${days(draft.lp_days)} after close` },
      { label: "Pool tokens", value: fieldNumber(Math.floor(terms.poolTokens)) },
      { label: "Raise in pool", value: draftMoney(draft, terms.poolQuote) },
    ],
  };
}

function feesGroup({ draft, fees, selfAddress }: ReviewInput): Group {
  const symbol = quoteDisplaySymbol(draftQuote(draft).symbol);
  const self = draft.fee_recipients.find((row) => row.self);
  return {
    title: "Trading fees", value: `Holders ${pctText(draft.holders_bps)}${self ? ` · you ${pctText(self.bps)}` : ""}`, sections: ["fees"],
    rows: [
      ...(fees.lp_fee_meme_bps === fees.lp_fee_quote_bps
        ? [{ label: "Blast", value: `${pctText(fees.lp_fee_quote_bps)} of all fees` }]
        : [{ label: "Blast, tokens", value: `${pctText(fees.lp_fee_meme_bps)} of fees` }, { label: `Blast, ${symbol}`, value: `${pctText(fees.lp_fee_quote_bps)} of fees` }]),
      { label: "Holders", value: `${pctText(draft.holders_bps)} of the rest` },
      { label: "Holder rewards", value: "Daily" },
    ],
    wallets: draft.fee_recipients.map((row, index) => ({
      label: `${index + 1}. ${pctText(row.bps)} of the rest · ${row.self ? "You" : row.label.trim() || "Recipient"}`,
      address: row.self ? selfAddress ?? "" : row.address,
    })),
  };
}

function aboutGroup({ draft }: ReviewInput): Group {
  const rows = linkRows(reviewLinks(draft));
  const added = rows.length + (draft.tagline.trim() ? 1 : 0);
  return { title: "Description & links", value: added > 0 ? `${added} added` : "None", sections: ["links"], rows, wallets: [], said: [draft.tagline] };
}

function signaturesGroup({ draft }: ReviewInput): Group {
  return {
    title: "Signatures", value: `${PRESALE_WALLET_STEPS.length} in your wallet`, sections: [], wallets: [],
    rows: PRESALE_WALLET_STEPS.map((step, index) => ({ label: `Signature ${index + 1}`, value: <SignLabelText label={presaleSignLabel(step, draft.symbol)} /> })),
  };
}

/** The name, ticker and logo stand above the groups, so their issues mark none. */
const HEAD_PATHS: ReadonlySet<string> = new Set(["name", "symbol", "logo"]);

/** Every term the presale locks and every wallet a share is paid to, in the order of the form. The step bar is the one way back to edit. */
export function presaleReviewGroups(input: ReviewInput, issues: readonly CreateIssue[]): readonly ReviewGroup[] {
  const groups = [aboutGroup, coinGroup, raiseGroup, tokenGroup, raiseSplitGroup, launchGroup, feesGroup, signaturesGroup].map((group) => group(input));
  const wrong = new Set(issues.filter(({ path }) => !HEAD_PATHS.has(path)).map(({ section }) => section));
  return groups.map(({ sections, ...group }) => (sections.some((section) => wrong.has(section)) ? { ...group, warning: `Check ${group.title.toLowerCase()}` } : group));
}
