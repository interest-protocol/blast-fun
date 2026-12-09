"use client";

import { useCallback, useEffect, useRef } from "react";

import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { invalidateAfter } from "#web/lib/query/invalidate.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { accountKeepsTradePresets, saveAccountTradePresets } from "#web/components/social/settings/account-prefs.ts";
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
 * Buy sheet on the reader's phone. False only when the amounts break the
 * rules, which is what the editor reports; a browser that refuses to store
 * them does not stop the account save.
 */
export function useSaveTradePresets(): (presets: TradePresets) => boolean {
  const viewer = useSocialViewer();
  const toast = useToast();
  const client = useAppQueryClient();
  // A viewer with a callsign has a Blast Account (the session knows it once `me` answered).
  const snapshot = {
    signedIn: viewer.signedIn,
    hasAccount: viewer.callsign !== null,
    // Whose amounts these are, so another account signing in here is never handed them:
    // null for a reader with no account, undefined while the session or a signed-in
    // reader's id is still loading (no mark: the next account must not inherit them).
    owner: viewer.signedIn ? (viewer.accountId ?? undefined) : viewer.sessionPending ? undefined : null,
    getAccessToken: viewer.getAccessToken,
  };
  const latest = useRef(snapshot);
  useEffect(() => {
    latest.current = snapshot;
  });

  return useCallback(
    (presets: TradePresets) => {
      const { signedIn, hasAccount, owner, getAccessToken } = latest.current;
      if (!writeDeviceTradePresets(presets, owner)) return false;
      if (!signedIn || !hasAccount || !getAccessToken) return true;
      // The account's server does not keep the amounts yet (before migration 0175):
      // this device owns them, so there is nothing to save and nothing to re-read.
      if (!accountKeepsTradePresets()) return true;
      void saveAccountTradePresets(getAccessToken, presets).then((message) => {
        // A failure stays until the reader dismisses it: the editor has already closed.
        if (message) toast(message, { tone: "error" });
        // Saved: the account's settings read is out of date (the next one reads the new amounts).
        else void invalidateAfter(client, { kind: "settings" });
      });
      return true;
    },
    [client, toast],
  );
}
