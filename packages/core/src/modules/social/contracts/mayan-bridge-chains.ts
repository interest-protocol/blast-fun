const BRIDGE_OUT_ORIGINS: readonly string[] = ["https://www.blast.fun", "https://dev.blast.fun"];

/** The sites that may send from Sui. Each also needs its own web flag, and the API its switch. */
export function isMayanBridgeOutOrigin(origin: string): boolean {
  return BRIDGE_OUT_ORIGINS.includes(origin);
}

const NATIVE_CONTRACT = "0x0000000000000000000000000000000000000000";

type Network = Readonly<{
  label: string;
  chainId: number;
  wormhole: number;
  domain: number;
  native: string;
  decimals: number;
  usdc: string;
}>;

/** Mayan Fast MCTP networks with quotes in both directions against Sui. */
export const MAYAN_BRIDGE_NETWORKS = {
  base: { label: "Base", chainId: 8453, wormhole: 30, domain: 6, native: "ETH", decimals: 18, usdc: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" },
  ethereum: { label: "Ethereum", chainId: 1, wormhole: 2, domain: 0, native: "ETH", decimals: 18, usdc: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" },
  arbitrum: { label: "Arbitrum", chainId: 42161, wormhole: 23, domain: 3, native: "ETH", decimals: 18, usdc: "0xaf88d065e77c8cc2239327c5edb3a432268e5831" },
  optimism: { label: "Optimism", chainId: 10, wormhole: 24, domain: 2, native: "ETH", decimals: 18, usdc: "0x0b2c639c533813f4aa9d7837caf62653d097ff85" },
  polygon: { label: "Polygon", chainId: 137, wormhole: 5, domain: 7, native: "POL", decimals: 18, usdc: "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359" },
  solana: { label: "Solana", chainId: 0, wormhole: 1, domain: 5, native: "SOL", decimals: 9, usdc: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" },
  avalanche: { label: "Avalanche", chainId: 43114, wormhole: 6, domain: 1, native: "AVAX", decimals: 18, usdc: "0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e" },
  linea: { label: "Linea", chainId: 59144, wormhole: 38, domain: 11, native: "ETH", decimals: 18, usdc: "0x176211869ca2b568f2a7d4ee941e073a821ee1ff" },
  unichain: { label: "Unichain", chainId: 130, wormhole: 44, domain: 10, native: "ETH", decimals: 18, usdc: "0x078d782b760474a361dda0af3839290b0ef57ad6" },
  hyperevm: { label: "HyperEVM", chainId: 999, wormhole: 47, domain: 19, native: "HYPE", decimals: 18, usdc: "0xb88339cb7199b77e23db6e890353e22632ba630f" },
  monad: { label: "Monad", chainId: 143, wormhole: 48, domain: 15, native: "MON", decimals: 18, usdc: "0x754704bc059f8c67012fed69bc8a327a5aafb603" },
} as const satisfies Record<string, Network>;

export type MayanBridgeNetwork = keyof typeof MAYAN_BRIDGE_NETWORKS;
export type MayanBridgeOutput = "native" | "USDC";

export const MAYAN_BRIDGE_NETWORK_IDS = Object.keys(MAYAN_BRIDGE_NETWORKS) as [MayanBridgeNetwork, ...MayanBridgeNetwork[]];

export function mayanBridgeOutput(chain: MayanBridgeNetwork, to: MayanBridgeOutput) {
  const network = MAYAN_BRIDGE_NETWORKS[chain];
  return to === "USDC"
    ? { contract: network.usdc, decimals: 6, symbol: "USDC" }
    : { contract: NATIVE_CONTRACT, decimals: network.decimals, symbol: network.native };
}
