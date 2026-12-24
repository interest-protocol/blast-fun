"use client";

import { createDAppKit, getWalletUniqueIdentifier, type UiWallet } from "@mysten/dapp-kit-react";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { SLUSH_WALLET_NAME } from "@mysten/slush-wallet";
import { normalizeSuiAddress } from "@mysten/sui/utils";

import { SUI_MAINNET_GRPC_URL } from "@blast/core/lib/sui-mainnet.ts";
import type { SocialWalletKind } from "@blast/core/web/contracts/me.ts";

import type { PressSignal } from "#web/components/social/sponsored-transaction.ts";
import { isWalletRejection } from "#web/lib/sui-signing.ts";

import { isSlushWalletId, rememberedWalletName, SLUSH_WEB_WALLET_ID, WALLET_SIGN_IN_STORAGE_KEY as STORAGE_KEY, type WalletSigner } from "./wallet-sign-in-client.ts";
import type { SuiSignInMethod } from "./sign-in-flow";

/** The Slush web wallet's metadata, served by this app (`/api/social/sign-in/slush-metadata`). */
export const SLUSH_METADATA_PATH = "/api/social/sign-in/slush-metadata";

let dAppKit: SocialKit | null = null;
const walletIds = new Map<string, string>();

/** Remembers which wallet app holds this address in this browser, so its row shows that app and signing asks it. */
export function rememberWallet(address: string, wallet: UiWallet): void {
  const canonical = normalizeSuiAddress(address);
  const id = getWalletUniqueIdentifier(wallet);
  walletIds.set(canonical, id);
  try {
    localStorage.setItem(`${STORAGE_KEY}:wallet-id:${canonical}`, id);
    localStorage.setItem(`${STORAGE_KEY}:wallet:${canonical}`, wallet.name);
  } catch {
    // Blocked storage keeps the wallet choice for this page only.
  }
}

/** Records the provider for a successful Settings link when the browser has no established choice. */
export function rememberLinkedWallet(address: string, wallet: UiWallet): void {
  const canonical = normalizeSuiAddress(address);
  if (rememberedWalletId(canonical) || rememberedWalletName(canonical)) return;
  const { account } = socialDAppKit().stores.$connection.get();
  if (account && normalizeSuiAddress(account.address) === canonical) return;
  rememberWallet(canonical, wallet);
}

function rememberedWalletId(address: string): string | null {
  const id = walletIds.get(address);
  if (id) return id;
  try {
    return localStorage.getItem(`${STORAGE_KEY}:wallet-id:${address}`);
  } catch {
    return null;
  }
}

function createSocialDAppKit() {
  return createDAppKit({
    networks: ["mainnet"],
    defaultNetwork: "mainnet",
    createClient: (network) => new SuiGrpcClient({ network, baseUrl: SUI_MAINNET_GRPC_URL }),
    // Registers the Slush web wallet (its metadata from this origin: the CSP
    // refuses api.slush.app); the Slush extension registers itself.
    slushWalletConfig: { appName: "Blast", metadataApiUrl: SLUSH_METADATA_PATH },
    storageKey: STORAGE_KEY,
    autoConnect: false,
  });
}

/**
 * The social pages' one dApp Kit (Sui wallets, mainnet only), built on first use in
 * the browser. Sign-in signs a personal message with it; the coins sheet
 * (UI-14) signs a wallet session's withdrawals with it before submission.
 */
export function socialDAppKit(): SocialKit {
  dAppKit ??= createSocialDAppKit();
  return dAppKit;
}

type SocialKit = ReturnType<typeof createSocialDAppKit>;

/**
 * How long the wallet list must stay unchanged before it first shows. Wallets
 * register a moment apart (Slush's web wallet joins after the extensions, and
 * leaves again when the Slush extension registers), so showing the first list
 * would move buttons under the trader's finger. Ours, sized for the extensions'
 * burst. A wallet that joins after the list shows still appears; Slush web goes
 * last, so a late Slush web moves nothing, while a late extension lands before it.
 */
export const WALLET_SETTLE_MS = 300;

/** Ours: the longest the first list waits, so a wallet that keeps changing never blocks it. */
export const WALLET_SETTLE_CAP_MS = 1500;

type WalletListStore = Readonly<{ subscribe(listener: (wallets: readonly UiWallet[]) => void): () => void }>;

/**
 * The wallets that can sign a personal message, keyed by their unique id, with
 * Slush's web wallet last. Holds the list until it has stopped changing for
 * WALLET_SETTLE_MS (or WALLET_SETTLE_CAP_MS has passed), then calls back on
 * every change. Sign-in and Settings linking share it, so both offer the same
 * wallets in the same order.
 */
export function subscribeWalletChoices<T>(
  store: WalletListStore,
  toChoice: (wallet: UiWallet, id: string) => T,
  onChoices: (choices: readonly T[]) => void,
): () => void {
  let latest: readonly UiWallet[] = [];
  let ready = false;
  let settle: ReturnType<typeof setTimeout> | undefined;

  function emit(): void {
    const choices: T[] = [];
    let slushWeb: T | undefined;
    for (const wallet of latest) {
      if (!wallet.features.includes("sui:signPersonalMessage")) continue;
      const id = getWalletUniqueIdentifier(wallet);
      if (id === SLUSH_WEB_WALLET_ID) slushWeb = toChoice(wallet, id);
      else choices.push(toChoice(wallet, id));
    }
    if (slushWeb !== undefined) choices.push(slushWeb);
    onChoices(choices);
  }

  function show(): void {
    ready = true;
    clearTimeout(settle);
    clearTimeout(cap);
    emit();
  }

  // Set before subscribing: the store calls back at once with its current list.
  const cap = setTimeout(show, WALLET_SETTLE_CAP_MS);
  let unsubscribe: () => void;
  try {
    unsubscribe = store.subscribe((wallets) => {
      latest = wallets;
      if (ready) return emit();
      clearTimeout(settle);
      // An empty list is still loading; only the cap shows it.
      if (wallets.length > 0) settle = setTimeout(show, WALLET_SETTLE_MS);
    });
  } catch (error) {
    clearTimeout(settle);
    clearTimeout(cap);
    throw error;
  }
  return () => {
    clearTimeout(settle);
    clearTimeout(cap);
    unsubscribe();
  };
}

export function subscribeSuiSignInWallets(onWallets: (wallets: readonly SuiSignInMethod[]) => void): () => void {
  return subscribeWalletChoices(
    socialDAppKit().stores.$wallets,
    (wallet, id) => ({ id, wallet, slush: id === SLUSH_WEB_WALLET_ID || wallet.name === SLUSH_WALLET_NAME }),
    onWallets,
  );
}

/**
 * Reconnects, with no popup, to accounts the wallet already authorized (Slush
 * keeps its session in the browser); null when it remembers none. dApp Kit's
 * own autoConnect makes this same call, but only when the kit loads with the
 * page, and this one loads at the first trade. Its types leave `silent` out;
 * it is passed through to the wallet as is. A refusal is rethrown, so a wallet
 * that prompts anyway is not asked twice; here any "closed" counts as one,
 * since a silent probe cannot tell a dismissed prompt from a dropped transport.
 */
/** Any thrown value's words, read without throwing (another realm's Error, a string, a null-prototype object). */
function closedText(error: unknown): string {
  try {
    if (typeof error === "string") return error;
    const { name, message } = (error ?? {}) as { name?: unknown; message?: unknown };
    return `${typeof name === "string" ? name : ""} ${typeof message === "string" ? message : ""}`;
  } catch {
    return "";
  }
}

async function silentConnect(kit: SocialKit, wallet: UiWallet) {
  const input = { wallet, silent: true } as Parameters<SocialKit["connectWallet"]>[0];
  return kit.connectWallet(input).catch((error: unknown) => {
    if (isWalletRejection(error) || /closed/i.test(closedText(error))) throw error;
    return null;
  });
}

/**
 * Sign-out: drops the wallet connection sign-in kept. After a reload the kit
 * is not connected, so it first reconnects silently to Slush's saved session,
 * then disconnects, which removes that session from the browser.
 */
export async function forgetWalletConnection(): Promise<void> {
  const kit = socialDAppKit();
  if (!kit.stores.$connection.get().isConnected) {
    const slush = kit.stores.$wallets.get().find((candidate) => candidate.name === SLUSH_WALLET_NAME);
    if (!slush || !(await silentConnect(kit, slush).catch(() => null))) return;
  }
  await kit.disconnectWallet();
}

const UNKNOWN_WALLET_APP = "Log out and sign in with the wallet for this address.";

/** Our own words for a wallet that cannot sign for the address here; safe to show as is (a wallet's own errors are not). */
export class WalletAccountError extends Error {
  override name = "WalletAccountError";
}

/** Resolve the same provider for the picker and for signing, without connecting or storing a choice. */
function signingWallet(address: string, kind?: SocialWalletKind | null) {
  const kit = socialDAppKit();
  const expected = normalizeSuiAddress(address);
  const matches = (account: { address: string }) => normalizeSuiAddress(account.address) === expected;
  const connection = kit.stores.$connection.get();
  const wallets = kit.stores.$wallets.get();
  const savedId = rememberedWalletId(expected);
  const savedName = savedId === null ? rememberedWalletName(expected) : null;
  // No saved choice in this browser (linked elsewhere, or in Settings): the installed wallet that already
  // authorized this address for the site, listed without a popup; Slush when none has.
  const discovered = savedId === null && savedName === null ? authorizingWalletId(connection.wallet, wallets, matches) : null;
  const id = savedId ?? discovered;
  const unknown = id === null && savedName === null && kind === "external";
  const legacyName = id === null ? (savedName ?? SLUSH_WALLET_NAME) : null;
  const matchesWallet = walletChoice(id, legacyName);
  const wallet = unknown ? undefined : wallets.find((candidate) => id !== null && getWalletUniqueIdentifier(candidate) === id) ?? wallets.find(matchesWallet);
  return { kit, expected, matches, connection, discovered, unknown, legacyName, matchesWallet, wallet };
}

/** The kit notifies immediately and again when apps or their authorized accounts change. */
export function subscribeExternalWalletApps(onChange: () => void): () => void {
  return socialDAppKit().stores.$wallets.subscribe(onChange);
}

/** A link alone does not say which app can open the address in this browser. */
export function externalWalletApp(address: string): string | null {
  const { wallet } = signingWallet(address, "external");
  return wallet?.features.includes("sui:signPersonalMessage") ? wallet.name : null;
}

/** Signing uses the session's wallet and authorized address, independently of its selected account. `press`: no wallet is asked to connect once it ended. */
export async function suiSigningAccount(address: string, kind?: SocialWalletKind | null, press?: PressSignal) {
  const { kit, expected, matches, connection, discovered, unknown, legacyName, matchesWallet, wallet } = signingWallet(address, kind);
  if (unknown) throw new WalletAccountError(UNKNOWN_WALLET_APP);
  const authorized = connectedAccount(connection, matchesWallet, matches);
  if (authorized) {
    if (discovered && connection.wallet) rememberWallet(expected, connection.wallet);
    return authorized;
  }

  if (!wallet) throw new WalletAccountError(`${legacyName ?? rememberedWalletName(expected) ?? "Your Sui wallet"} is not available in this browser. Install it, then try again.`);
  // After a reload nothing is connected: a wallet that already authorized this
  // address reconnects without a popup. A connected kit skips this: a silent
  // answer with no accounts would clear its selected account. Some wallets prompt here too.
  press?.throwIfAborted();
  const silent = connection.isConnected ? null : await silentConnect(kit, wallet);
  const restored = silent?.accounts.find(matches);
  if (!restored) press?.throwIfAborted();
  const account = restored ?? (await kit.connectWallet({ wallet })).accounts.find(matches);
  if (!account) throw new WalletAccountError(`${wallet.name} has not authorized this wallet address. Connect the address shown in Blast, then try again.`);
  // A discovered wallet becomes this browser's choice for the address, so later signs skip the search.
  if (discovered) rememberWallet(expected, wallet);
  return account;
}

/** The connected wallet's account for this address, when that wallet is the saved choice. */
function connectedAccount(
  connection: ReturnType<SocialKit["stores"]["$connection"]["get"]>,
  matchesWallet: (wallet: UiWallet) => boolean,
  matches: (account: { address: string }) => boolean,
) {
  if (!connection.isConnected || !connection.wallet || !matchesWallet(connection.wallet)) return undefined;
  return connection.wallet.accounts.find(matches);
}

/** The wallet app a saved choice names: by its ID, or by name for a choice saved before IDs. */
function walletChoice(id: string | null, legacyName: string | null): (wallet: UiWallet) => boolean {
  if (id === null) return (wallet) => wallet.name === legacyName;
  // A Slush choice is either Slush (the extension or the web wallet): installing the extension retires the web one.
  if (isSlushWalletId(id)) return (wallet) => isSlushWalletId(getWalletUniqueIdentifier(wallet));
  return (wallet) => getWalletUniqueIdentifier(wallet) === id;
}

/**
 * The installed wallet that lists this address among the accounts it already authorized for the site, if any:
 * the connected wallet first, so a key held by two wallets keeps signing where it is connected, with no popup.
 */
function authorizingWalletId(
  connected: UiWallet | null | undefined,
  wallets: readonly UiWallet[],
  matches: (account: { address: string }) => boolean,
): string | null {
  const authorizes = (candidate: UiWallet) => candidate.features.includes("sui:signPersonalMessage") && candidate.accounts.some(matches);
  const wallet = connected && authorizes(connected) ? connected : wallets.find(authorizes);
  return wallet ? getWalletUniqueIdentifier(wallet) : null;
}

/**
 * The selected mainnet wallet connects and signs the challenge as a personal message. The wallet
 * session, not the connection, keeps the user signed in; the connection
 * stays so trades sign without reconnecting, and sign-out drops it
 * (`forgetWalletConnection`). A wallet that shares several addresses asks `chooseAddress`
 * which one signs in; null is a cancel.
 */
export function suiWalletSigner(wallet: UiWallet, chooseAddress: (addresses: readonly string[]) => Promise<string | null>): WalletSigner {
  const kit = socialDAppKit();
  let account: Awaited<ReturnType<typeof kit.connectWallet>>["accounts"][number] | null = null;
  /** The chosen account, while this wallet is still connected and still shares it. */
  function sharedAccount() {
    if (!account) throw new Error(`${wallet.name} is not connected.`);
    const { address } = account;
    const { wallet: connected } = kit.stores.$connection.get();
    const shared = connected && getWalletUniqueIdentifier(connected) === getWalletUniqueIdentifier(wallet)
      ? connected.accounts.find((candidate) => candidate.address === address) : undefined;
    if (!shared) throw new Error(`${wallet.name} no longer shares this address.`);
    return shared;
  }
  return {
    async connect() {
      const { accounts } = await kit.connectWallet({ wallet });
      if (accounts.length === 0) throw new Error(`${wallet.name} did not share an account.`);
      const chosen = accounts.length === 1 ? accounts[0].address : await chooseAddress(accounts.map(({ address }) => address));
      if (chosen === null) throw new Error("User rejected the request.");
      // The wallet can stop sharing an address while the choice is open.
      const shared = accounts.length === 1 ? accounts : kit.stores.$connection.get().wallet?.accounts ?? [];
      account = shared.find(({ address }) => address === chosen) ?? null;
      if (!account) throw new Error(`${wallet.name} no longer shares this address.`);
      return account.address;
    },
    async signPersonalMessage(message) {
      const signed = await kit.signPersonalMessage({ account: sharedAccount(), message: new TextEncoder().encode(message) });
      sharedAccount();
      return signed.signature;
    },
    remember() {
      if (account) rememberWallet(account.address, wallet);
    },
    async disconnect() {
      account = null;
      await kit.disconnectWallet();
    },
  };
}
