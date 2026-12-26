import { coinDisplay } from "./coin-display";
import { coinMarks, coinPriority, coreCoin, curatedIdentity, fromCatalog, hasOddCharacter, listedTwin, preferredCoins, type ListedCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { atomsValue, px, qty, servedUsd } from "@blast/core/web/format.ts";
import type { SocialTransferFee, SocialWallet, SocialWalletCoin } from "@blast/core/web/contracts/coins.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE, walletCoinKey } from "@blast/core/lib/sui/coin-types.ts";
import type { WalletActionDraft } from "./wallet-action-draft";

/**
 * The coins sheet's view model (canonical UI §14): pure functions from the
 * wallet read to the strings the sheet renders, so every format and rule is
 * tested once. Copy is the design's unless noted (OA-13).
 */

/**
 * One screen of the sheet's stack: `dep` (Deposit), `trade:<key>`, and R3-33's `pickt:in|out` (the token
 * picker for one side of a trade). A trade names the coin you sell (`key`)
 * and, when it is not the default, the one you get (`out`); opened from one
 * coin's Buy or Sell, it keeps that coin in focus (`focus`, OA-48), which
 * names the screen `Buy KSTL` or `Sell KSTL`.
 */
export type CoinScreen =
  | Readonly<{ kind: "dep" }>
  | Readonly<{ kind: "pickt"; side: "in" | "out" }>
  | Readonly<{ kind: "trade"; key: string; out?: string; focus?: string; /** Home's ⚡: the amount Buy starts with, in `key`. */ amount?: string; /** Home's ⚡: the saved max slippage. */ slippageBps?: number }>;

/** A navigation snapshot restored after OAuth, never a transaction input. */
export function parseCoinScreen(value: unknown): CoinScreen | null {
  if (!value || typeof value !== "object" || !("kind" in value)) return null;
  switch (value.kind) {
    case "dep": return { kind: "dep" };
    case "pickt":
      return "side" in value && (value.side === "in" || value.side === "out") ? { kind: "pickt", side: value.side } : null;
    case "trade": return parseTradeScreen(value);
    default: return null;
  }
}

function parseTradeScreen(value: object): CoinScreen | null {
  if (!("key" in value) || typeof value.key !== "string" || !value.key) return null;
  if (("out" in value && typeof value.out !== "string") || ("focus" in value && typeof value.focus !== "string")) return null;
  return { kind: "trade", key: value.key, ...("out" in value ? { out: value.out as string } : {}), ...("focus" in value ? { focus: value.focus as string } : {}) };
}

export function coinDraftKey(kind: "open" | "trade", owner?: string): string {
  return owner ? `coins:page-${kind}:${owner}` : `coins:${kind}`;
}

export function parseSavedCoinScreen(screen: string | undefined): CoinScreen | null {
  if (!screen) return null;
  try { return parseCoinScreen(JSON.parse(screen)); }
  catch { return null; }
}

/** A coin of the Blast wallet as the sheet shows it. */
export type WalletCoinView = Readonly<{
  /** `usdc`, `sui`, or the presale id of a sale coin. */
  key: string;
  coinType: string;
  symbol: string;
  name: string;
  decimals: number;
  /** False when amounts can only be shown in base units. */
  metadataAvailable?: boolean;
  atoms: bigint;
  /** Whole coins, for display. */
  amount: number;
  /** USD per coin, or null without a fresh price. */
  price: number | null;
  /** The balance in USD, or null without a price. */
  value: number | null;
  iconUrl: string | null;
  /** Blast checked who is behind it, as the read that named it says; a listed coin's own marks are in the catalog. */
  verifiedTeam?: true;
  /** How many wallets hold it, where a list says so (the airdrop's holders). */
  holders?: number;
  round: boolean;
  /** A sale coin's presale: where it trades and its multiple since the presale. */
  presale: Readonly<{ presaleId: string; venue: string; trading: boolean; inPresale?: boolean; quoteSymbol?: string; quoteType?: string; multiple: number | null }> | null;
}>;

export type CoinOpening = Readonly<{ screen: CoinScreen; coins?: readonly WalletCoinView[]; walletDraft?: WalletActionDraft }>;
/** One page of the wallet's coins, and the read that brings it (`use-wallet.ts`). */
export type HoldingsPage = Readonly<{ coins: readonly WalletCoinView[]; total: number; page: number }>;
export type HoldingsLoader = (page: number, search: string, mode: string, signal: AbortSignal) => Promise<HoldingsPage>;
export type WalletCoinCatalogPage = Readonly<{ coins: readonly WalletCoinView[]; nextCursor: string | null }>;

/** Public metadata, without a wallet balance, so a swap can be composed before sign-in. */
export const PUBLIC_BASE_COINS: readonly WalletCoinView[] = [
  { key: "usdc", coinType: USDC_COIN_TYPE, symbol: "USDC", name: "USD Coin", decimals: 6, atoms: 0n, amount: 0, price: 1, value: null, iconUrl: null, round: true, presale: null },
  { key: "sui", coinType: SUI_COIN_TYPE, symbol: "SUI", name: "Sui", decimals: 9, atoms: 0n, amount: 0, price: null, value: null, iconUrl: null, round: true, presale: null },
];

/** Preferred choices exist before holdings load; callers still distinguish unknown balances. */
export const publicPreferredCoins = fromCatalog((): readonly WalletCoinView[] => preferredCoins().map(emptyCoinView));

/** A listed coin before the wallet is read. */
export function emptyCoinView(coin: ListedCoin): WalletCoinView {
  return {
    key: walletCoinKey(coin.coinType),
    coinType: coin.coinType, symbol: coin.symbol, name: coin.name, decimals: coin.decimals,
    atoms: 0n, amount: 0, price: coin.coinType === USDC_COIN_TYPE ? 1 : null, value: null,
    iconUrl: coin.logoUrl, round: true, presale: null,
  };
}

/** What a list says about who is behind a coin: its check, or for an unlisted one without it why its ticker cannot be trusted. */
export function rowMarks({ coinType, symbol, verifiedTeam }: Pick<WalletCoinView, "coinType" | "symbol" | "verifiedTeam">) {
  const { verified: byTeam, verifiedCommunity: community = false } = coinMarks(coinType, verifiedTeam);
  const verified = byTeam || community;
  return { community, verified, warning: verified ? undefined : tickerWarning(coinType, symbol) };
}

function tickerWarning(coinType: string, symbol: string): string | undefined {
  const twin = listedTwin(coinType, symbol);
  if (twin) return `This is not the ${twin.symbol} listed on Blast`;
  return !coreCoin(coinType) && hasOddCharacter(symbol) ? "This ticker has a character that is not A to Z or a number" : undefined;
}

/** A coin type's own name when nothing else names it: `0x2::sui::SUI` → `SUI`, `0x…::lp::LP<A, B>` → `LP`. */
export function coinTypeName(coinType: string): string {
  return coreCoin(coinType)?.symbol || coinType.replace(/<.*$/s, "").split("::").at(-1) || "Coin";
}

export function withPreferredCoins(coins: readonly WalletCoinView[]): WalletCoinView[] {
  return [...new Map([...publicPreferredCoins().map(coin => ({ ...coin, value: 0 })), ...coins].map(coin => [coin.coinType, coin])).values()];
}

/** A holding's dollars. Under half a cent it is served as `0.00`; with a price behind it, it is still worth something. */
function holdingValue(coin: SocialWalletCoin): number | null {
  if (coin.value_usd === null) return null;
  return Number(coin.usd_price) > 0 ? servedUsd(coin.value_usd, coin.atoms) : Number(coin.value_usd);
}

export function coinView(coin: SocialWalletCoin): WalletCoinView {
  const core = coreCoin(coin.coin_type);
  const fallback = coin.presale === null ? core : undefined;
  const decimals = coin.decimals ?? fallback?.decimals ?? null;
  const curated = curatedIdentity(coin.coin_type, coin.symbol, coin.decimals === null ? fallback?.name ?? coin.name : coin.name);
  const display = coinDisplay(coin.coin_type, curated.symbol, curated.name);
  const atoms = BigInt(coin.atoms);
  const key = coin.presale?.presale_id ?? walletCoinKey(coin.coin_type);
  return {
    key,
    coinType: coin.coin_type,
    symbol: display.symbol,
    name: decimals === null ? `${display.name} (base units)` : display.name,
    decimals: decimals ?? 0,
    metadataAvailable: decimals !== null,
    atoms,
    amount: atomsValue(atoms, decimals ?? 0) ?? 0,
    price: coin.usd_price === null ? null : Number(coin.usd_price),
    value: holdingValue(coin),
    iconUrl: coin.icon_url,
    round: key === "usdc" || key === "sui",
    ...(coin.verified_team && { verifiedTeam: true as const }),
    presale: coin.presale
      ? {
        presaleId: coin.presale.presale_id,
        venue: coin.presale.venue,
        trading: coin.presale.trading,
        multiple: coin.presale.multiple === null ? null : Number(coin.presale.multiple),
      }
      : null,
  };
}

/** The wallet's coins, in the read's order (USDC, SUI, sale coins by value); empty without a read. */
export function walletCoinViews(wallet: SocialWallet | null): WalletCoinView[] {
  if (!wallet?.coins) return [];
  return [...new Map([...wallet.coins, ...(wallet.listing?.extra_coins ?? [])].map(coin => [coin.coin_type, coinView(coin)])).values()];
}

/**
 * An amount and its unit or ticker, joined by a no-break space so they never
 * wrap apart (`9.5M PIP`); a long ticker still breaks inside itself.
 */
export const amountWith = (amount: string, symbol: string) => `${amount}\u00a0${symbol}`;

/** A coin list's total in USD, or null while one of its coins has no fresh price. */
function coinsValue(coins: readonly Pick<WalletCoinView, "value">[]): number | null {
  return coins.every((coin) => coin.value !== null) ? coins.reduce((total, coin) => total + (coin.value ?? 0), 0) : null;
}

/**
 * The whole wallet's dollars: the read's own total, else the sum of the shown coins. A served `0.00` over a coin that
 * is worth something reads as under a cent.
 */
export function walletTotal(served: string | null | undefined, coins: readonly Pick<WalletCoinView, "value">[]): number | null {
  if (served === undefined) return coinsValue(coins);
  return served === null ? null : servedUsd(served, coins.some((coin) => (coin.value ?? 0) > 0) ? 1n : 0n);
}

/**
 * A coin's dollar price as the gate's `px` writes it (`$3.42`, `$0.2109`,
 * `$0.000556`), a tiny price in the site's subscript form (`$0.0₆123`).
 */
export function priceText(value: number): string {
  return px(value);
}

// ---------- sending ----------

/** What a wallet that pays its own fee keeps back when it sends all its SUI (0.02 SUI; a transfer costs about a tenth of it). */
export const SUI_FEE_RESERVE_ATOMS = 20_000_000n;

/** Sui's minimum gasless transfer is 0.01 native USDC (six decimals). */
export const USDC_MIN_WITHDRAW_ATOMS = 10_000n;

/** The most a wallet can send of `coin`: everything, unless the wallet pays its fee from the SUI it sends. */
export function maxWithdrawAtoms(coin: WalletCoinView, fee: SocialTransferFee): bigint {
  if (fee === "wallet" && coin.key === "sui") return coin.atoms > SUI_FEE_RESERVE_ATOMS ? coin.atoms - SUI_FEE_RESERVE_ATOMS : 0n;
  return coin.atoms;
}

/** USD value descending, unpriced last; preferred/core identity then coin type break ties. */
export function compareHoldings(a: WalletCoinView, b: WalletCoinView): number {
  return (b.value ?? -1) - (a.value ?? -1) || coinPriority(a.coinType) - coinPriority(b.coinType) || a.coinType.localeCompare(b.coinType);
}

export function coinQuantity(amount: number): string {
  return amount > 0 && amount < 0.01 ? amount < 0.0001 ? "<0.0001" : amount.toLocaleString("en-US", { maximumFractionDigits: 4 }) : qty(amount);
}
