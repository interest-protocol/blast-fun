import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { ListedCoinRow } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { TEST_SUI_COIN_TYPES } from "@blast/core/modules/social/contracts/create.ts";

/**
 * The coin list tests run on. Every coin but SUI, USDC and the two test coins is made up: one for each shape a real entry has. Use these in
 * a new test instead of a real coin's address. No coin has raise number 3, so a reader that takes a coin by its place
 * in the list, and not by its number, finds the wrong one.
 */
const id = (tail: string) => `0x${tail.padStart(64, "0")}`;
/** High addresses: rows that tie are sorted by type, and the coins a test makes itself come before these. */
const coin = (tail: string) => `0xfc${tail.padStart(62, "0")}`;
const cetus = (tail: string) => `cetus:${id(tail)}`;
const bluefin = (tail: string) => `bluefin:${id(tail)}`;
const inSui = (key: string, role: "chart" | "tape" = "chart") => ({ key, quote_type: SUI_COIN_TYPE, role });
const inUsdc = (key: string, role: "chart" | "tape" = "chart") => ({ key, quote_type: USDC_COIN_TYPE, role });

const PLAIN = {
  kind: "ecosystem", category: "Sui ecosystem", chain_name: null, decimals: 9, dev: null, verified_team: false, verified_community: false,
  post_quantum: null, site_icon_url: null, metadata_id: null, raise_order: null, wallet_order: null, usd_stable: false, price_source: null, holders_tracked: true,
  tracking_started_at_ms: null, pools: [],
} as const satisfies Partial<ListedCoinRow>;

type Entry = Partial<ListedCoinRow> & Pick<ListedCoinRow, "coin_type" | "symbol" | "name">;

const ENTRIES: readonly Entry[] = [
  { coin_type: SUI_COIN_TYPE, symbol: "SUI", name: "Sui", site_icon_url: "/blast-ui/coins/sui.svg", metadata_id: "0x9258181f5ceac8dbffb7030890243caed69a9599d2886d957a9cb7656af3bdb3", raise_order: 0, wallet_order: 0, price_source: "pyth", pools: [inUsdc(cetus("a1")), inUsdc(bluefin("a2"), "tape")] },
  { coin_type: USDC_COIN_TYPE, symbol: "USDC", name: "USD Coin", decimals: 6, category: "Stablecoin", site_icon_url: "/blast-ui/coins/usdc.svg", metadata_id: "0x69b7a7c3c200439c1b5f3b19d7d495d5966d5f08de66c69276152f8db3992ec6", raise_order: 1, wallet_order: 1, usd_stable: true, price_source: "pyth" },
  /** A second dollar coin a creator may raise in. */
  { coin_type: `${coin("d1")}::buck::BUCK`, symbol: "BUCK", name: "Buck", decimals: 6, category: "Stablecoin", raise_order: 2, wallet_order: 2, usd_stable: true, price_source: "pyth" },
  /** Six decimals, two pools, holders not counted. This site draws it with a picture of its own. */
  { coin_type: `${coin("b1")}::brook::BROOK`, symbol: "BROOK", name: "Brook", decimals: 6, site_icon_url: "/blast-ui/coins/wal.webp", raise_order: 4, price_source: "pyth", holders_tracked: false, pools: [inSui(cetus("a3")), inSui(cetus("a4"), "tape")] },
  /** Priced in USDC, not in SUI. Its address is found by its first digits. */
  { coin_type: `0xfeed0bb2${"0".repeat(56)}::vaultbtc::VAULTBTC`, symbol: "vaultBTC", name: "Vault BTC", decimals: 8, category: "Bitcoin", raise_order: 5, price_source: "pyth", holders_tracked: false, tracking_started_at_ms: 1_796_500_000_000, pools: [inUsdc(bluefin("a5"))] },
  /** Counted from its own start. */
  { coin_type: `${coin("c1")}::bell::BELL`, symbol: "BELL", name: "Bell", verified_community: true, price_source: "pool", tracking_started_at_ms: 1_797_000_000_000, pools: [inSui(cetus("a6")), inSui(cetus("a7"), "tape")] },
  /** Its community published a post-quantum proof. */
  { coin_type: `${coin("c2")}::meow::MEOW`, symbol: "MEOW", name: "Meow Cat", decimals: 6, verified_community: true, post_quantum: "MeowProof11111111111111111111111111111111111", price_source: "pool", holders_tracked: false, tracking_started_at_ms: 1_797_100_000_000, pools: [inSui(cetus("a8"))] },
  /** Listed, with no tracked pool. */
  { coin_type: `${coin("c3")}::harbor::HARBOR`, symbol: "HARBOR", name: "Harbor Token" },
  { coin_type: `${coin("d2")}::tethered::TETHERED`, symbol: "suiTETHER", name: "Tethered", decimals: 6, category: "Stablecoin", usd_stable: true, price_source: "pyth" },
  { coin_type: `${coin("c4")}::leaf::LEAF`, symbol: "LEAF", name: "Leaf", category: "Community", raise_order: 7, price_source: "pool", holders_tracked: false, pools: [inSui(cetus("a9"))] },
  /** Two decimals: the coin that finds a rounding mistake. */
  { coin_type: `${coin("c5")}::cent::CENT`, symbol: "CENT", name: "Cent", decimals: 2, category: "Community", raise_order: 8, price_source: "pool", holders_tracked: false, pools: [inSui(cetus("aa"))] },
  /** Launched on the first Blast. Its picture is a file of this site. */
  { coin_type: `${coin("e1")}::oldie::OLDIE`, symbol: "OLDIE", name: "Oldie", icon_url: "/blast-ui/coins/v1-manifest.jpg", kind: "blast_v1", category: "Legacy", dev: id("f1"), verified_team: true, raise_order: 9, price_source: "pool", pools: [inSui(bluefin("ab")), inSui(cetus("ac"), "tape")] },
  { coin_type: `${coin("e2")}::visor::VISOR`, symbol: "Visor", name: "Blast Visor", kind: "blast_v1", category: "Legacy", dev: id("f2"), verified_team: true, price_source: "pool", pools: [inSui(cetus("ad"))] },
  /** Its name on chain is another one. */
  { coin_type: `${coin("c6")}::solo::SOLO`, symbol: "SOLO", name: "Just One Coin", chain_name: "JustOneCoin", decimals: 6, category: "Community", verified_community: true, raise_order: 10, price_source: "pool", pools: [inSui(cetus("ae"))] },
  { coin_type: TEST_SUI_COIN_TYPES[0]!, symbol: "TEST_SUI", name: "Test Sui", kind: "test", category: null, raise_order: 6 },
  { coin_type: TEST_SUI_COIN_TYPES[1]!, symbol: "TSUI", name: "Turtlesui", kind: "test", category: null },
];

/** As `chain_read_v1.listed_coins` sends them. */
export const LISTED_COIN_ROWS: readonly ListedCoinRow[] = ENTRIES.map((entry, position) => ({
  ...PLAIN,
  position,
  icon_url: `https://pictures.test/${entry.symbol.toLowerCase()}.png`,
  ...entry,
  pools: [...(entry.pools ?? [])],
}));

/** The view alone, for a test that starts the API on a database of a few tables: without a coin list it is never ready. */
export const LISTED_COINS_VIEW = `CREATE SCHEMA chain_read_v1;
  CREATE VIEW chain_read_v1.listed_coins AS
  SELECT * FROM jsonb_to_recordset($coins$${JSON.stringify(LISTED_COIN_ROWS)}$coins$)
    AS coin(${Object.keys(LISTED_COIN_ROWS[0]!).map((column) => `${column} jsonb`).join(", ")});`;

/** The long type of a listed coin of this fixture. */
export function listedType(symbol: string): string {
  const row = LISTED_COIN_ROWS.find((coin) => coin.symbol === symbol);
  if (!row) throw new Error(`The fixture lists no ${symbol}.`);
  return row.coin_type;
}
