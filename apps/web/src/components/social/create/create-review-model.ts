import type { CreateDraft, CreateIssue, CreatePublishBlocker } from "@blast/core/web/contracts/create.ts";
import { normalizeSaleLink, normalizeTelegram, normalizeXHandle } from "@blast/core/modules/social/sales/validate.ts";
import { groupedExact } from "@blast/core/web/exact-amount.ts";

import { walletLabel } from "./create-field-model";

/** "10 SUI": what creating a presale costs. */
export const presaleFeeText = (mist: bigint) => `${groupedExact({ n: mist, scale: 9 }, 2)} SUI`;

/**
 * R3-25: the review's `Links` rows (the design's `crLinkList`): each valid
 * link as it will be stored, in the form's order; blank and wrong ones are
 * left out (a wrong one is already an issue, so the review is not open).
 */
export function reviewLinks(draft: CreateDraft): readonly (readonly [string, string])[] {
  const value = (normalized: { ok: boolean; value?: string | null }) => (normalized.ok ? (normalized.value ?? null) : null);
  const x = value(normalizeXHandle(draft.x_handle));
  const telegram = value(normalizeTelegram(draft.telegram));
  const rows: (readonly [string, string | null])[] = [
    ["Website", value(normalizeSaleLink(draft.site))],
    ["X", x && `@${x}`],
    ["Telegram", telegram && `t.me/${telegram}`],
    ["Docs", value(normalizeSaleLink(draft.docs_url))],
    ["Audit report", value(normalizeSaleLink(draft.audit_url))],
  ];
  return rows.filter((row): row is readonly [string, string] => row[1] !== null);
}

const CREATE_FIX_PLACE: Readonly<Record<CreateIssue["section"], string>> = {
  token: "the coin",
  links: "the links",
  launch: "the launch",
  raise: "the raise",
  join: "who can join",
  split: "the token split",
  rsplit: "the raise split",
  fees: "the trading fees",
};

const RECIPIENT_ADDRESS = /^(token_recipients|raise_recipients|fee_recipients)\.(\d+)\.address$/;

/** An issue that is only an empty field, named the way the reason line adds it ("a name", "a team wallet"); null for anything to fix. */
function missingItem(draft: CreateDraft, issue: CreateIssue): string | null {
  if (issue.path === "name") return draft.name.trim() ? null : "a name";
  if (issue.path === "symbol") return draft.symbol.trim() ? null : "a ticker";
  const match = RECIPIENT_ADDRESS.exec(issue.path);
  const row = match ? draft[match[1] as "token_recipients" | "raise_recipients" | "fee_recipients"][Number(match[2])] : undefined;
  if (!row || row.address.trim()) return null;
  const label = walletInText(row.label);
  return `${/^[aeiou]/.test(label) ? "an" : "a"} ${label}`;
}

/** "team wallet": a recipient's name inside a sentence. */
function walletInText(name: string): string {
  const label = walletLabel(name.trim() || "recipient");
  return `${label[0]!.toLowerCase()}${label.slice(1)}`;
}

/** Fields whose own message does not say, on a button, what to do. */
const FIX_LABEL: Readonly<Record<string, string>> = {
  name: "Change the name",
  symbol: "Change the ticker",
  tagline: "Change the description",
  decimals: "Choose 6 or 9 decimals",
  site: "Fix the website link",
  docs_url: "Fix the docs link",
  audit_url: "Fix the audit link",
  x_handle: "Fix the X handle",
  telegram: "Fix the Telegram name",
  quote_type: "Choose a raise coin",
  start_ms: "Change the start time",
  reach: "Make the wallets reach the target",
  lift_reach: "Make the open slots reach the target",
  buyers_bps: "Give buyers a share",
  pool_bps: "Give the pool a share",
  split_total: "Make the token split 100%",
  rsplit_total: "Leave the pool part of the raise",
  pool_fee: "Choose a pool fee",
  "buyer_vesting.vest": "Fix the buyers’ vesting",
  venue: "Choose another DEX",
};

/** For a field whose message is an instruction only at times ("Set a minimum"), the words for the other times. */
const OTHERWISE_LABEL: Readonly<Record<string, string>> = {
  target: "Waiting for the coin’s price",
  min_commitment: "Lower the minimum",
  allowlist: "Upload a bigger allowlist",
  lift_max_wallets: "Allow more wallets",
};

/** The first thing to fix, as the button's own words: what pressing it opens. The field it opens says the rest. */
export function fixLabel(draft: CreateDraft, issue: CreateIssue): string {
  const missing = missingItem(draft, issue);
  if (missing !== null) return `Add ${missing}`;
  const recipient = /^(token_recipients|raise_recipients|fee_recipients)\.(\d+)\.(address|bps|vest)$/.exec(issue.path);
  if (recipient) {
    const list = draft[recipient[1] as "token_recipients" | "raise_recipients" | "fee_recipients"];
    const wallet = walletInText(list[Number(recipient[2])]?.label ?? "");
    if (recipient[3] === "bps") return `Set the ${wallet} share`;
    return recipient[3] === "vest" ? `Fix the ${wallet} vesting` : `Fix the ${wallet}`;
  }
  // The two things that can be wrong with the fee shares: their sum, or a wallet named twice.
  if (issue.path === "fee_total") return issue.message.startsWith("The shares") ? "Make the fee shares 100%" : "Give each fee share its own wallet";
  if (FIX_LABEL[issue.path]) return FIX_LABEL[issue.path]!;
  const message = issue.message.replace(/\.$/, "");
  if (message.length <= 44 && /^(Add|Allow|Set|Upload|Use) /.test(message)) return message;
  if (message.startsWith("Set a target of")) return "Raise the target";
  return OTHERWISE_LABEL[issue.path] ?? `Fix ${CREATE_FIX_PLACE[issue.section]}`;
}

const presaleNotLive = (reasons: readonly CreatePublishBlocker[]) => reasons.includes("presale_not_deployed") || reasons.includes("coin_template_missing");

/** Why publishing is off, in the few words the button says; `publishOffLine` has the rest. */
export function publishOffReason(reasons: readonly CreatePublishBlocker[]): string {
  if (presaleNotLive(reasons)) return "Publishing isn’t open yet";
  if (reasons.includes("quote_unavailable")) return "No raise coin is available";
  if (reasons.includes("creation_policy")) return "Presale permissions didn’t load";
  return "Publishing isn’t available right now";
}

/**
 * Why publishing is off, in the page's words (OA-13): one line for the
 * creator, whatever the reasons. `saved` adds that the draft is kept; the
 * paused sheet passes false, because its note under the steps says it once.
 */
export function publishOffLine(reasons: readonly CreatePublishBlocker[], saved = true): string {
  if (presaleNotLive(reasons)) {
    return `Publishing opens once the presale contract is live on Sui mainnet.${saved ? " Your draft is saved, so you can publish it from here then." : ""}`;
  }
  const kept = saved ? " Your draft is saved." : "";
  if (reasons.includes("quote_unavailable")) return `No allowed raise coin is available right now.${kept}`;
  if (reasons.includes("creation_policy")) return `Presale permissions couldn’t be read from Sui. Try again shortly.${kept}`;
  return `Publishing isn’t available right now.${kept}`;
}

/**
 * A signing step's label: a verb and the ticker it acts on ("Publish" and
 * `MRDN` read "Publish $MRDN"), or the whole phrase while the coin has no
 * ticker. The one source for the review list, the signing sheet and its
 * errors, in Create and Launch alike.
 */
export type SignLabel = Readonly<{ text: string; ticker: string | null }>;

export const signLabelText = (label: SignLabel): string => (label.ticker ? `${label.text} $${label.ticker}` : label.text);

/** The presale's publishing steps: three signatures, then saving the coin's images and links (no signature). */
export const PRESALE_SIGN_STEPS = ["publish_coin", "register_currency", "create_presale", "finalize_coin"] as const;
export type PresaleSignStep = (typeof PRESALE_SIGN_STEPS)[number];

/** The steps the creator's wallet signs. */
export const PRESALE_WALLET_STEPS = ["publish_coin", "register_currency", "create_presale"] as const satisfies readonly PresaleSignStep[];

export function presaleSignLabel(step: PresaleSignStep, symbol: string): SignLabel {
  const ticker = symbol.trim() || null;
  switch (step) {
    case "publish_coin": return ticker ? { text: "Publish", ticker } : { text: "Publish the coin", ticker: null };
    case "register_currency": return { text: "Register the currency", ticker: null };
    case "create_presale": return { text: "Create the presale", ticker: null };
    case "finalize_coin": return { text: "Finalize the coin", ticker: null };
  }
}
