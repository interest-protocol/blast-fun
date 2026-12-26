Curated coins draw the mark we host here, on every surface, so one coin wears one picture across
Home, the portfolio, a coin page and a share card (`coinLogoUrl` in
`src/components/blast-ui/coin-images.ts`). Every other coin keeps the icon its own chain metadata
carries. Host a mark here when the metadata image is outdated or cannot be served. Use the owner's
file in the owner's colours: never redraw it, recolour it or cut its background away (Jose, 2026-12-26).
The round coin mark clips each square image to a disc.

The marks belong to their owners and are separate from the app's Apache 2.0 license. A CC0 licence
covers a drawing, never the trademark it depicts.

- `sui.svg` — Sui's droplet in Sui's blue, the same shape as the one on https://www.sui.io.
- `usdc.svg` — Circle's own USDC token logo (`usdc.zip` on https://www.circle.com/brand, compared
  2026-12-26), with a `title` added.
- `eth.svg` — the Ethereum mark, paths from the CC0 `cryptocurrency-icons` set
  (https://github.com/spothq/cryptocurrency-icons), scaled to a 48 box. Not the issuer's file: the coin
  that wears it, suiETH, has https://bridge-assets.sui.io/eth.png in its on-chain metadata.
- `sol.svg` — Solana's own logomark (https://solana.com/src/img/branding/solanaLogoMark.svg, read
  2026-12-26). Paths and gradient are unchanged; only the `viewBox` is squared, with room for the
  round slot.
- `turbos.svg` — Turbos' own icon, unchanged (https://app.turbos.finance/icon/Turbos-30.svg, read
  2026-12-26).
- `usdsui.png` — the USDsui mark, unchanged, from the issuer
  (https://token-metadata.bridge.xyz/images/usd_sui.png, read 2026-12-26).
- `wal.webp` — the official [WAL token icon](https://drive.google.com/file/d/1a9YCICqRcwly2Ou4HRNv-qVNM5KVxjxi/view)
  from the [Walrus brand kit](https://drive.google.com/drive/folders/1rklvwojMC0NnpkunNySqLgXizHxcmazl)
  (retrieved 2026-12-13). The full-color circle crop is resized to 512 px and encoded as WebP.
  The previous image from Noodles still showed the old pixelated W.
- `btc.png` — Bitcoin.org’s [Bitcoin mark](https://bitcoin.org/img/icons/logo_ios.png).
- `v1-*.jpg` — the four Blast V1 coins' own artwork, as uploaded by their creators.

Prefer current, usable issuer images so rebrands can propagate automatically. For a hosted mark,
record the source above and set the coin’s icon in blast-infra’s list (`deploy/coins.mainnet.toml`). The app and
`coinShareLogo` both use that path.
