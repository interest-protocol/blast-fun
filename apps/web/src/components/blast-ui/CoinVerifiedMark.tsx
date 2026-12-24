"use client";

import clsx from "clsx";
import { HoverTip } from "./kit/HoverTip.tsx";
import { VERIFIED_CHECK_PATH } from "./kit/icons-coin.tsx";
import { VERIFIED_MARK_LABEL } from "./kit/Tag.tsx";

/**
 * The pink check after a coin's ticker or name when Blast checked who is behind it: the kit
 * `VerifiedMark`'s shape (the helmet means only "Launched on Blast", Jose, 2026-12-09), padded so the
 * circle keeps the old mark's height in the same box. It says its words on hover in the same styled
 * tip as Home's marks; inside a link a press still opens the link. `tip={false}` where the mark
 * already sits inside a tip. It is never a tab stop: its words are its accessible name.
 * `account` after a person's name: the account has a linked X (OA-8).
 */
export function CoinVerifiedMark({ size = "md", decorative = false, community = false, account = false, tip = true }: Readonly<{ size?: "sm" | "md" | "lg"; decorative?: boolean; community?: boolean; account?: boolean; tip?: boolean }>) {
  let label: string = VERIFIED_MARK_LABEL;
  if (community) label = "Verified community";
  if (account) label = "X account linked";
  const mark = (
    <svg
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : label}
      className={clsx("coinVerified", size)}
      role={decorative ? undefined : "img"}
      viewBox="-3 -3 30 30"
    >
      <path d={VERIFIED_CHECK_PATH} fillRule="evenodd" />
    </svg>
  );
  return decorative || !tip ? mark : <HoverTip say={label}>{mark}</HoverTip>;
}
