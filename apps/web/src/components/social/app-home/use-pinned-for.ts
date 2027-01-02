"use client";

import { useContext, useMemo } from "react";

import { ownKeys } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";

import type { TapeNames } from "../buy-alerts/tape-names.ts";
import { SocialAccountContext } from "../use-social-account";

/**
 * What a trade the live pill has pinned was drawn for: the tape's names, whether amounts hide, who is looking and which
 * wallets are theirs. A new object when any of them changes, and the pill then lets go of its copy (`useFocusedBuy`).
 */
export function usePinnedFor(names: TapeNames): object {
  const { amountsHidden } = useShellPrefs();
  const social = useContext(SocialAccountContext);
  const own = ownKeys(social);
  // In words, as the account read again brings new objects that say the same.
  const viewer = [social?.status, social?.account?.account_id, ...[...own ?? []].toSorted()].join();
  return useMemo(() => ({ names, amountsHidden, viewer }), [names, amountsHidden, viewer]);
}
