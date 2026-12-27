import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

/**
 * Parchment's contracts on Sui, read on 27 December 2026. The two packages change with its upgrades, so a deployment can
 * name newer ones (`settings.ts`) without a release. The shared objects stay the same.
 */
export const PACKAGES = {
  core: "0xa971faa9a05b08a281f0140f4854782b6267a1c8aea98e12a6a9f6f201ef732e",
  trade: "0xb6332a2bd1ea20cb03a79a083c63f85ea2891a1f684b1ce331e886768ae6dd78",
} as const;
export type Packages = Readonly<Record<keyof typeof PACKAGES, string>>;

/** The package that first defined the account's types. It never changes. */
const TYPES = "0xb4d5d077a8997f8dcbfefe36dd61ec8f26dfa0f789ba83e81e55252fd30eb3a2";
export const ACCOUNT_CAP_TYPE = `${TYPES}::account::AccountCap`;
export const EVENTS = `${TYPES}::events`;

export type SharedObject = Readonly<{ objectId: string; initialSharedVersion: number }>;
export const EXCHANGE: SharedObject = { objectId: "0xbe3c5d2d066c8ec04b4f280fab7c560f78deff91c7abcbdb38a750b797c29c82", initialSharedVersion: 1070552445 };
export const CONFIG: SharedObject = { objectId: "0xc36e4f450d45380909f7828b56198298301961df4897d58c1889e6bdce77cccb", initialSharedVersion: 1070552439 };
export const CLOCK: SharedObject = { objectId: "0x6", initialSharedVersion: 1 };
export const USDC = USDC_COIN_TYPE;

export type Category = "crypto" | "stock" | "index" | "commodity" | "currency";
export type Market = SharedObject & Readonly<{ symbol: string; name: string; category: Category }>;

const market = (symbol: string, name: string, category: Category, objectId: string, initialSharedVersion: number): Market => ({ symbol, name, category, objectId, initialSharedVersion });

/** The markets the app offers. Parchment's answers carry no names, and a market that isn't here is never traded. */
export const MARKETS: readonly Market[] = [
  market("BNB", "BNB", "crypto", "0x23203557211c931fac840d11627ba2e0ca9220ff796eab2f9eb6d218936366b1", 1078846682),
  market("BTC", "Bitcoin", "crypto", "0x4b585cafc1fae794704f89da20e3b8e1b36457fbecb2fd5ca862163c9d8e0a85", 1070552449),
  market("COPPER", "Copper", "commodity", "0x417d4bac6163115a6575cbb4a974f361b11426715bcd8c266f18aaed959fcce7", 1109277851),
  market("ETH", "Ethereum", "crypto", "0x8abca86bff604c8077991d4d7bedb2d46f859574854849270544b7f68db363a4", 1070552449),
  market("EURUSD", "Euro / US dollar", "currency", "0xcc954332480deec195e93cbe3137e5c8a4a4bc58e2255123e8dd477b6085ea7f", 1159505801),
  market("GBPUSD", "British pound / US dollar", "currency", "0x37d7d51498b5a2f65dd0d91c3e8c16c55f76550a68e237e9dac197be8c8d60ef", 1159641553),
  market("GOLD", "Gold", "commodity", "0x4183d55ff1f43ac9ee5db9173a30843f6740bf01849a65628a2f1315eaf1b10d", 1070552449),
  market("GOOGL", "Alphabet", "stock", "0x99f43143a3884c6583037f3fa19a845ab86dbac5e6012278ca335eb48ded3d0d", 1070552449),
  market("HYPE", "Hyperliquid", "crypto", "0xca0cac90b1508bd16eb69ad778719ec3ef5b985125beba9971fcc88fd9ed3844", 1078846682),
  market("LIT", "Lighter", "crypto", "0x8a8ed13e1ff7f2fa283a66e7be8c5bd1e1c0a6f874302ab3db89fd61b97596e4", 1080576954),
  market("NEAR", "NEAR Protocol", "crypto", "0xa9e568fb20fd0a3b34ad95f8cde19c3989690f84bd4708021fb3e916ebbe6899", 1080576954),
  market("NVDA", "NVIDIA", "stock", "0xc3e291492338e7a7039013916437a13e125e3e9fb5d7c1249620fd925df1d14f", 1070552449),
  market("PUMP", "Pump.fun", "crypto", "0x753985569d6dcbcb3ea683e24d100ff92b3d4fd1561592fae142437d2d525750", 1080576954),
  market("SOL", "Solana", "crypto", "0x8349359d6b5965725a3f8bba88109be4f0361425eab88c06fd4be0ead99e7caf", 1070552449),
  market("SPCX", "SpaceX", "stock", "0xa7a043929b30c11bcd039861a861a350e33f14c9a4bfaf97ac94114adf604cc1", 1070552449),
  market("SUI", "Sui", "crypto", "0x4625d5847b1cbe326296b0fcf341d1ec2663285bd9b2c9fdbb18c42292329602", 1070552449),
  market("TSLA", "Tesla", "stock", "0xaed91f399323ceca3dbf06333ebbaa4d4b68e83510f7d23220149fafd99176f1", 1070552449),
  market("UNI", "Uniswap", "crypto", "0xfce2b2062b4473f13df6e7a3f4146661f9203b47ef112bc208e1561f07faf6e4", 1092806924),
  market("US500", "US 500", "index", "0xb4624c8f89f22add214a853a6e935164ce5a8681fae65332b1d0dc7ce580c93e", 1092806924),
  market("USDJPY", "US dollar / Japanese yen", "currency", "0x9564a5c8b53566cdf6afddb9b466e3bd978caf14ce079d42b3144266f6adfd78", 1159643763),
  market("XAG", "Silver", "commodity", "0x9f0d62999539529711d48a0061d8546083224d920861688e3220b48274a47864", 1108972310),
  market("XMR", "Monero", "crypto", "0xafb4951aebc343250f74f56e77d5f15f4d1756841ab5ceae20b1f7af20b29d2f", 1092806924),
  market("XRP", "XRP", "crypto", "0xa17f6fe0876766f7f19b976a83c9268d2d3318ccbec80e9ab0ac4a3f59775aed", 1078846682),
  market("ZEC", "Zcash", "crypto", "0x74c7efd38091cfc4f62e781e233993084b9b0f663615f8731a9afe5da15a7301", 1080576954),
];
