"use client";

import { useEffect, useState } from "react";
import { ShareIcon } from "../../Icons.tsx";
import { HoverTip } from "../../kit/HoverTip.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { idleCode } from "../../idle-code.ts";
import { loadForPress } from "../../load-for-press.ts";
import { onDemand } from "../../on-demand.ts";
import { useToast } from "../../Toasts.tsx";
import type { CoinRiskModel } from "./coin-risk-card.ts";
import type { CoinShareModel } from "./coin-share-card.ts";

const shareSheet = onDemand(() => import("./CoinShareCard.tsx").then(({ CoinShareSheet }) => CoinShareSheet));

/**
 * The coin page's share button and its cards, as they stood when it opened: the coin's market cap,
 * bonding and burn, with a line the sharer may rewrite for this image only; and, where the page has
 * its checks, the risk check: the verdict, the ten largest wallets' share, the other checks, holders,
 * market cap, liquidity and burn. Share sends the PNG to the system share sheet where the browser
 * offers one, else copies the coin link; Download saves the PNG. The PNG is drawn ahead so Share runs
 * inside the press, as Safari requires.
 *
 * The cards, their QR code and the PNG are code of their own, which comes once the page has settled.
 */
export function CoinShare({ model, risk = null, triggerClassName }: Readonly<{ model: CoinShareModel; risk?: CoinRiskModel | null; triggerClassName?: string }>) {
  const toast = useToast();
  const [presses, setPresses] = useState(0);
  const { code: Sheet, failed } = shareSheet.useCode();
  useEffect(() => idleCode(shareSheet.load), []);
  const waiting = presses > 0 && !Sheet && !failed;
  return <>
    <HoverTip say={`Share card: $${model.symbol}`}>
      <IconButton className={triggerClassName} size="xs" aria-label={`Share card: $${model.symbol}`} aria-haspopup="dialog" aria-busy={waiting || undefined}
        onClick={() => {
          setPresses(presses + 1);
          void loadForPress(toast, "Share card", shareSheet.load);
        }}>
        <ShareIcon />
      </IconButton>
    </HoverTip>
    {Sheet && presses > 0 && <Sheet model={model} risk={risk} presses={presses} />}
  </>;
}
