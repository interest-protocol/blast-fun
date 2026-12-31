"use client";

import { useContext, useMemo } from "react";

import type { SocialMeAccount } from "@blast/core/modules/social/contracts/me.ts";

import { ownKeys } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";

import { SocialAccountContext } from "../use-social-account";

/**
 * The addresses of the viewer's wallets, as the account reports them. They are canonical
 * (`socialAddressSchema`), so callers compare them raw, as the rest of the app does.
 */
function ownWalletAddresses(wallets: SocialMeAccount["wallets"] | undefined): readonly string[] {
  return wallets?.map((wallet) => wallet.address) ?? [];
}

/**
 * The viewer's own wallet addresses from the page's shared account (`SocialSession`, which every social
 * page mounts). Empty while signed out, before the account loads, and in any tree without that session,
 * so a surface that skips the viewer's own trades shows every trade until it knows which are the
 * viewer's. It reads the context directly rather than `useSocialAccount`, so it can never start a second
 * `me` read of its own.
 */
export function useOwnWallets(): ReadonlySet<string> {
  const wallets = useContext(SocialAccountContext)?.account?.wallets;
  return useMemo(() => new Set(ownWalletAddresses(wallets)), [wallets]);
}

/**
 * Whether an amount outside the lists hides, by the wallet or callsign it belongs to: the viewer hides their balances,
 * and it is theirs or may be, as nobody said whose it is (null) or their account is not read. A visitor owns none.
 */
export function useHidesOwn(): (who: string | null) => boolean {
  return useOwnAmounts().hides;
}

/** `hides`: see `useHidesOwn`. `owns`: a wallet or callsign known to be the viewer's. */
export function useOwnAmounts(): Readonly<{ hides: (who: string | null) => boolean; owns: (who: string | null) => boolean }> {
  const { amountsHidden } = useShellPrefs();
  const own = ownKeys(useContext(SocialAccountContext));
  return {
    hides: (who) => amountsHidden && (own === null || (own.size > 0 && (who === null || own.has(who)))),
    owns: (who) => who !== null && own?.has(who) === true,
  };
}
