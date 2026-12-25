const RESERVED_COIN_IDENTITIES = new Set([
  "blast",
  "sui",
  "walrus",
  "wal",
  "usdc",
  "usdcoin",
  "usdt",
  "tether",
  "usdsui",
  "bitcoin",
  "btc",
  "ethereum",
  "eth",
  "solana",
  "sol",
]);

export function isReservedCoinIdentity(value: string): boolean {
  const normalized = value.normalize("NFKC").replace(/[\s\p{Default_Ignorable_Code_Point}]/gu, "").toLowerCase();
  return RESERVED_COIN_IDENTITIES.has(normalized);
}

/**
 * Names the coin's own Move package already uses. Its module is named after the ticker, so the SDK
 * cannot build a coin called one of these. A presale's coin and a launch's are two packages with
 * their own words: a word of the other one builds, and a coin already published with it must be able
 * to finish. `coin-template.test.ts` holds each list equal to what its package refuses.
 */
export const COIN_PACKAGE_WORDS: Readonly<Record<"presale" | "launch", ReadonlySet<string>>> = {
  presale: new Set(["finalize", "init", "new", "sender", "string", "transfer", "utf8"]),
  launch: new Set([
    "address", "creator_authority", "dummy_field", "from_bytes", "init", "launch_ticket", "new", "new_account",
    "new_address", "public_transfer", "sealed_treasury_cap", "sender", "string", "transfer", "tx_context", "utf8",
  ]),
};

export function isCoinPackageWord(coin: keyof typeof COIN_PACKAGE_WORDS, ticker: string): boolean {
  return COIN_PACKAGE_WORDS[coin].has(ticker.toLowerCase());
}

/** What the ticker's field says for one of those words. */
export const COIN_PACKAGE_WORD_ISSUE = "Sui uses this word itself";

/**
 * Names nobody can buy for a coin (`contracts/coin-names.ts`): major coins and
 * brands, Sui projects people would mistake for the real one, and Blast's own
 * words. A coin whose ticker is one of these cannot buy a name at all.
 */
const RESERVED_COIN_NAMES = new Set([
  ...RESERVED_COIN_IDENTITIES,
  "bnb", "xrp", "ripple", "doge", "dogecoin", "shib", "shiba", "ada", "cardano", "trx", "tron", "ton", "toncoin",
  "avax", "avalanche", "link", "chainlink", "dot", "polkadot", "ltc", "litecoin", "apt", "aptos", "near", "matic",
  "polygon", "pol", "arb", "arbitrum", "op", "optimism", "base", "hype", "hyperliquid", "trump", "melania", "pepe",
  "wif", "bonk", "usd", "usde", "dai", "fdusd", "pyusd", "wbtc", "weth", "steth", "cbbtc", "xbtc", "lbtc",
  "deep", "deepbook", "cetus", "navx", "navi", "scallop", "sca", "hasui", "afsui", "vsui", "spring", "springsui",
  "bluefin", "turbos", "kriya", "aftermath", "suins", "ns", "mysten", "slush", "suilend", "send", "wormhole", "pyth",
  "binance", "coinbase", "kraken", "okx", "bybit", "phantom", "metamask",
  "blastfun", "admin", "administrator", "official", "support", "help", "team", "staff", "mod", "moderator", "root",
  "system", "api", "app", "www", "docs", "coin", "coins", "token", "home", "new", "trending", "terms", "privacy",
  "presale", "referral", "settings", "null", "undefined", "test",
]);

export function isReservedCoinName(value: string): boolean {
  return RESERVED_COIN_NAMES.has(value.toLowerCase());
}

/**
 * Words that make a name read as someone's official channel, refused anywhere
 * in a name, whatever the ticker ("x69official", or a coin whose ticker is
 * BLASTSUPPORT). Words that hide inside ordinary ones ("team" in "steam") are
 * refused only as the whole part after the ticker ("x69team").
 */
const IMPERSONATION_WORDS = ["official", "support", "admin", "verified", "foundation", "helpdesk", "blast"];
const IMPERSONATION_ENDINGS = ["team", "staff", "api"];

/**
 * Whether a name reads as an official channel, or its letters after the ticker
 * spell, or start to spell, a reserved name: a coin with ticker `S` buying
 * `suiofficial`, `X69` buying `x69support`, or `SUINETWORK` buying
 * `suinetwork`. A ticker that is itself a longer, unreserved word keeps it
 * (`suix` for `SUIX`). Reserved words shorter than three letters are left to
 * the exact check, so ordinary names are not caught.
 */
export function isReservedCoinNameLead(name: string, stem: string): boolean {
  const value = name.toLowerCase();
  if (IMPERSONATION_WORDS.some((word) => value.includes(word))) return true;
  if (IMPERSONATION_ENDINGS.includes(value.slice(stem.length))) return true;
  for (const reserved of RESERVED_COIN_NAMES) {
    if (reserved.length < 3 || !value.startsWith(reserved)) continue;
    // A short ticker spelling a reserved name, or a long ticker that is a reserved name plus a brand-ish suffix.
    if (reserved.length > stem.length || BRAND_SUFFIXES.some((suffix) => value === reserved + suffix)) return true;
  }
  return false;
}

/** Endings that turn a reserved name into a would-be official one: `suinetwork`, `btclabs`. */
const BRAND_SUFFIXES = ["network", "labs", "dao", "chain", "protocol", "wallet", "bridge", "swap", "pay", "official", "team", "foundation", "help", "mod", "coin", "token"];
