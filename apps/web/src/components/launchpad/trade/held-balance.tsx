"use client";

import { isValidStructTag, normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useWalletBalanceRevision } from "#web/lib/query/use-wallet-balance-revision.ts";

/** `revision`: the trader's own changes the read knew of. */
type Read = Readonly<{ atoms: bigint; revision: number }>;
type Balances = Readonly<Record<string, Read>>;

const Held = createContext<Readonly<{ wallet: string | null; balances: Balances }> | null>(null);
const Publish = createContext<((coinType: string | null, atoms: bigint | null, wallet: string, revision: number) => void) | null>(null);
const EMPTY: Balances = {};

type Owner = Readonly<{ session: string | null; callsign: string | null }>;

/**
 * One signed-in account: a session known on both sides must match. A callsign the store did not know yet matches
 * the one that arrives; one it knew never matches a viewer whose callsign is still loading (another account).
 */
function sameOwner(stored: Owner | null, now: Owner | null): boolean {
  if (!stored || !now) return false;
  const sessions = stored.session === null || now.session === null || stored.session === now.session;
  return sessions && (stored.callsign === null || stored.callsign === now.callsign);
}

const canonical = (coinType: string | null) => (coinType && isValidStructTag(coinType) ? normalizeStructTag(coinType) : null);

/**
 * The connected wallet's balance of each coin a trade rail on screen has read (the curve rail's own read,
 * or a swap side's), so a coin page's price row knows whether the trader holds its coin without reading
 * anything itself. The shell holds it: a sale's rail is in the shell's aside, not under its page.
 * The last read stands until a newer one: a rail that stops reading (a closed phone sheet, a hidden tab,
 * a failed read) or unmounts says nothing new, and two rails on one coin agree because both read the chain.
 * The trader's own trade, deposit or claim makes every read before it `outdated`.
 * Every read belongs to the signed-in account: another account starts empty, so it never reads for a coin
 * only the last one held. Same account as the viewer cache scope: a session or callsign arriving later is
 * the same viewer. Every read also belongs to its wallet: switching wallets starts empty, so the last
 * wallet's balance never stands for the new one while its read is out.
 */
export function HeldBalanceProvider({ children }: Readonly<{ children: ReactNode }>) {
  const viewer = useSocialViewer();
  const owner: Owner | null = viewer.signedIn ? { session: viewer.sessionIdentity ?? null, callsign: viewer.callsign } : null;
  const [store, setStore] = useState<Readonly<{ owner: Owner | null; wallet: string | null; balances: Balances }>>({ owner, wallet: null, balances: EMPTY });
  // Signing out forgets the account, so the next one to sign in never matches it while its callsign loads.
  if (!owner && store.owner) setStore({ owner: null, wallet: null, balances: EMPTY });
  const held = sameOwner(store.owner, owner) ? store : null;
  // Rails publish from passive effects, after this layout effect: a read lands with the account it was made for.
  // A ref, not a dependency, so a new account does not make every rail publish its last account's balance again.
  const ownerRef = useRef(owner);
  useLayoutEffect(() => {
    ownerRef.current = owner;
  });
  // Made once: a rail's effect depends on it, and must not run again for any other render.
  const [publish] = useState(() => (coinType: string | null, atoms: bigint | null, wallet: string, revision: number) => {
    setStore((current) => {
      const at = ownerRef.current;
      if (!at) return current;
      // Another wallet forgets the last one's reads, even from a rail whose coin is not known yet.
      if (!sameOwner(current.owner, at) || current.wallet !== wallet) return { owner: at, wallet, balances: atoms === null || !coinType ? EMPTY : { [coinType]: { atoms, revision } } };
      if (atoms === null || !coinType) return current;
      const last = current.balances[coinType];
      if (last?.atoms === atoms && last.revision === revision && current.owner?.session === at?.session && current.owner?.callsign === at?.callsign) return current;
      return { owner: at, wallet, balances: { ...current.balances, [coinType]: { atoms, revision } } };
    });
  });
  return <Publish value={publish}><Held value={held}>{children}</Held></Publish>;
}

/**
 * A rail reports `wallet`'s balance of `coinType` once it has read one; null (or no coin yet) says nothing new
 * for that wallet, and on another wallet forgets the last one's reads. Without a wallet, or outside the shell,
 * it does nothing. After the trader's own change a rail passes null until it has read again: a number still
 * passed counts as read after the change.
 */
export function usePublishHeldBalance(coinType: string | null, atoms: bigint | null, wallet: string | null | undefined) {
  const publish = useContext(Publish);
  const key = canonical(coinType);
  const address = wallet ? normalizeSuiAddress(wallet) : null;
  const revision = useWalletBalanceRevision();
  useEffect(() => {
    if (publish && address) publish(key, atoms, address, revision);
  }, [publish, key, atoms, address, revision]);
}

/** `outdated`: read before the trader's own last change (a trade, a deposit), so no longer their balance. */
export type HeldBalance = Readonly<{ address: string; atoms: bigint; outdated: boolean }>;

/** Pair the balance with the canonical address from the very same rail read. A known zero is a balance too. */
export function useHeldCoin(coinType: string | null): HeldBalance | null {
  const held = useContext(Held);
  const revision = useWalletBalanceRevision();
  const key = canonical(coinType);
  const read = held && key ? held.balances[key] : undefined;
  return held?.wallet && read ? { address: held.wallet, atoms: read.atoms, outdated: read.revision !== revision } : null;
}
