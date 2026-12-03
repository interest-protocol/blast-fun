"use client";

import { useEffect, useRef, useState } from "react";

import { IconButton } from "../../../kit/IconButton.tsx";
import { kitToast } from "../../../kit/KitToast.tsx";

/** How long the check stays after a copy, as on the board. */
const COPIED_MS = 1400;

/**
 * The desktop rich row's copy control (`lr2-cp`): copies the coin's whole type, then shows a
 * green check and the board's "Address copied" toast. It follows the shared `CopyButton`'s
 * contract (only an acknowledged clipboard write shows success, a blocked one says so), drawn
 * with the board's look. The kit has no `lr2-cp` control and `IconButton` always adds `k-ib`,
 * so this is the closest kit control with the board class on top.
 */
export function CopyCoin({ address, name }: Readonly<{ address: string; name: string }>) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
    } catch {
      kitToast({ tone: "err", text: "Couldn’t copy the address." });
      return;
    }
    kitToast({ text: "Address copied" });
    setCopied(true);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  }
  return (
    <IconButton aria-label={`Copy ${name} address`} className="lr2-cp" data-on={copied ? "true" : "false"} title="Copy address"
      onClick={(event) => {
        // The row's link covers the row; the copy must not open the coin.
        event.preventDefault();
        event.stopPropagation();
        void copy();
      }}>
      {copied ? (
        <svg aria-hidden="true" className="ok-in" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.4" viewBox="0 0 24 24">
          <path d="m5 12.5 4.5 4.5L19 7.5" />
        </svg>
      ) : (
        <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
          <rect height="11" rx="2.5" width="11" x="9" y="9" />
          <path d="M15 9V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H9" />
        </svg>
      )}
    </IconButton>
  );
}
