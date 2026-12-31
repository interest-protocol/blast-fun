"use client";

import { useContext, useMemo } from "react";

import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";

import type { TapeNames } from "../buy-alerts/tape-names.ts";
import { SocialAccountContext } from "../use-social-account";

/**
 * What a trade the live pill has pinned was drawn for: the tape's names, whether amounts hide, and who is looking. A new
 * object when any of them changes, and the pill then lets go of its copy (`useFocusedBuy`).
 */
export function usePinnedFor(names: TapeNames): object {
  const { amountsHidden } = useShellPrefs();
  const social = useContext(SocialAccountContext);
  const viewer = social?.account?.callsign ?? social?.status;
  return useMemo(() => ({ names, amountsHidden, viewer }), [names, amountsHidden, viewer]);
}
