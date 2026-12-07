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

/** A letter on the raised fill, for a coin with no brand colour or logo (the board's `tok` default). */
export const PLAIN_TILE_BG = "var(--c-fill-hi,#232329)";
export const PLAIN_TILE_FG = "var(--c-ink,#F5F5F7)";

/** Mayan's chains and Sui as the board paints them (Main.dc.html `CHS`, `SUIC`): letter, brand fill, letter colour. */
export const CHAIN_TILE: Readonly<Record<string, BridgeTile>> = {
  base: { letter: "B", bg: "#0052FF", fg: "#FFFFFF" },
  ethereum: { letter: "E", bg: "#627EEA", fg: "#FFFFFF" },
  arbitrum: { letter: "A", bg: "#28A0F0", fg: "#FFFFFF" },
  optimism: { letter: "O", bg: "#FF0420", fg: "#FFFFFF" },
  polygon: { letter: "P", bg: "#8247E5", fg: "#FFFFFF" },
  solana: { letter: "S", bg: "#9945FF", fg: "#FFFFFF" },
  avalanche: { letter: "A", bg: "#E84142", fg: "#FFFFFF" },
  linea: { letter: "L", bg: "#121212", fg: "#61DFFF" },
  unichain: { letter: "U", bg: "#F50DB4", fg: "#FFFFFF" },
  hyperevm: { letter: "H", bg: "#0F3933", fg: "#97FCE4" },
  monad: { letter: "M", bg: "#836EF9", fg: "#FFFFFF" },
  sui: { letter: "S", bg: "#4DA2FF", fg: "#FFFFFF" },
};

/** Coins the board paints with brand colours when there is no logo (Main.dc.html `TK`). */
const COIN_TILE: Readonly<Record<string, BridgeTile>> = {
  USDT: { letter: "T", bg: "#26A17B", fg: "#FFFFFF" },
  SOL: { letter: "S", bg: "#9945FF", fg: "#FFFFFF" },
  POL: { letter: "P", bg: "#8247E5", fg: "#FFFFFF" },
  AVAX: { letter: "A", bg: "#E84142", fg: "#FFFFFF" },
  HYPE: { letter: "H", bg: "#0F3933", fg: "#97FCE4" },
  MON: { letter: "M", bg: "#836EF9", fg: "#FFFFFF" },
  BONK: { letter: "B", bg: "#F8A21A", fg: "#FFFFFF" },
  JUP: { letter: "J", bg: "#1B2537", fg: "#C7F284" },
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
  metamask: "#F6851B",
  rabby: "#7084FF",
  "coinbase wallet": "#0052FF",
  phantom: "#AB9FF2",
  solflare: "#FC7227",
  backpack: "#E33E3F",
};

/** A wallet's letter tile: its brand colour, or the raised fill. */
export function walletTile(name: string): BridgeTile {
  const bg = WALLET_BG[name.trim().toLowerCase()];
  return bg ? { letter: name.trim().charAt(0).toUpperCase(), bg, fg: "#FFFFFF" } : { letter: name.trim().charAt(0).toUpperCase() || "W", bg: PLAIN_TILE_BG, fg: PLAIN_TILE_FG };
}
