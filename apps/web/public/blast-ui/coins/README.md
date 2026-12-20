Curated coins draw the mark we host here, on every surface, so one coin wears one picture across
Home, the portfolio, a coin page and a share card (`coinLogoUrl` in
`src/components/blast-ui/coin-images.ts`). Every other coin keeps the icon its own chain metadata
carries. Host a mark here when the metadata image is outdated or its background clashes with the UI.
The round coin mark clips each square image to a disc.

The marks belong to their owners and are separate from the app's Apache 2.0 license. A CC0 licence
covers a drawing, never the trademark it depicts.

- `sui.svg`, `usdc.svg` — the Sui and USDC marks, redrawn for the app.
- `eth.svg`, `sol.svg` — the Ethereum and Solana marks, paths from the CC0 `cryptocurrency-icons`
  set (https://github.com/spothq/cryptocurrency-icons), scaled to a 48 box; Solana recoloured to its
  own `#9945FF` → `#14F195` gradient, and its `viewBox` cropped so the bars carry the same weight in
  the round slot as the discs beside them. They replace Sui-bridge and Noodles files that arrive on
  an opaque pale-blue or black square.
- `turbos.svg` — Turbos' own icon (https://app.turbos.finance/icon/Turbos-30.svg, read 2026-12-12),
  with their `#161E29` background disc removed and the droplet scaled to fill the mark. Their
  gradients and paths are unchanged.
- `usdsui.png` — the USDsui mark from https://token-metadata.bridge.xyz/images/usd_sui.png
  (read 2026-12-12), lifted off its flat `#DDF2FF` square: the art is two flat colours, so each
  pixel's coverage recovers exactly and the edges keep the brand blue with no pale fringe. The
  glyph is then set in white on a filled `#298DFF` disc, because lifted off its square it was the
  only outline mark in a list of solid ones and read as though it had not finished loading. It is
  thickened enough to hold its strokes at 28 px, the size a list row draws it. 192 px, quantised.
- `wal.webp` — the official [WAL token icon](https://drive.google.com/file/d/1a9YCICqRcwly2Ou4HRNv-qVNM5KVxjxi/view)
  from the [Walrus brand kit](https://drive.google.com/drive/folders/1rklvwojMC0NnpkunNySqLgXizHxcmazl)
  (retrieved 2026-12-13). The full-color circle crop is resized to 512 px and encoded as WebP.
  The previous image from Noodles still showed the old pixelated W.
- `v1-*.jpg` — the four Blast V1 coins' own artwork, as uploaded by their creators.

Prefer current, usable issuer images so rebrands can propagate automatically. For a hosted mark,
record the source above and set the coin’s `logoUrl` in `core-coins.ts`. The app and
`coinShareLogo` both use that path.

- `btc.png` — Bitcoin.org’s [Bitcoin mark](https://bitcoin.org/img/icons/logo_ios.png).
- `../classic-helmet.svg` — original [Blast V1](https://github.com/interest-protocol/blast.fun/tree/7031ce3f04bfb5b2264ce90b8f280b821eab792d) helmet, with white foreground on black.
