"use client";

import { useId } from "react";

import { artworkColors, coinFacePaint } from "./artwork-colors.ts";
import { coinInitial } from "./coin-artwork-identity.ts";

/**
 * The picture of a coin without a logo, in a 1 x 1 square: a gloss over its hue's gradient, then its
 * letter. `--coin-art-gradient` (blast-ui.css) paints the same picture on a tile.
 */
export function CoinFace({ hue, symbol = "" }: Readonly<{ hue: number; symbol?: string }>) {
  const id = useId();
  const [from, to] = coinFacePaint(hue);
  const letter = coinInitial(symbol);
  return (
    <>
      <defs>
        <linearGradient id={`${id}art`} x1="0.158" x2="0.842" y1="-0.092" y2="1.092">
          <stop offset="0" stopColor={from} />
          <stop offset="1" stopColor={to} />
        </linearGradient>
        <radialGradient cx="0.28" cy="0.18" id={`${id}gloss`} r="1.2">
          <stop offset="0" stopColor={artworkColors.white} stopOpacity="0.34" />
          <stop offset="0.52" stopColor={artworkColors.white} stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect fill={`url(#${id}art)`} height="1" width="1" />
      <rect fill={`url(#${id}gloss)`} height="1" width="1" />
      {letter ? (
        <g transform="scale(.01)">
          <text x="50" y="69" fontSize="54" fontWeight="750" textAnchor="middle" fill={artworkColors.white}>{letter}</text>
        </g>
      ) : null}
    </>
  );
}
