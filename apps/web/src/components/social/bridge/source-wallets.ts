import { readBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";

/** One account of a wallet the person connected; `app` is the wallet's own name, as Privy reports it. */
export type SourceAccount = Readonly<{ app: string; address: string }>;

/**
 * Which wallet of one kind funds a bridge, kept in this browser. `removed` is
 * ours: Privy's `disconnect()` does nothing for browser wallets such as MetaMask
 * and Phantom (its type docs), so Bridge itself stops using a wallet the person
 * disconnects, until they connect it again.
 */
export type WalletChoice = Readonly<{ picked: SourceAccount | null; removed: readonly string[] }>;

export type SourceKind = "evm" | "solana";

const NO_CHOICE: WalletChoice = { picked: null, removed: [] };

export function accountKey({ app, address }: SourceAccount): string {
  return `${app}:${address}`;
}

/** The wallets Bridge may use, and the one in use: the picked account, else the same wallet's account now, else the first. */
export function chooseSource<T extends SourceAccount>(connected: readonly T[], { picked, removed }: WalletChoice): Readonly<{ options: readonly T[]; current: T | null }> {
  const gone = new Set(removed);
  const options = connected.filter((wallet) => !gone.has(wallet.app));
  const chosen = picked
    ? options.find((wallet) => accountKey(wallet) === accountKey(picked)) ?? options.find((wallet) => wallet.app === picked.app)
    : undefined;
  return { options, current: chosen ?? options[0] ?? null };
}

export function pickWallet({ removed }: WalletChoice, { app, address }: SourceAccount): WalletChoice {
  return { picked: { app, address }, removed: removed.filter((name) => name !== app) };
}

export function removeWallet({ picked, removed }: WalletChoice, app: string): WalletChoice {
  return { picked: picked?.app === app ? null : picked, removed: [...removed.filter((name) => name !== app), app] };
}

function storageKey(kind: SourceKind): string {
  return `blast:bridge-wallet:${kind}`;
}

export function readWalletChoice(kind: SourceKind): WalletChoice {
  try {
    const saved = JSON.parse(readBrowserStorage("local", storageKey(kind)) ?? "null") as Partial<WalletChoice> | null;
    const picked = saved?.picked;
    return {
      picked: typeof picked?.app === "string" && typeof picked.address === "string" ? picked : null,
      removed: Array.isArray(saved?.removed) ? saved.removed.filter((name) => typeof name === "string") : [],
    };
  } catch {
    return NO_CHOICE;
  }
}

/** Calls `onChange` when another tab saves a choice. Saving an unchanged one fires nothing, so two tabs do not echo. */
export function subscribeWalletChoice(kind: SourceKind, onChange: (choice: WalletChoice) => void): () => void {
  const reread = (event: StorageEvent) => {
    if (event.key === storageKey(kind)) onChange(readWalletChoice(kind));
  };
  window.addEventListener("storage", reread);
  return () => window.removeEventListener("storage", reread);
}

export function saveWalletChoice(kind: SourceKind, choice: WalletChoice): void {
  writeBrowserStorage("local", storageKey(kind), JSON.stringify(choice));
}
