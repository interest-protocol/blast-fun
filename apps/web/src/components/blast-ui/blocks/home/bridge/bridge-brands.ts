import { MAYAN_BRIDGE_NETWORK_IDS, MAYAN_BRIDGE_NETWORKS, type MayanBridgeNetwork } from "@blast/core/modules/social/contracts/mayan-bridge-chains.ts";

import { brandPaint } from "../../../artwork-colors.ts";
import { PAY_COIN_ICON } from "../../../coin-brand.ts";
import type { BridgeTile } from "./BridgeView.tsx";

export const BRIDGE_LOGO = {
  base: "/blast-ui/chains/base.svg",
  ethereum: "/blast-ui/chains/ethereum.svg",
  arbitrum: "/blast-ui/chains/arbitrum.svg",
  optimism: "/blast-ui/chains/optimism.svg",
  polygon: "/blast-ui/chains/polygon.svg",
  solana: "/blast-ui/chains/solana.svg",
  avalanche: "/blast-ui/chains/avalanche.svg",
  linea: "/blast-ui/chains/linea.png",
  unichain: "/blast-ui/chains/unichain.png",
  hyperevm: "/blast-ui/chains/hyperevm.png",
  monad: "/blast-ui/chains/monad.png",
  usdc: PAY_COIN_ICON.USDC,
  sui: PAY_COIN_ICON.SUI,
} as const;

/** The picture of the coin a chain pays its fees in. A chain that runs on Ethereum's coin shows that coin, never its own badge. */
export function nativeCoinLogo(chain: MayanBridgeNetwork): string {
  const usesEthereumCoin = MAYAN_BRIDGE_NETWORKS[chain].native === MAYAN_BRIDGE_NETWORKS.ethereum.native;
  return usesEthereumCoin ? BRIDGE_LOGO.ethereum : BRIDGE_LOGO[chain];
}

/** Local artwork by unit, for a figure's coin: each chain's own coin, and the two coins the bridge delivers on Sui. */
export const BRIDGE_UNIT_LOGO: ReadonlyMap<string, string> = new Map([
  ...Object.entries(PAY_COIN_ICON),
  ...MAYAN_BRIDGE_NETWORK_IDS.map((chain) => [MAYAN_BRIDGE_NETWORKS[chain].native, nativeCoinLogo(chain)] as const),
]);

/** A letter on the raised fill, for a coin with no brand colour or logo (the board's `tok` default). */
export const PLAIN_TILE_BG = "var(--board-tile-bg)";
export const PLAIN_TILE_FG = "var(--ink)";

/** Mayan's chains and Sui as the board paints them (Main.dc.html `CHS`, `SUIC`): letter, brand fill, letter colour. */
export const CHAIN_TILE: Readonly<Record<string, BridgeTile>> = {
  base: { letter: "B", bg: brandPaint.base, fg: brandPaint.white },
  ethereum: { letter: "E", bg: brandPaint.ethereum, fg: brandPaint.white },
  arbitrum: { letter: "A", bg: brandPaint.arbitrum, fg: brandPaint.white },
  optimism: { letter: "O", bg: brandPaint.optimism, fg: brandPaint.white },
  polygon: { letter: "P", bg: brandPaint.polygon, fg: brandPaint.white },
  solana: { letter: "S", bg: brandPaint.solana, fg: brandPaint.white },
  avalanche: { letter: "A", bg: brandPaint.avalanche, fg: brandPaint.white },
  linea: { letter: "L", bg: brandPaint.linea, fg: brandPaint.lineaInk },
  unichain: { letter: "U", bg: brandPaint.unichain, fg: brandPaint.white },
  hyperevm: { letter: "H", bg: brandPaint.hyperevm, fg: brandPaint.hyperevmInk },
  monad: { letter: "M", bg: brandPaint.monad, fg: brandPaint.white },
  sui: { letter: "S", bg: brandPaint.sui, fg: brandPaint.white },
};

/** Coins the board paints with brand colours when there is no logo (Main.dc.html `TK`). */
const COIN_TILE: Readonly<Record<string, BridgeTile>> = {
  USDT: { letter: "T", bg: brandPaint.tether, fg: brandPaint.white },
  SOL: { letter: "S", bg: brandPaint.solana, fg: brandPaint.white },
  POL: { letter: "P", bg: brandPaint.polygon, fg: brandPaint.white },
  AVAX: { letter: "A", bg: brandPaint.avalanche, fg: brandPaint.white },
  HYPE: { letter: "H", bg: brandPaint.hyperevm, fg: brandPaint.hyperevmInk },
  MON: { letter: "M", bg: brandPaint.monad, fg: brandPaint.white },
  BONK: { letter: "B", bg: brandPaint.bonk, fg: brandPaint.white },
  JUP: { letter: "J", bg: brandPaint.jupiter, fg: brandPaint.jupiterInk },
};

/** A coin's letter tile: its brand colours, or its first letter on the raised fill. */
export function coinTile(symbol: string): BridgeTile {
  return COIN_TILE[symbol.toUpperCase()] ?? { letter: symbol.charAt(0).toUpperCase(), bg: PLAIN_TILE_BG, fg: PLAIN_TILE_FG };
}

/** A chain's tile; an unknown chain gets its first letter on the raised fill. */
export function chainTile(key: string, name = key): BridgeTile {
  return CHAIN_TILE[key] ?? { letter: name.charAt(0).toUpperCase(), bg: PLAIN_TILE_BG, fg: PLAIN_TILE_FG };
}

/** Wallet brand colours the board uses in the wallet list (Main.dc.html `WALS`); letters are white. */
const WALLET_BG: Readonly<Record<string, string>> = {
  metamask: brandPaint.metamask,
  rabby: brandPaint.rabby,
  "coinbase wallet": brandPaint.base,
  phantom: brandPaint.phantom,
  solflare: brandPaint.solflare,
  backpack: brandPaint.backpack,
};

/** A wallet's letter tile: its brand colour, or the raised fill. */
export function walletTile(name: string): BridgeTile {
  const bg = WALLET_BG[name.trim().toLowerCase()];
  return bg ? { letter: name.trim().charAt(0).toUpperCase(), bg, fg: brandPaint.white } : { letter: name.trim().charAt(0).toUpperCase() || "W", bg: PLAIN_TILE_BG, fg: PLAIN_TILE_FG };
}
