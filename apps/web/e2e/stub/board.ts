/**
 * The e2e stub's seed board: the design board's first frame (Mobile.dc.html), row for row, plus the
 * address scheme the stub and the specs share. Pure data: the stub (bun) and the specs (node) both import it.
 * Row: [symbol, name, market cap, change %, progress %, age hours, links "xwt", verified, volume].
 * Verified as the board marks them: EMBER, STONE, GLINT and VELA.
 * Volume also picks HOT: a row whose volume is `HOT_VOLUME` or more is hot, which at the seeded
 * volumes is RAD, QUILL, TIDE, JADE, ONYX and REEF, as the board marks them. The read tests live
 * volume, not the seed, so a spec that trades a coin past the line sees its flame appear. The real
 * `hot` is the server's call on the coin's last five minutes (`packages/server/.../home/heat.ts`);
 * the stub only needs an absolute line, so that a lane can show no flame, one, or every row.
 */
// The presale pages' fixture sales (relative, as web tests import packages/core's fixtures).
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { fixtureSummaries } from "../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";

export type Lane = "new" | "graduating" | "graduated";
export type CoinKind = "bonding" | "graduating" | "graduated";
export type Seed = readonly [symbol: string, name: string, cap: number, change: number, progress: number, ageHours: number, links: string, verified: boolean, volume: number];

const m = (minutes: number) => minutes / 60;
export const SEEDS: Readonly<Record<Lane, readonly Seed[]>> = {
  new: [["MOON", "Paper Moon", 9400, 1.8, 24, m(2), "x", false, 900], ["PICO", "Pico", 6700, 5.3, 19, m(6), "xwt", false, 800], ["HALO", "Halo", 6400, 7.6, 18, m(13), "xw", false, 700], ["PLANET", "Little Planet", 4900, 1.5, 13, m(38), "xt", false, 600], ["RAD", "Radial", 12600, 2.9, 32, m(41), "xwt", false, 14300], ["EMBER", "Ember", 9700, -6.0, 17, m(45), "x", true, 500], ["FERN", "Fern", 7600, 0.8, 13, m(62), "x", false, 400], ["QUILL", "Quill", 17600, 4.8, 32, m(70), "xw", false, 12000], ["TIDE", "Tide", 13800, 0.2, 25, m(80), "x", false, 11000], ["MOSS", "Moss", 7500, 4.1, 13, m(95), "xw", false, 300], ["LARK", "Lark", 8700, -5.4, 15, m(125), "xwt", false, 250], ["DUNE", "Dune", 7000, 11.3, 12, m(135), "x", false, 200], ["WREN", "Wren", 6000, 5.6, 10, m(145), "w", false, 150]],
  graduating: [["SNOW", "Snowball", 52100, 5.8, 99, 9, "xwt", false, 4120], ["STONE", "Stone Cut", 48200, 80.1, 92, 24, "xw", true, 4000], ["GLINT", "Glint", 45800, 29.9, 87, 20, "xt", true, 3900], ["DRIFT", "Drift", 29000, -17.5, 81, 14, "x", false, 3800], ["PRISM", "Prism", 40600, 12.1, 77, 48, "xw", false, 3700], ["JADE", "Jade", 38800, 20.4, 73, 30, "xt", false, 33500], ["KELP", "Kelp", 37500, 14.9, 71, 28, "xw", false, 3600], ["LOOM", "Loom", 36400, 31.0, 69, 26, "t", false, 3500], ["MINT", "Mint", 35400, -2.1, 66, 22, "xt", false, 3400], ["NOVA", "Nova", 34400, 26.1, 65, 40, "xwt", false, 3300], ["ONYX", "Onyx", 33500, 15.4, 63, 44, "xwt", false, 30000], ["PINE", "Pine", 32600, -4.9, 61, 46, "xwt", false, 3200], ["REEF", "Reef", 31800, 26.7, 60, 50, "wt", false, 29000]],
  graduated: [["AUG", "August", 148000, 3.8, 100, 2, "x", false, 5200], ["NIGHT", "Night Shift", 86000, 0.4, 100, 6, "x", false, 5100], ["SUN", "Sun", 121000, -1.9, 100, 12, "x", false, 5000], ["VELA", "Vela", 94000, 6.3, 100, 25, "x", true, 4900], ["RCLUB", "RCLUB", 61800, -2.4, 100, 30, "x", false, 4800], ["YARN", "Yarn", 140000, 0.1, 100, 49, "x", false, 4700], ["ZEST", "Zest", 59000, -1.8, 100, 55, "x", false, 4600], ["BIRCH", "Birch", 119000, 2.2, 100, 73, "x", false, 4500], ["CEDAR", "Cedar", 86000, 7.4, 100, 80, "x", false, 4400], ["DELTA", "Delta", 77000, 7.3, 100, 97, "x", false, 4300], ["ECHO", "Echo", 66000, -3.8, 100, 101, "x", false, 4200], ["FJORD", "Fjord", 159000, -1.5, 100, 121, "x", false, 4100], ["GROVE", "Grove", 178000, 3.2, 100, 126, "x", false, 4000]],
};

/** Volume at or over this wears the flame in the stub read: at the seeded volumes, six rows and no other. */
export const HOT_VOLUME = 10_000;

/** Rows per lane in the read (the seed rows, then numbered extras). */
export const LANE_ROWS = 20;
export const LANES: readonly Lane[] = ["new", "graduating", "graduated"];
/** Each lane's coins are numbered from here: coin `n` has type `coinTypeOf(n, symbol)`. Coins added by a spec start at 300. */
export const LANE_BASE: Readonly<Record<Lane, number>> = { new: 0, graduating: 100, graduated: 200 };
export const ADDED_BASE = 300;
export const KIND_OF_LANE: Readonly<Record<Lane, CoinKind>> = { new: "bonding", graduating: "graduating", graduated: "graduated" };

const hex = (n: number) => n.toString(16).padStart(64, "0");
/** Coin `n`'s Move type; its struct names the ticker (the curve review reads the ticker from the type). */
export const coinTypeOf = (n: number, symbol: string) => {
  const name = symbol.toUpperCase().replace(/\W/g, "");
  return `0x${hex(n + 1)}::${name.toLowerCase()}::${name}`;
};
export const launchIdOf = (n: number) => `0x${hex(n + 9_000)}`;
export const poolOf = (coin: BoardCoin) => `${coin.lane === "graduated" ? "cetus" : "blast_curve"}:${launchIdOf(coin.n)}`;

/** A coin whose presale finished and opened its pool: no curve and no launch, its sale's id, and its pool's venue. */
export type PresaleOf = Readonly<{ presaleId: string; venue: string }>;
export type BoardCoin = Readonly<{ n: number; symbol: string; name: string; lane: Lane; kind: CoinKind; coinType: string; seed: Seed; extra: boolean; presale: PresaleOf | null }>;

/**
 * The presale coin with a pool: the presale fixtures' first trading sale (Kestrel, KSTL), with its sale's id and
 * venue as the presale pages show them. A spec adds it to the top of Graduated (`stub.addCoin({ lane: "graduated",
 * symbol: PRESALE_COIN })`), since the desktop lane draws only its first rows and the seed rows stay as drawn.
 * Home trades it on the swap, as a graduated coin.
 */
const TRADING_SALE = fixtureSummaries().find((sale) => sale.phase === "trading")!;
export const PRESALE = Object.freeze({ symbol: TRADING_SALE.symbol, name: TRADING_SALE.name, presaleId: TRADING_SALE.presale_id, venue: TRADING_SALE.venue });
export const PRESALE_COIN = PRESALE.symbol;

/** Row `i` of a lane: a seed row, or a numbered extra past the seeds (symbol = first four letters + i). */
export function seedCoin(lane: Lane, i: number): BoardCoin {
  const list = SEEDS[lane];
  const seed = list[i % list.length]!;
  const extra = i >= list.length;
  const n = LANE_BASE[lane] + i;
  const symbol = extra ? `${seed[0].slice(0, 4)}${i}` : seed[0];
  return { n, symbol, name: extra ? `${seed[1]} ${i}` : seed[1], lane, kind: KIND_OF_LANE[lane], coinType: coinTypeOf(n, symbol), seed, extra, presale: null };
}

/** Every coin of the seed board, by symbol. */
export const COINS: Readonly<Record<string, BoardCoin>> = Object.fromEntries(
  LANES.flatMap((lane) => Array.from({ length: LANE_ROWS }, (_, i) => seedCoin(lane, i))).map((coin) => [coin.symbol, coin]),
);

/** One coin of each kind, for "every kind of coin" checks. */
export const ONE_OF_EACH_KIND: Readonly<Record<CoinKind, string>> = { bonding: "MOON", graduating: "SNOW", graduated: "AUG" };

/**
 * The bonding-curve coin specs trade on the curve (quick buy, buy dialog, sell), next to AUG on a pool: its `Launch`
 * is on the stub chain (chain.ts) at `launchIdOf(n)`, opened at its board progress from packages/core's trade
 * fixture curve. Every curve coin of the board has one; this is the one the specs name.
 */
export const CURVE_COIN = "MOON";

/** The graduated coin the specs name: it trades on a pool. */
export const POOL_COIN = "AUG";

/**
 * The signed-in viewer the stub knows (wallet session and stub wallet share it). The stub wallet signs with
 * the Ed25519 key whose 32 secret bytes are all 0xe2: a public, throwaway test key that holds nothing.
 */
export const VIEWER_KEY = Ed25519Keypair.fromSecretKey(new Uint8Array(32).fill(0xe2));
export const VIEWER = Object.freeze({
  address: VIEWER_KEY.toSuiAddress(),
  publicKey: VIEWER_KEY.getPublicKey().toBase64(),
  callsign: "e2e_trader",
  displayName: "E2E Trader",
  accountId: "00000000-0000-4000-8000-0000000e2e01",
  /** The wallet session cookie the stub accepts (43 base64url characters; a local test value, not a secret). */
  sessionToken: "e2e-session-token-loopback-only-000000000000".slice(0, 43),
  walletName: "E2E Wallet",
});
