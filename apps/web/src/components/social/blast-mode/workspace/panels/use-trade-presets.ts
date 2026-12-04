"use client";

import { useCallback, useEffect, useRef } from "react";

import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { invalidateAfter } from "#web/lib/query/invalidate.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { saveAccountTradePresets } from "#web/components/social/settings/account-prefs.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import {
  useTradePresets,
  writeDeviceTradePresets,
} from "#web/components/social/trade/trade-preset-amounts.ts";
import type { TradePresets } from "@blast/core/web/contracts/settings.ts";

export { useTradePresets };

/**
 * Keeps edited amount presets: on this device at once (so the editor closes
 * without waiting), and on a signed-in account, so the same amounts fill the
 * Buy sheet on the reader's phone. False when the amounts break the rules or
 * this browser refused to store them, which is what the editor reports.
 */
export function useSaveTradePresets(): (presets: TradePresets) => boolean {
  const viewer = useSocialViewer();
  const toast = useToast();
  const client = useAppQueryClient();
  // A viewer with a callsign has a Blast Account (the session knows it once `me` answered).
  const latest = useRef({ signedIn: viewer.signedIn, hasAccount: viewer.callsign !== null, getAccessToken: viewer.getAccessToken });
  useEffect(() => {
    latest.current = { signedIn: viewer.signedIn, hasAccount: viewer.callsign !== null, getAccessToken: viewer.getAccessToken };
  });

  return useCallback(
    (presets: TradePresets) => {
      if (!writeDeviceTradePresets(presets)) return false;
      const { signedIn, hasAccount, getAccessToken } = latest.current;
      if (!signedIn || !hasAccount || !getAccessToken) return true;
      void saveAccountTradePresets(getAccessToken, presets).then((message) => {
        if (message) toast(message);
        // Saved: the account's settings read is out of date (the next one reads the new amounts).
        else void invalidateAfter(client, { kind: "settings" });
      });
      return true;
    },
    [client, toast],
  );
}
