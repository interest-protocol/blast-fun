import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { fromCatalog, type ListedCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { MIGRATOR_VENUES, type MigratorVenue as CreateVenue } from "@blast/core/modules/launchpad-contract/venues.ts";
import { SALE_TAGLINE_MAX, type SocialSaleCover } from "@blast/core/modules/social/contracts/sales-terms.ts";

// What a page needs of `create.ts` without building its checks: names, paths, limits and plain figures.

export const SOCIAL_CREATE_DRAFTS_ROUTE = "GET /api/social/me/drafts";
export const SOCIAL_CREATE_DRAFTS_PATH = "/api/social/me/drafts";
export const SOCIAL_CREATE_DRAFT_READ_ROUTE = "GET /api/social/me/drafts/{id}";
export const SOCIAL_CREATE_DRAFT_SAVE_ROUTE = "PUT /api/social/me/drafts/{id}";
export const SOCIAL_CREATE_DRAFT_DELETE_ROUTE = "DELETE /api/social/me/drafts/{id}";
export const SOCIAL_CREATE_DRAFT_LOGO_ROUTE = "PUT /api/social/me/drafts/{id}/logo";
/** A new logo for a coin that is already live: stored only; its creator then writes the URL on chain. */
export const SOCIAL_COIN_LOGO_ROUTE = "PUT /api/social/me/coin-logo";
export const SOCIAL_COIN_LOGO_PATH = "/api/social/me/coin-logo";
export const SOCIAL_CREATE_DRAFT_PUBLISH_ROUTE = "POST /api/social/me/drafts/{id}/publish";
export const SOCIAL_CREATE_DRAFT_COVER_ROUTE = "POST /api/social/me/drafts/{id}/cover";
export const SOCIAL_CREATE_DRAFT_COVER_DELETE_ROUTE = "DELETE /api/social/me/drafts/{id}/cover";
export const SOCIAL_CREATE_DRAFT_PUBLISHED_ROUTE = "POST /api/social/me/drafts/{id}/published";

/** `/api/social/me/drafts/{id}`. */
export function socialCreateDraftPath(id: string): string {
  return `${SOCIAL_CREATE_DRAFTS_PATH}/${encodeURIComponent(id)}`;
}

/** `/api/social/me/drafts/{id}/logo`. */
export function socialCreateDraftLogoPath(id: string): string {
  return `${socialCreateDraftPath(id)}/logo`;
}

/** `/api/social/me/drafts/{id}/publish`. */
export function socialCreateDraftPublishPath(id: string): string {
  return `${socialCreateDraftPath(id)}/publish`;
}

/** `/api/social/me/drafts/{id}/cover`. */
export function socialCreateDraftCoverPath(id: string): string {
  return `${socialCreateDraftPath(id)}/cover`;
}

/** `/api/social/me/drafts/{id}/published`. */
export function socialCreateDraftPublishedPath(id: string): string {
  return `${socialCreateDraftPath(id)}/published`;
}

/** A draft id: a lowercase UUID the client generates. */
export const CREATE_DRAFT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const CREATE_DRAFT_PAGE_DEFAULT_LIMIT = 20;
export const CREATE_DRAFT_PAGE_MAX_LIMIT = 50;
/** What Blast's Create page charges for a presale until the admin website sets a price (Jose, 2026-12-22: few of them, on purpose). */
export const PRESALE_FEE_DEFAULT_SUI = 10;
/** A page that shows the fee names this on its context read; one that does not would refuse the extra field. */
export const CREATE_PRESALE_FEE_CAPABILITY = "presale_fee";

/** A save body is at most 64 KiB (64 token and 64 raise recipients and 16 fee recipients fit in about 25 KiB). */
export const CREATE_DRAFT_BODY_LIMIT_BYTES = 64 * 1_024;
export const CREATE_LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
/** The largest logo upload (the design: "Use an image under 2 MB"). */
export const CREATE_LOGO_MAX_BYTES = 2 * 1_024 * 1_024;
export const CREATE_LOGO_SIDE = 512;
export const CREATE_LOGO_MIN_SIDE = 64;
export const CREATE_LOGO_REJECTIONS = ["type", "undecodable", "animated", "dimensions"] as const;
export type CreateLogoRejection = (typeof CREATE_LOGO_REJECTIONS)[number];

/** The mainnet USDC coin type a Create presale raises by default (normalized). */
export const CREATE_QUOTE_TYPE = USDC_COIN_TYPE;

/** R3-42: SUI's coin type (normalized), the other quote a sale can raise. */
export const CREATE_SUI_QUOTE_TYPE = SUI_COIN_TYPE;

/**
 * The play-money coins on mainnet, hidden from every list, price and feed. They are written here and not read from the
 * coin list, because hiding them must never depend on a list that was read: the filter stands in the text of about a
 * hundred statements (`read-model/test-markets.ts`).
 */
export const CREATE_TEST_SUI_QUOTE_TYPE = "0x963331df9a26c8674c33eb97655fe44807d5ff1aa4092bcbe2bdbe044b17b03d::test_sui::TEST_SUI";
export const TEST_SUI_COIN_TYPES: readonly string[] = [
  CREATE_TEST_SUI_QUOTE_TYPE,
  "0xbb95f095a7601a3500ee0a6983459a21ed1c91253ea2a2599eeb1e1ead76ef83::tsui::TSUI",
];

/** Quote coins valued at one USD per whole coin for presales. */
export const parQuoteTypes = fromCatalog(({ coins }): readonly string[] => coins.filter((coin) => coin.usdStable).map((coin) => coin.coinType));

/**
 * R3-42: a coin a creator can raise in: its type, symbol, decimals, name and the picker's subtitle (R3-86, the gate's
 * `QUOTE_SUB`: what the target and prices read in). `symbol` is plain text, not a union: nothing switches on the ticker.
 */
export type CreateQuote = Readonly<{ quote_type: string; symbol: string; decimals: number; name: string; note: string }>;

/** How many raise coins every client knows by number and by name. A later one needs `CREATE_CATALOG_QUOTES_CAPABILITY`. */
export const ORIGINAL_QUOTES = 7;

/**
 * Every coin with a raise number, in that order. Which of them a draft may pick **now** is the server's answer
 * (`CreateDraftResponse.quotes`), not this list: the deployed `CreationPolicy` must admit it, SUI needs an indexed
 * conversion price, and TEST_SUI needs the development opt-in.
 */
export const createQuotes = fromCatalog(({ raise }): readonly CreateQuote[] => raise.map(quoteOf));
/** What an older client receives: only the original coins. */
export const presaleQuotes = fromCatalog(({ raise }): readonly CreateQuote[] => raise.filter((coin) => coin.raiseOrder < ORIGINAL_QUOTES).map(quoteOf));
/** The raise coins an older client cannot read. */
export const catalogQuoteTypes = fromCatalog(({ raise }): readonly string[] => raise.filter((coin) => coin.raiseOrder >= ORIGINAL_QUOTES).map((coin) => coin.coinType));
/** Create's quote coin types, normalized: the few coins every coin page prices its dollar rate from. */
export const createQuoteTypes = fromCatalog((): ReadonlySet<string> => new Set(createQuotes().map((quote) => quote.quote_type)));

function quoteOf(coin: ListedCoin): CreateQuote {
  return { quote_type: coin.coinType, symbol: coin.symbol, decimals: coin.decimals, name: coin.name, note: quoteNote(coin) };
}

function quoteNote(coin: ListedCoin): string {
  if (coin.kind === "test") return "Fake coins for testing";
  return `Target and prices in ${coin.coinType === CREATE_QUOTE_TYPE ? "dollars" : coin.symbol}`;
}

/** The quote of a coin type, or null for one Create does not raise. */
export function createQuoteOf(quoteType: string): CreateQuote | null {
  // RPC type tags may omit leading zeros in the package address.
  const canonical = quoteType.replace(/^0x([a-fA-F0-9]{1,64})(?=::)/, (_, address: string) => `0x${address.toLowerCase().padStart(64, "0")}`);
  return createQuotes().find((quote) => quote.quote_type === canonical) ?? null;
}

/** The canonical asset supplying the display rate for this quote. */
export function quotePriceType(quoteType: string): string {
  const type = createQuoteOf(quoteType)?.quote_type ?? quoteType;
  return type === CREATE_TEST_SUI_QUOTE_TYPE ? CREATE_SUI_QUOTE_TYPE : type;
}

/** Whether one whole coin of this quote is shown as one dollar: every stable a coin can trade in, not only USDC. */
export function isParQuote(quoteType: string | null | undefined): boolean {
  return !!quoteType && parQuoteTypes().includes(quotePriceType(quoteType));
}

/** R3-42: the SUI row of `chain_read_v1.prices` the picker converts at (USD a whole SUI, and when it was taken). */
export type CreateQuotePrice = Readonly<{ usd_price: string; as_of_ms: number }>;

/** `MAX_PARTICIPANTS`: the most distinct wallets a sale admits. */
export const CREATE_MAX_WALLETS = 65_536;
/** `MAX_RECIPIENTS`: token or raise recipients. */
export const CREATE_MAX_RECIPIENTS = 64;
/** `MAX_FEE_RECIPIENTS`: LP-fee recipients besides holder rewards. */
export const CREATE_MAX_FEE_RECIPIENTS = 16;
export const CREATE_DECIMALS = [6, 9] as const;
/** The default precision, also used for older saved drafts. */
export const CREATE_TOKEN_DECIMALS = 9;
/** The largest whole-token supply whose atoms fit in a u64. */
export function createMaxSupply(decimals: number): number {
  return Number(((1n << 64n) - 1n) / 10n ** BigInt(decimals));
}
/** Product bound on dollars (target, caps, minimums): keeps USDC atoms exact and far inside u64. */
export const CREATE_MAX_USD = 10_000_000_000;

/** Two-decimal quotes such as BLUB need larger unit counts for the same dollar target.
 * The draft already stores up to 10T units, or 10^15 atoms at this precision. */
export function presaleMaxTarget(quoteType: string): number {
  return createQuoteOf(quoteType)?.decimals === 2 ? CREATE_MAX_USD * 1_000 : CREATE_MAX_USD;
}

export const CREATE_CATALOG_QUOTES_CAPABILITY = "catalog_quotes";
export const CREATE_NAME_MAX = 32;
export const CREATE_SYMBOL_MAX = 10;
export const CREATE_TAGLINE_MAX = SALE_TAGLINE_MAX;
/** The longest typed website, docs or audit link a draft keeps (a stored link is at most `SALE_LINK_MAX`). */
export const CREATE_LINK_MAX = 512;
/** The longest typed X handle or Telegram name a draft keeps (a valid one is 15 or 32). */
export const CREATE_HANDLE_MAX = 64;
export const CREATE_LABEL_MAX = 20;
export const BPS_DENOMINATOR = 10_000;

export const CREATE_SALE_DAYS = [1, 3, 7, 14] as const;
export type CreateSaleDays = (typeof CREATE_SALE_DAYS)[number];
/**
 * The furthest a scheduled start may be from the time the draft is checked:
 * a later one is almost surely a typo, and until a sale opens Blast's
 * `FeeAdmin` may still change its rates (`set_protocol_fees`).
 */
export const CREATE_START_MAX_AHEAD_MS = 90 * 86_400_000;
/** The launch window: `MIN_LIQUIDITY_WINDOW_MS` is seven days. */
export const CREATE_LP_DAYS = [7, 14, 30] as const;
export type CreateLpDays = (typeof CREATE_LP_DAYS)[number];
/** When limits lift, in hours before the close. */
export const CREATE_LIFT_HOURS = [1, 6, 24] as const;
export type CreateLiftHours = (typeof CREATE_LIFT_HOURS)[number];
export { MIGRATOR_VENUES as CREATE_VENUES, type CreateVenue };
export const CREATE_ELIGIBILITY = ["open", "allowlist"] as const;
export type CreateEligibility = (typeof CREATE_ELIGIBILITY)[number];
export const CREATE_LIFT_ACCESS = ["eligible", "anyone"] as const;
export type CreateLiftAccess = (typeof CREATE_LIFT_ACCESS)[number];

/**
 * Cetus fixes one fee per tick spacing in its mainnet `GlobalConfig`
 * (`[tick spacing, fee in millionths]`, the design's fork snapshot of
 * 2026-09-24). `cetus::new` reads the fee for the spacing on chain.
 */
export const CETUS_TIERS: readonly (readonly [number, number])[] = Object.freeze([
  [2, 100], [4, 200], [6, 300], [8, 400], [10, 500], [20, 1_000], [30, 1_500], [40, 2_000], [60, 2_500],
  [80, 3_000], [100, 4_000], [120, 6_000], [160, 8_000], [200, 10_000], [220, 20_000], [260, 40_000],
].map((tier) => Object.freeze(tier as [number, number])));
/** Bluefin takes any spacing up to 400 and any fee up to 2%, so it offers the same pairs capped at 2% (`MAX_POOL_FEE_RATE`). */
export const BLUEFIN_TIERS: readonly (readonly [number, number])[] = Object.freeze(CETUS_TIERS.filter(([, fee]) => fee <= 20_000));

/** R3-25: the draft fields a save may omit (an older page's draft); `parseDraft` fills them. */
export const CREATE_DRAFT_OPTIONAL_KEYS = ["buyer_vesting", "decimals", "quote_type", "site", "x_handle", "telegram", "docs_url", "audit_url", "launch_when_filled", "start_ms"] as const;

/** R3-25: the draft's cover, written by the server (`…/cover`), with its upload's size (`SocialSaleCover`). */
export type CreateDraftCover = SocialSaleCover;

/** The allowlist a draft names, as the server read it when it was attached. */
export type CreateAllowlistSummary = Readonly<{
  allowlist_id: string;
  /** Merkle root, 64 lowercase hex digits. */
  root: string;
  leaf_count: number;
  /** The smallest and largest per-wallet cap, in whole coins of the list's quote. */
  min_cap: number;
  max_cap: number;
  /** R3-42: the coin the list's caps are in (the quote it was uploaded for); a draft raising another needs a new list. */
  quote_type: string;
  decimals?: number;
}>;

export const CREATE_SECTIONS = ["token", "links", "launch", "raise", "join", "split", "rsplit", "fees"] as const;
export type CreateSection = (typeof CREATE_SECTIONS)[number];

/** One thing to fix before publishing: its section, the field it is about, and the design's words. */
export type CreateIssue = Readonly<{ section: CreateSection; path: string; message: string }>;

/** Blast's rates, which a new presale snapshots from the shared `FeePolicy`, in BPS. */
export type CreateFeePolicy = Readonly<{
  raise_bps: number;
  token_bps: number;
  lp_fee_meme_bps: number;
  lp_fee_quote_bps: number;
  /** `chain`: read from the deployed `FeePolicy`; `config`: `SOCIAL_CREATE_FEE_POLICY` or the defaults, before the deploy. */
  source: "chain" | "config";
}>;

/** Why publishing is off. Each is safe to show and to log. */
export const CREATE_PUBLISH_BLOCKERS = [
  // The published mainnet deployment is unavailable for signing.
  "presale_not_deployed",
  // The presale coin template must publish a sealed zero-supply treasury cap.
  "coin_template_missing",
  // The draft vests a share and the selected SDK cannot express vesting.
  "sdk_vesting_unsupported",
  // The deployed CreationPolicy does not admit the draft's quote (USDC or SUI) or this venue.
  "creation_policy",
  // The policy was read, but none of the offered raise coins is available.
  "quote_unavailable",
] as const;
export type CreatePublishBlocker = (typeof CREATE_PUBLISH_BLOCKERS)[number];

export type CreatePublishAvailability =
  | Readonly<{ available: true }>
  | Readonly<{ available: false; reasons: readonly CreatePublishBlocker[] }>;
