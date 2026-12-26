"use client";

import { EyeIcon, EyeOffIcon } from "../../../Icons.tsx";
import { HoverTip } from "../../../kit/HoverTip.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { setShellPref, useShellPrefs } from "../../../use-shell-prefs.ts";

/**
 * Hides and shows the trader's own amounts on the whole site, remembered on this device. It stands at the end of the
 * balance's row and not right behind the figure: dots are narrower than dollars, and the next press must find it in its place.
 */
export function BalancesEye({ className }: Readonly<{ className?: string }>) {
  const { amountsHidden } = useShellPrefs();
  const label = amountsHidden ? "Show balances" : "Hide balances";
  return (
    <HoverTip say={label}>
      <IconButton aria-label={label} className={className} onClick={() => setShellPref("amountsHidden", !amountsHidden)} tone="muted">
        {amountsHidden ? <EyeOffIcon /> : <EyeIcon />}
      </IconButton>
    </HoverTip>
  );
}
