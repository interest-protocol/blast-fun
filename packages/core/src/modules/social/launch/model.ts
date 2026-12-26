import { MIGRATOR_VENUES, type MigratorVenue as LaunchVenue } from "@blast/core/modules/launchpad-contract/venues.ts";
import { launchFeeSplit } from "../../launchpad-contract/fee-split.ts";
import type { FeeSplit } from "@interest-protocol/blast-sdk";
import { addProtocolAllocation, apportionMeme, deriveLaunchEconomics, previewBuy, type LaunchEconomics } from "@interest-protocol/blast-sdk/launchpad";
import { memeAtomicSupply } from "@interest-protocol/blast-sdk/launchpad/template";
import { z } from "zod";

import { launchMaxAmount, validLaunchAmount } from "../contracts/launch-amount.ts";
import { createQuoteOf, CREATE_LOGO_MAX_BYTES, CREATE_SUI_QUOTE_TYPE, type CreateQuote } from "@blast/core/modules/social/contracts/create.ts";
import { cetusTiersForQuote, type CreateCetusTiers } from "@blast/core/modules/social/create/cetus-options.ts";
import { bluefinTierSupported, type BluefinCreateOptions } from "@blast/core/modules/social/create/bluefin-options.ts";
import { NOT_AN_ADDRESS, payeeProblem } from "@blast/core/lib/sui/ids.ts";
import { venueTiers } from "@blast/core/modules/social/create/model.ts";
import { COIN_PACKAGE_WORD_ISSUE, isCoinPackageWord } from "@blast/core/modules/social/create/reserved-coins.ts";
import { presaleTargetDecimals } from "@blast/core/modules/social/create/minimum-raise.ts";
import { bareTelegram, bareXHandle, normalizeSaleLink, normalizeSaleTagline, normalizeTelegram, normalizeXHandle } from "@blast/core/modules/social/sales/validate.ts";

/**
 * A bonding-curve launch draft (`/launch`): every input `launch_ticket::new`,
 * the venue adapter's `new`, the `LaunchInitializer` setters and the
 * pre-share buy take, in the units the creator types, plus the off-chain
 * details (cover, tagline, links) the coin page shows.
 *
 * What the contract fixes is not here: the 1B supply, Blast's allocation
 * (`LaunchConfig.protocol_allocation`) and its trade and pool fee shares.
 *
 * The creator chooses curve and pool shares independently. Blast's fixed
 * share is reserved, optional recipients use the remainder, and any unused
 * remainder is sent to 0xdead at graduation. None of the raise goes to recipients.
 */

export { MIGRATOR_VENUES as LAUNCH_VENUES, type LaunchVenue };

export type LaunchRecipient = Readonly<{ label: string; address: string; bps: number }>;

export type LaunchDraft = Readonly<{
  name: string;
  symbol: string;
  description: string;
  decimals: number;
  burnable: boolean;
  sell_burn_bps: number;
  quote_type: string;
  /** Whole Quote coins (`launch::set_virtual_quote`). */
  virtual_quote: number;
  /** Whole Quote coins (`launch::set_graduation_target`). */
  graduation_target: number;
  /** The curve's share of the supply (`AllocationPlan.curve_meme_bps`). */
  curve_bps: number;
  /** The pool's independently chosen share of the original supply. */
  pool_bps: number;
  /** Token-only recipients paid at graduation. */
  recipients: readonly LaunchRecipient[];
  venue: LaunchVenue;
  /** The pool fee in millionths; the tick spacing follows from the venue's tier. */
  pool_fee: number;
  creator_fee_bps: number;
  /** Empty picks the publishing wallet. Omitted preserves the legacy account default. */
  creator_fee_recipient?: string;
  /** X assignment saved before the combined recipient field. */
  creator_x_handle?: string;
  holders_fee_bps: number;
  auto_lp_fee_bps: number;
  burn_fee_bps: number;
  fee_recipients: readonly LaunchRecipient[];
  /** Whole Quote coins the creator buys before anyone else; 0 for none. */
  first_buy: number;
  tagline: string;
  site: string;
  x_handle: string;
  telegram: string;
  docs_url: string;
  audit_url: string;
}>;

/**
 * What the deployed `LaunchConfig`, `RuntimeConfig` and `LpFeePolicy` fix,
 * as the server reads them; the draft's checks and figures use it.
 */
export type LaunchRules = Readonly<{
  meme_decimals: readonly number[];
  quote_fee_bps: number;
  meme_fee_bps: number;
  protocol_meme_bps: number;
  protocol_quote_bps: number;
  /** Mist, exact (`LaunchConfig.creation_fee`). */
  creation_fee: string;
  /** Blast's share of each curve trade fee (`RuntimeConfig.protocol_fee_share_bps`). */
  protocol_fee_share_bps: number;
  /** Blast's share of pool fees before the creator's split (`LpFeePolicy.default_shares`). */
  pool_fee_meme_bps: number;
  pool_fee_quote_bps: number;
  /** Admitted Quote types this app can format, normalized. */
  quotes: readonly string[];
  cetus_tiers: CreateCetusTiers | null;
  bluefin_options: BluefinCreateOptions;
}>;

export const LAUNCH_NAME_MAX = 128;
export const LAUNCH_SYMBOL_MAX = 32;
export const LAUNCH_DESCRIPTION_MAX = 1_024;
export const LAUNCH_LABEL_MAX = 40;
export const LAUNCH_LINK_MAX = 2_048;
export const LAUNCH_HANDLE_MAX = 64;
export const LAUNCH_CREATOR_RECIPIENT_MAX = 256;
export const LAUNCH_MAX_RECIPIENTS = 16;
export const LAUNCH_DEAD_ADDRESS = `0x${"dead".padStart(64, "0")}`;
export const LAUNCH_MAX_SELL_BURN_BPS = 5_000;
export { launchMaxAmount };
/** Decimal places a typed Quote amount keeps. */
export const LAUNCH_AMOUNT_DECIMALS = 4;
export const LAUNCH_LOGO_MAX_BYTES = CREATE_LOGO_MAX_BYTES;
const BPS = 10_000;

/**
 * The default curve's shape, pump's: virtual quote to raise target is
 * 30 : 85 SOL there, 6 : 17 here, so the price climbs ((V + T) / V)^2 = 14.7x
 * from the first trade to graduation. Blast's curve has no virtual tokens; the
 * unsold curve tokens burned at graduation play their part.
 */
export const LAUNCH_CURVE_SHAPE = Object.freeze({ virtual: 6, raise: 17 });
/** The default shape until 2026-12-03, virtual quote equal to the target: most coins launched before then have it. */
export const LAUNCH_FIRST_CURVE_SHAPE = Object.freeze({ virtual: 1, raise: 1 });
/** The default curve's share of the supply (`blankLaunchDraft`). */
const LAUNCH_DEFAULT_CURVE_BPS = 8_194;
/**
 * A launch on the defaults opens at $1,300 of FDV in every quote coin. About a fifth of its coins can never leave the
 * curve, so its market cap (`launchMarketCaps`) starts near $1,020 and graduates near $15,000 (Jose, 2026-12-24).
 * The curve opens at V / curve tokens per token, so its FDV is V / curve share: V is $1,300 x 81.94% and the raise is
 * 17/6 of that, about $3,000.
 */
const LAUNCH_DEFAULT_START_FDV_USD = 1_300;
/** The target before rounding and the 500-SUI minimum. */
export const LAUNCH_DEFAULT_RAISE_USD =
  (LAUNCH_DEFAULT_START_FDV_USD * LAUNCH_DEFAULT_CURVE_BPS * LAUNCH_CURVE_SHAPE.raise) / (BPS * LAUNCH_CURVE_SHAPE.virtual);

/**
 * Places a launch amount shows and rounds to in this quote: 4 for hashiBTC
 * (0.053, 0.0187), else 2. Never past `LAUNCH_AMOUNT_DECIMALS`, which a
 * saved draft must keep.
 */
export const launchAmountDecimals = (quoteType: string): number => Math.min(presaleTargetDecimals(quoteType), LAUNCH_AMOUNT_DECIMALS);

const significant = (value: number, digits: number): number => Number(value.toPrecision(digits));

/**
 * The default starting liquidity and raise target in a quote worth `quoteUsd`
 * dollars, at its live price, so every quote coin opens near the same market
 * cap. The target keeps 3 significant figures, so rounding moves the opening
 * market cap by under 1%. Starting liquidity keeps 4. Null without a price.
 */
export function launchDefaultAmounts(quoteType: string, quoteUsd: number): Pick<LaunchDraft, "virtual_quote" | "graduation_target"> | null {
  if (!(quoteUsd > 0)) return null;
  const places = launchAmountDecimals(quoteType);
  return launchAmountsForTarget(quoteType, Number(significant(LAUNCH_DEFAULT_RAISE_USD / quoteUsd, 3).toFixed(places)));
}

/**
 * The pair a raise target implies: the target, and the curve's shape for the
 * starting liquidity, to 4 significant figures. Null for a target the coin
 * cannot hold. One formula, so the page's own suggestion and a suggestion
 * raised to meet the raise floor are the same shape of curve — and so
 * `launchDraftStarted` can recognise either as the page's work rather than
 * the creator's.
 */
export function launchAmountsForTarget(quoteType: string, target: number): Pick<LaunchDraft, "virtual_quote" | "graduation_target"> | null {
  const places = launchAmountDecimals(quoteType);
  const raise = Number(target.toFixed(places));
  const virtual = Number(significant((raise * LAUNCH_CURVE_SHAPE.virtual) / LAUNCH_CURVE_SHAPE.raise, 4).toFixed(places));
  return raise > 0 && raise <= launchMaxAmount(quoteType) && virtual > 0 ? { virtual_quote: virtual, graduation_target: raise } : null;
}

/**
 * A new draft. The amounts stay empty until the page knows the quote's price
 * (`launchDefaultAmounts`). The split is the largest curve share whose pool
 * opens at the curve's last price on the default shape with Blast's 2.5% of
 * the tokens and 1.5% of the raise (model.test.ts derives it from the rules).
 */
export function blankLaunchDraft(quoteType: string): LaunchDraft {
  return {
    name: "",
    symbol: "",
    description: "",
    decimals: 9,
    burnable: true,
    sell_burn_bps: 0,
    quote_type: quoteType,
    virtual_quote: 0,
    graduation_target: 0,
    curve_bps: LAUNCH_DEFAULT_CURVE_BPS,
    pool_bps: 1_556,
    recipients: [],
    venue: "bluefin",
    pool_fee: 10_000,
    creator_fee_bps: 5_000,
    holders_fee_bps: 5_000,
    auto_lp_fee_bps: 0,
    burn_fee_bps: 0,
    fee_recipients: [],
    first_buy: 0,
    tagline: "",
    site: "",
    x_handle: "",
    telegram: "",
    docs_url: "",
    audit_url: "",
  };
}

// ---- the token split ----

/** The share of the raise the pool receives: all of it but Blast's (recipients take none). */
export const poolQuoteBps = (rules: Pick<LaunchRules, "protocol_quote_bps">): number => BPS - rules.protocol_quote_bps;

export type LaunchSplit = Readonly<{
  curve_bps: number;
  pool_bps: number;
  /** Remainder sent to 0xdead at graduation, separate from unsold curve tokens. */
  unallocated_bps: number;
  allocated_bps: number;
  protocol_bps: number;
  /** Projected sale and unsold inventory, both shares of the original supply. */
  sold_bps: number;
  unsold_bps: number;
}>;

export const sumBps = (rows: readonly { bps: number }[]): number => rows.reduce((sum, row) => sum + (row.bps || 0), 0);

export function launchSplit(draft: LaunchDraft, rules: Pick<LaunchRules, "protocol_meme_bps" | "protocol_quote_bps">): LaunchSplit {
  const allocated = sumBps(draft.recipients);
  const available = BPS - rules.protocol_meme_bps;
  const v = draft.virtual_quote;
  const t = draft.graduation_target;
  const sold = v > 0 && t > 0 ? Math.round((draft.curve_bps * t) / (v + t)) : 0;
  return {
    curve_bps: draft.curve_bps,
    pool_bps: draft.pool_bps,
    unallocated_bps: Math.max(0, available - draft.curve_bps - draft.pool_bps - allocated),
    allocated_bps: allocated,
    protocol_bps: rules.protocol_meme_bps,
    sold_bps: sold,
    unsold_bps: Math.max(0, draft.curve_bps - sold),
  };
}

/** The automatic 0xdead allocation uses one of the contract's recipient slots. */
export function launchRecipientLimit(draft: LaunchDraft, rules: LaunchRules): number {
  return LAUNCH_MAX_RECIPIENTS - Number(launchSplit(draft, rules).unallocated_bps > 0);
}

// ---- issues ----

export const LAUNCH_SECTIONS = ["coin", "curve", "split", "pool", "fees", "details", "buy"] as const;
export type LaunchSection = (typeof LAUNCH_SECTIONS)[number];
export type LaunchIssue = Readonly<{ section: LaunchSection; path: string; message: string }>;

export type LaunchIssueContext = Readonly<{ rules: LaunchRules; logoUrl: string | null }>;

export function pct(bps: number): string {
  const value = bps / 100;
  return `${Number.isInteger(value) ? value : Number(value.toFixed(2))}%`;
}

/** The quote's symbol for messages and labels. */
export function quoteSymbol(quoteType: string): string {
  return createQuoteOf(quoteType)?.symbol ?? "the quote coin";
}

/** Whether the venue offers this quote at any tier, and the tiers it offers. */
export function launchVenueTiers(rules: Pick<LaunchRules, "cetus_tiers" | "bluefin_options">, venue: LaunchVenue, quoteType: string): readonly (readonly [number, number])[] {
  return venue === "cetus"
    ? cetusTiersForQuote(quoteType, rules.cetus_tiers)
    : venueTiers("bluefin").filter(([spacing, fee]) => bluefinTierSupported(rules.bluefin_options, spacing, fee));
}

const SYMBOL = /^[A-Z][A-Z0-9_]*$/;
/** What is wrong with a wallet the contract pays: it takes a full address, never 0x0 (`errors::invalid_destination`). */
const recipientWalletIssue = (address: string): string | null => address ? payeeProblem(address) : "Add this wallet's Sui address";

/**
 * Everything left to fix before the launch can be published, in the form's
 * order. The server answers these on every read and refuses a publish plan
 * while any remain, so the page and the chain agree.
 */
type AddLaunchIssue = (section: LaunchSection, path: string, message: string) => void;

function validateLaunchCoin(draft: LaunchDraft, rules: LaunchRules, add: AddLaunchIssue, logoUrl: string | null): void {
  if (!logoUrl) add("coin", "logo", "Add a logo");
  if (!draft.name.trim()) add("coin", "name", "Add a name");
  if (!draft.symbol) add("coin", "symbol", "Add a ticker");
  else if (!SYMBOL.test(draft.symbol)) add("coin", "symbol", /^[A-Z]/.test(draft.symbol) ? "Letters, digits or _ only" : "Start with a letter");
  else if (isCoinPackageWord("launch", draft.symbol)) add("coin", "symbol", COIN_PACKAGE_WORD_ISSUE);
  if (!rules.meme_decimals.includes(draft.decimals)) add("coin", "decimals", `Decimals must be ${rules.meme_decimals.join(" or ")}`);
  if (draft.sell_burn_bps > LAUNCH_MAX_SELL_BURN_BPS) add("coin", "sell_burn_bps", "Sell burn can be at most 50%");

}

function validateLaunchCurve(draft: LaunchDraft, rules: LaunchRules, add: AddLaunchIssue): void {
  if (!rules.quotes.includes(draft.quote_type)) add("curve", "quote_type", "Can't raise in this coin now. Pick another");
  if (!(draft.virtual_quote > 0)) add("curve", "virtual_quote", "Set the starting liquidity");
  if (!(draft.graduation_target > 0)) add("curve", "graduation_target", "Set the raise target");

}

function validateLaunchSplit(draft: LaunchDraft, rules: LaunchRules, add: AddLaunchIssue): void {
  const split = launchSplit(draft, rules);
  if (draft.curve_bps < 1) add("split", "curve_bps", "Curve needs a share");
  if (draft.pool_bps < 1) add("split", "pool_bps", "Pool needs a share");
  draft.recipients.forEach((row, index) => {
    const walletIssue = recipientWalletIssue(row.address.trim());
    if (walletIssue) add("split", `recipients.${index}.address`, walletIssue);
    if (!(row.bps > 0)) add("split", `recipients.${index}.bps`, "Give this wallet a share");
  });
  const limit = launchRecipientLimit(draft, rules);
  if (draft.recipients.length > limit) add("split", "recipients", `Use all the supply, or at most ${limit} wallets`);
  const excess = split.curve_bps + split.pool_bps + split.protocol_bps + split.allocated_bps - BPS;
  if (excess > 0) add("split", "recipients", `The shares are ${pct(excess)} over 100%`);
}

function validateLaunchVenue(draft: LaunchDraft, rules: LaunchRules, add: AddLaunchIssue): void {
  const tiers = launchVenueTiers(rules, draft.venue, draft.quote_type);
  if (tiers.length === 0) add("pool", "venue", `${draft.venue === "cetus" ? "Cetus" : "Bluefin"} doesn't take ${quoteSymbol(draft.quote_type)}. Pick another venue`);
  else if (!tiers.some(([, fee]) => fee === draft.pool_fee)) add("pool", "pool_fee", "Pick another fee");

}

type CreatorFeeInput = Pick<LaunchDraft, "creator_fee_recipient" | "creator_x_handle">;

export function launchCreatorFeeRecipient(draft: CreatorFeeInput):
  | { kind: "publishing_wallet" | "account" | "invalid" }
  | { kind: "address"; address: string }
  | { kind: "x"; handle: string } {
  if (draft.creator_fee_recipient === undefined) {
    const legacy = draft.creator_x_handle?.trim();
    if (!legacy) return { kind: "account" };
    const handle = normalizeXHandle(legacy);
    return handle.ok && handle.value ? { kind: "x", handle: handle.value } : { kind: "invalid" };
  }
  const input = draft.creator_fee_recipient.trim();
  if (!input) return { kind: "publishing_wallet" };
  if (payeeProblem(input) === null) return { kind: "address", address: input.toLowerCase() };
  if (/^@[a-z0-9_]{1,15}$/i.test(input)) return { kind: "x", handle: input.slice(1) };
  return { kind: "invalid" };
}

/**
 * Every share of the pool fees a launch can set, as one number: the four the
 * form draws and the named recipients a draft may also carry. The guard below
 * and whatever screen shows the creator their total must count the same
 * things, or the screen says 80% while the chain takes 100%.
 */
export function launchFeeTotalBps(draft: Pick<LaunchDraft, "creator_fee_bps" | "holders_fee_bps" | "auto_lp_fee_bps" | "burn_fee_bps" | "fee_recipients">): number {
  return draft.creator_fee_bps + draft.holders_fee_bps + draft.auto_lp_fee_bps + draft.burn_fee_bps + sumBps(draft.fee_recipients);
}

function validateLaunchFees(draft: LaunchDraft, rules: LaunchRules, add: AddLaunchIssue): void {
  if (launchCreatorFeeRecipient(draft).kind === "invalid") {
    if (draft.creator_fee_recipient === undefined) add("fees", "creator_x_handle", "Enter a valid X handle");
    else {
      const input = draft.creator_fee_recipient.trim();
      const problem = payeeProblem(input) ?? NOT_AN_ADDRESS;
      add("fees", "creator_fee_recipient", problem === NOT_AN_ADDRESS && !input.startsWith("0x") ? "Enter a full Sui address or an @handle" : problem);
    }
  }
  const feeTotal = launchFeeTotalBps(draft);
  // Not the total again: every screen that shows this error shows the total
  // beside it, large, and saying 140% three times in one panel explains what
  // the number already said.
  if (feeTotal !== BPS) add("fees", "fee_total", "Make the shares add up to 100%");
  if (draft.fee_recipients.length > LAUNCH_MAX_RECIPIENTS) add("fees", "fee_recipients", `At most ${LAUNCH_MAX_RECIPIENTS} fee recipients`);
  const seen = new Set<string>();
  draft.fee_recipients.forEach((row, index) => {
    const address = row.address.trim().toLowerCase();
    const walletIssue = recipientWalletIssue(address);
    if (walletIssue) add("fees", `fee_recipients.${index}.address`, walletIssue);
    else if (seen.has(address)) add("fees", `fee_recipients.${index}.address`, "Each fee recipient needs its own wallet");
    seen.add(address);
    if (!(row.bps > 0)) add("fees", `fee_recipients.${index}.bps`, "Give this wallet a share");
  });

}

function validateLaunchDetails(draft: LaunchDraft, rules: LaunchRules, add: AddLaunchIssue): void {
  if (!normalizeSaleTagline(draft.tagline, 80).ok) add("details", "tagline", "Shorten the short description");
  for (const [key, message] of [["site", "Website isn't a web address"], ["docs_url", "Docs isn't a web address"], ["audit_url", "Audit report isn't a web address"]] as const) {
    if (!normalizeSaleLink(draft[key]).ok) add("details", key, message);
  }
  if (!normalizeXHandle(draft.x_handle).ok) add("details", "x_handle", "Use the handle without the @");
  if (!normalizeTelegram(draft.telegram).ok) add("details", "telegram", "Add the group name after t.me/");

}

function validateLaunchBuy(draft: LaunchDraft, rules: LaunchRules, add: AddLaunchIssue, issues: readonly LaunchIssue[]): void {
  // "fees" belongs in this list for the same reason as the rest: a 90% fee
  // split makes `firstBuyMemeOut` read a draft the contracts would never
  // accept, and it answered with "This first buy can't go through" about a
  // first buy that is fine. Nothing is wrong with it until the fees are.
  if (draft.first_buy > 0 && !issues.some((issue) => ["curve", "split", "pool", "coin", "fees"].includes(issue.section))) {
    try {
      if (firstBuyMemeOut(draft, rules) <= 0n) add("buy", "first_buy", "Too small to buy anything. Raise it");
    } catch {
      add("buy", "first_buy", "This first buy can't go through. Change it");
    }
  }
  if (draft.first_buy < 0) add("buy", "first_buy", "The first buy can't be negative");
}

export function launchIssues(draft: LaunchDraft, context: LaunchIssueContext): LaunchIssue[] {
  const issues: LaunchIssue[] = [];
  const add: AddLaunchIssue = (section, path, message) => { issues.push({ section, path, message }); };
  validateLaunchCoin(draft, context.rules, add, context.logoUrl);
  validateLaunchCurve(draft, context.rules, add);
  validateLaunchSplit(draft, context.rules, add);
  validateLaunchVenue(draft, context.rules, add);
  validateLaunchFees(draft, context.rules, add);
  validateLaunchDetails(draft, context.rules, add);
  validateLaunchBuy(draft, context.rules, add, issues);
  return issues;
}

// ---- strict parsing ----

export class LaunchDraftShapeError extends Error {
  readonly field: string;
  constructor(field: string) {
    super(`Invalid launch draft field: ${field}`);
    this.field = field;
  }
}

const KEYS = Object.keys(blankLaunchDraft("")) as readonly (keyof LaunchDraft)[];

function field<T>(schema: z.ZodType<T>, value: unknown, name: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new LaunchDraftShapeError(name);
  return parsed.data;
}

const text = (value: unknown, max: number, name: string) => field(z.string().max(max), value, name);
const bps = (value: unknown, name: string) => field(z.number().int().min(0).max(BPS), value, name);
const amount = (value: unknown, name: string, quoteType: string) => {
  const parsed = field(z.number(), value, name);
  if (!validLaunchAmount(parsed, quoteType)) throw new LaunchDraftShapeError(name);
  return parsed;
};

function recipients(value: unknown, name: string): LaunchRecipient[] {
  return field(z.array(z.unknown()).max(LAUNCH_MAX_RECIPIENTS), value, name).map((entry, index) => {
    const row = field(z.strictObject({ label: z.unknown(), address: z.unknown(), bps: z.unknown() }), entry, `${name}.${index}`);
    return {
      label: text(row.label, LAUNCH_LABEL_MAX, `${name}.${index}.label`),
      address: text(row.address, 66, `${name}.${index}.address`),
      bps: bps(row.bps, `${name}.${index}.bps`),
    };
  });
}

/**
 * Reads a launch draft strictly: exactly its keys, each of its type and
 * bound, so a stored draft always converts exactly to the contract's
 * arguments. Unfinished values are not shape errors; `launchIssues` lists them.
 */
export function parseLaunchDraft(value: unknown): LaunchDraft {
  const raw = field(z.record(z.string(), z.unknown()), value, "draft");
  const keys = Object.keys(raw).filter((key) => key !== "creator_x_handle" && key !== "creator_fee_recipient");
  if (Object.hasOwn(raw, "creator_fee_recipient") && Object.hasOwn(raw, "creator_x_handle")) throw new LaunchDraftShapeError("creator_fee_recipient");
  const creatorFeeInput = Object.hasOwn(raw, "creator_fee_recipient")
    ? text(raw.creator_fee_recipient, LAUNCH_CREATOR_RECIPIENT_MAX, "creator_fee_recipient").trim()
    : undefined;
  if (keys.length !== KEYS.length || !KEYS.every((key) => Object.hasOwn(raw, key))) throw new LaunchDraftShapeError("draft");
  const creatorXInput = Object.hasOwn(raw, "creator_x_handle")
    ? text(raw.creator_x_handle, LAUNCH_HANDLE_MAX, "creator_x_handle").trim()
    : "";
  const normalizedCreatorX = normalizeXHandle(creatorXInput);
  // Keep invalid input in the draft so publishing can ask the launcher to fix it.
  const creatorXHandle = normalizedCreatorX.ok ? normalizedCreatorX.value ?? creatorXInput : creatorXInput;
  const symbol = text(raw.symbol, LAUNCH_SYMBOL_MAX, "symbol");
  field(z.string().regex(/^[A-Z0-9_]*$/), symbol, "symbol");
  // The coin decides how large an amount may be, so it is read first.
  const quoteType = field(z.string().max(512), raw.quote_type, "quote_type");
  return {
    name: text(raw.name, LAUNCH_NAME_MAX, "name"),
    symbol,
    description: text(raw.description, LAUNCH_DESCRIPTION_MAX, "description"),
    decimals: field(z.number().int().min(0).max(18), raw.decimals, "decimals"),
    burnable: field(z.boolean(), raw.burnable, "burnable"),
    sell_burn_bps: field(z.number().int().min(0).max(LAUNCH_MAX_SELL_BURN_BPS), raw.sell_burn_bps, "sell_burn_bps"),
    quote_type: quoteType,
    virtual_quote: amount(raw.virtual_quote, "virtual_quote", quoteType),
    graduation_target: amount(raw.graduation_target, "graduation_target", quoteType),
    curve_bps: bps(raw.curve_bps, "curve_bps"),
    pool_bps: bps(raw.pool_bps, "pool_bps"),
    recipients: recipients(raw.recipients, "recipients"),
    venue: field(z.enum(MIGRATOR_VENUES), raw.venue, "venue"),
    pool_fee: field(z.number().int().min(1).max(1_000_000), raw.pool_fee, "pool_fee"),
    creator_fee_bps: bps(raw.creator_fee_bps, "creator_fee_bps"),
    ...(creatorFeeInput !== undefined ? { creator_fee_recipient: creatorFeeInput } : {}),
    ...(creatorXHandle ? { creator_x_handle: creatorXHandle } : {}),
    holders_fee_bps: bps(raw.holders_fee_bps, "holders_fee_bps"),
    auto_lp_fee_bps: bps(raw.auto_lp_fee_bps, "auto_lp_fee_bps"),
    burn_fee_bps: bps(raw.burn_fee_bps, "burn_fee_bps"),
    fee_recipients: recipients(raw.fee_recipients, "fee_recipients"),
    first_buy: amount(raw.first_buy, "first_buy", quoteType),
    tagline: text(raw.tagline, 160, "tagline"),
    site: text(raw.site, LAUNCH_LINK_MAX, "site"),
    x_handle: bareXHandle(text(raw.x_handle, LAUNCH_LINK_MAX, "x_handle")).slice(0, LAUNCH_HANDLE_MAX),
    telegram: bareTelegram(text(raw.telegram, LAUNCH_LINK_MAX, "telegram")).slice(0, LAUNCH_HANDLE_MAX),
    docs_url: text(raw.docs_url, LAUNCH_LINK_MAX, "docs_url"),
    audit_url: text(raw.audit_url, LAUNCH_LINK_MAX, "audit_url"),
  };
}

/** Old saved drafts keep their former pool allocation; new API writes stay strict. */
export function parseStoredLaunchDraft(value: unknown, rules: Pick<LaunchRules, "protocol_meme_bps">): LaunchDraft {
  const raw = field(z.record(z.string(), z.unknown()), value, "draft");
  if (Object.hasOwn(raw, "pool_bps")) return parseLaunchDraft(raw);
  const legacy = parseLaunchDraft({ ...raw, pool_bps: 0 });
  return parseLaunchDraft({
    ...legacy,
    pool_bps: Math.max(0, BPS - rules.protocol_meme_bps - legacy.curve_bps - sumBps(legacy.recipients)),
  });
}

export function sameLaunchDraft(a: LaunchDraft, b: LaunchDraft): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// ---- conversion to the contract's arguments ----

/** Whole coins (at most `LAUNCH_AMOUNT_DECIMALS` places) as atomic units of a coin with `decimals`. */
export function toAtomic(value: number, decimals: number): bigint {
  const [whole, fraction = ""] = value.toFixed(Math.min(decimals, LAUNCH_AMOUNT_DECIMALS)).split(".");
  const scaled = BigInt(whole!) * 10n ** BigInt(decimals);
  const places = Math.min(decimals, LAUNCH_AMOUNT_DECIMALS);
  const kept = fraction.slice(0, places).padEnd(places, "0");
  return scaled + (places > 0 ? BigInt(kept) * 10n ** BigInt(decimals - places) : 0n);
}

/** The quote a draft raises in, or null for one this app does not format. */
export function launchQuote(draft: Pick<LaunchDraft, "quote_type">): CreateQuote | null {
  return createQuoteOf(draft.quote_type);
}

export type LaunchArguments = Readonly<{
  virtualQuote: bigint;
  graduationTarget: bigint;
  allocationPlan: Readonly<{ curveMemeBps: bigint; lpMemeBps: bigint; lpQuoteBps: bigint; recipients: { recipient: { destination: string; vestingTerms: null }; memeBps: bigint; quoteBps: bigint }[] }>;
  lpFeeSplit: FeeSplit;
  tickSpacing: number;
  feeRate: bigint;
  firstBuy: bigint;
}>;

/** SUI spent in addition to gas, including the first buy only for a SUI-quoted launch. */
export function launchOwnSui(draft: LaunchDraft, rules: LaunchRules): bigint {
  const quote = launchQuote(draft);
  const firstBuy = quote?.quote_type === CREATE_SUI_QUOTE_TYPE ? toAtomic(draft.first_buy, quote.decimals) : 0n;
  return BigInt(rules.creation_fee) + firstBuy;
}

/** The SDK arguments a finished draft converts to; throws for a draft with issues. */
export function launchArguments(draft: LaunchDraft, rules: LaunchRules): LaunchArguments {
  const quote = launchQuote(draft);
  if (!quote) throw new Error("The draft's quote cannot be converted");
  const tier = launchVenueTiers(rules, draft.venue, draft.quote_type).find(([, fee]) => fee === draft.pool_fee);
  if (!tier) throw new Error("The draft's pool tier is not offered");
  return {
    virtualQuote: toAtomic(draft.virtual_quote, quote.decimals),
    graduationTarget: toAtomic(draft.graduation_target, quote.decimals),
    allocationPlan: launchAllocationPlan(draft, rules),
    lpFeeSplit: launchFeeSplit({
      creatorBps: BigInt(draft.creator_fee_bps),
      autoLpBps: BigInt(draft.auto_lp_fee_bps),
      rewardsBps: BigInt(draft.holders_fee_bps),
      burnBps: BigInt(draft.burn_fee_bps),
      recipients: draft.fee_recipients.map((row) => ({ destination: row.address.trim().toLowerCase(), bps: BigInt(row.bps) })),
    }),
    tickSpacing: tier[0],
    feeRate: BigInt(tier[1]),
    firstBuy: toAtomic(draft.first_buy, quote.decimals),
  };
}

function launchAllocationPlan(draft: LaunchDraft, rules: LaunchRules): LaunchArguments["allocationPlan"] {
  const split = launchSplit(draft, rules);
  const recipients = draft.recipients.map((row) => ({ recipient: { destination: row.address.trim().toLowerCase(), vestingTerms: null }, memeBps: BigInt(row.bps), quoteBps: 0n }));
  if (split.unallocated_bps > 0) recipients.push({ recipient: { destination: LAUNCH_DEAD_ADDRESS, vestingTerms: null }, memeBps: BigInt(split.unallocated_bps), quoteBps: 0n });
  return { curveMemeBps: BigInt(split.curve_bps), lpMemeBps: BigInt(split.pool_bps), lpQuoteBps: BigInt(poolQuoteBps(rules)), recipients };
}

// ---- figures ----

export type LaunchFigures = Readonly<{
  /** Market caps in whole Quote coins: at the first trade, at graduation on the curve, and as the pool opens. */
  opening: number;
  terminal: number;
  pool: number;
  /** What the pool opens with: whole Quote coins and whole tokens. */
  poolQuote: number;
  poolTokens: number;
}>;

/**
 * A launch's market caps in quote atoms: at its first trade, as its curve fills and as its pool opens. The SDK's
 * valuations price every coin minted; a market cap leaves out the coins the curve can never sell, from the first trade
 * on, so it stays where it is when graduation takes them away.
 */
export function launchMarketCaps(economics: LaunchEconomics, memeDecimals: number): Readonly<{ opening: bigint; terminal: bigint; pool: bigint }> {
  const supply = memeAtomicSupply(memeDecimals);
  const cap = (valuation: bigint) => (valuation * (supply - economics.terminalCurveMeme)) / supply;
  return { opening: cap(economics.openingValuation), terminal: cap(economics.curveTerminalValuation), pool: cap(economics.dexOpeningValuation) };
}

/**
 * The launch's figures as the SDK derives them from the plan the draft
 * builds (`deriveLaunchEconomics`), or null while the draft can't build one.
 */
export function launchFigures(draft: LaunchDraft, rules: LaunchRules): LaunchFigures | null {
  const quote = launchQuote(draft);
  const split = launchSplit(draft, rules);
  if (!quote || !(draft.virtual_quote > 0) || !(draft.graduation_target > 0) || split.curve_bps < 1 || split.pool_bps < 1 || draft.recipients.some((row) => !(row.bps >= 0))) return null;
  try {
    const preview = { ...draft, recipients: draft.recipients.map((row, index) => ({ ...row, address: `0x${(index + 1).toString(16).padStart(64, "0")}` })) };
    const plan = addProtocolAllocation(launchAllocationPlan(preview, rules), { memeBps: BigInt(rules.protocol_meme_bps), quoteBps: BigInt(rules.protocol_quote_bps) });
    const economics = deriveLaunchEconomics({
      atomicSupply: memeAtomicSupply(draft.decimals),
      allocationPlan: plan,
      virtualQuote: toAtomic(draft.virtual_quote, quote.decimals),
      graduationTarget: toAtomic(draft.graduation_target, quote.decimals),
    });
    const coins = (atomic: bigint, decimals: number) => Number(atomic) / 10 ** decimals;
    const caps = launchMarketCaps(economics, draft.decimals);
    return {
      opening: coins(caps.opening, quote.decimals),
      terminal: coins(caps.terminal, quote.decimals),
      pool: coins(caps.pool, quote.decimals),
      poolQuote: coins(economics.liquidityQuote, quote.decimals),
      poolTokens: coins(economics.liquidityMeme, draft.decimals),
    };
  } catch {
    return null;
  }
}

/**
 * The first buy's exact output in atomic tokens on the curve's starting
 * state, or 0 for none. Before `share` no one else can trade, so the
 * server passes it as the buy's minimum and the page shows it.
 */
export function firstBuyMemeOut(draft: LaunchDraft, rules: LaunchRules): bigint {
  const args = launchArguments(draft, rules);
  if (args.firstBuy === 0n) return 0n;
  const plan = addProtocolAllocation(args.allocationPlan, { memeBps: BigInt(rules.protocol_meme_bps), quoteBps: BigInt(rules.protocol_quote_bps) });
  return previewBuy({
    memeReserve: apportionMeme(plan, memeAtomicSupply(draft.decimals)).curve,
    realQuoteReserve: 0n,
    virtualQuote: args.virtualQuote,
    graduationTarget: args.graduationTarget,
    quoteFeeBps: BigInt(rules.quote_fee_bps),
    memeFeeBps: BigInt(rules.meme_fee_bps),
  }, args.firstBuy).memeOutNet;
}
