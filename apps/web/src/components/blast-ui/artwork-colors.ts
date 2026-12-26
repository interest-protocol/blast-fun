/** Fixed SVG paints for logos and illustrations, independent of the page theme. */
export const artworkColors = {
  white: "#fff",
  black: "#000",
  blastPink: "#FF4C98",
  suiBlue: "#4DA2FF",
  googleBlue: "#4285F4",
  googleGreen: "#34A853",
  googleYellow: "#FBBC05",
  googleRed: "#EA4335",
  goldStart: "#FFB23E",
  goldLight: "#FFF1B8",
  goldEnd: "#FFD45C",
  muted: "#98989F",
  gain: "#3FD38B",
  loss: "#FF6B7E",
  flame: "#FF8A3D",
  flameCore: "#FFE08A",
} as const;

/** Standalone share images cannot inherit the page's CSS custom properties. */
export const artworkWhite = "#FFFFFF";
export const cardCoinEdge = "#FFC7DF";
export const MEME_INK = { paper: "#30212B", muted: "#806372", punch: artworkColors.blastPink, kicker: "#A63869", up: "#117A43", down: "#D32F45", word: artworkColors.blastPink, veil: true };
export const NIGHT_INK = { paper: "#F8F5F7", muted: "#C1B5C8", punch: artworkColors.blastPink, kicker: "#EFA1C9", up: "#81CBA5", down: "#FF8DA6", word: "#F8F5F7", veil: false };
export const PINK_INK = { ...MEME_INK, paper: "#0D1117", muted: "#260D1B", punch: "#0D1117", kicker: "#260D1B", up: "#064829", down: "#65112E", word: "#0D1117", veil: false };

/** Logo letter tiles use the same brand paints across chains, coins and wallets. */
export const brandPaint = {
  base: "#0052FF",
  white: artworkWhite,
  ethereum: "#627EEA",
  arbitrum: "#28A0F0",
  optimism: "#FF0420",
  polygon: "#8247E5",
  solana: "#9945FF",
  avalanche: "#E84142",
  linea: "#121212",
  lineaInk: "#61DFFF",
  unichain: "#F50DB4",
  hyperevm: "#0F3933",
  hyperevmInk: "#97FCE4",
  monad: "#836EF9",
  sui: artworkColors.suiBlue,
  tether: "#26A17B",
  bonk: "#F8A21A",
  jupiter: "#1B2537",
  jupiterInk: "#C7F284",
  metamask: "#F6851B",
  rabby: "#7084FF",
  phantom: "#AB9FF2",
  solflare: "#FC7227",
  backpack: "#E33E3F",
} as const;

/** The post bar starts pink, the ring starts neutral. Both reach full saturation at 90%. */
export function bondingPaint(percent: number, form: "ring" | "post") {
  const k = Math.min(Math.max(percent, 0) / 90, 1);
  const saturation = form === "ring" ? Math.round(k * 100) : 40 + k * 60;
  const lightness = form === "ring" ? Math.round((62 - k * 6) * 10) / 10 : 62 - k * 6;
  return `hsl(332 ${saturation}% ${lightness}%)`;
}

/** The two ends of the gradient behind a coin without a logo, as `--coin-art-gradient` draws them. */
export function coinFacePaint(hue: number): readonly [string, string] {
  return [`hsl(${hue} 72% 56%)`, `hsl(${(hue + 48) % 360} 64% 26%)`];
}

/** Fixed paints supplied with the Blast V2 coin and portfolio share cards. */
export const pnlPaint = {
  canvas: "#0A0A0D",
  washMiddle: "#140D14",
  tile: "#18181E",
  washEnd: "#22151F",
  subtle: "#B5B5BF",
  label: "#D1D1D6",
  ink: "#F5F5F7",
  paper: "#F8F5F7",
  pink: artworkColors.blastPink,
  gain: artworkColors.gain,
  loss: artworkColors.loss,
  white: artworkColors.white,
} as const;

/** The wallet map's dark theme, for the picture of it people share. The page's own are the `--series-*` and `--bubble-*` tokens. */
export const mapPaint = {
  well: "#0E0E12",
  glow: "#17171C",
  edge: "#3F3F47",
  tag: "#1B1B21",
  dev: artworkColors.goldEnd,
  /** A group's `line`, and how strongly it tints the middle and the rim of its bubbles. */
  tones: {
    1: { line: "#A998FF", near: .34, mid: .1, far: .32 },
    2: { line: artworkColors.blastPink, near: .7, mid: .3, far: .5 },
    3: { line: "#5FD6F2", near: .34, mid: .1, far: .32 },
    4: { line: "#F4C063", near: .34, mid: .1, far: .32 },
    rest: { line: "#6E6E74", near: .16, mid: .05, far: .1 },
  },
  /** A wallet in no group: a body and no colour. */
  plain: { lit: "#26262B", deep: "#17171A" },
} as const;

/** Podium medals and the same paints baked into exported trade cards. */
export const podiumPaint = {
  silver: "#D1D9E8",
  bronze: "#DB8953",
  midnight: "#160F2B",
  crownShine: "#FFACD4",
  crownEdge: "#DF126B",
  crown: "#EC1170",
  sky: "#140E29",
  glow: "#522464",
  win: "#641D4F",
  loss: "#40255D",
  horizon: "#21132F",
  shade: "#150D25",
  positive: "#78FFBD",
  negative: "#FF9DA7",
  muted: "#F3CAE8",
} as const;
