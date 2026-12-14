import { diagnosticMessage } from "#web/lib/errors.ts";
import { isWalletRejection } from "#web/lib/sui-signing.ts";
import type { SocialAccountWallet } from "@blast/core/web/contracts/me.ts";
import type { SocialLinkedWalletKind } from "@blast/core/web/contracts/wallets.ts";
import type { UiWallet } from "@mysten/dapp-kit-react";

import type { ApiResult, TokenSource } from "#web/components/social/social-api.ts";
import { SLUSH_WEB_NAME, isSlushWalletId } from "#web/components/sign-in/wallet-sign-in-client.ts";
import { linkWallet, requestWalletChallenge } from "./settings-client";

/**
 * "Link a Sui wallet" (FEATURE-MAP §14.3, T-017): pick a wallet, connect it,
 * get a challenge for its address, sign the challenge as a personal message
 * (no transaction, no gas), and link. Pure orchestration over an injected
 * wallet adapter, so the steps and their failures are testable without a
 * browser wallet.
 */

/**
 * A wallet the link sheet offers: every Sui wallet this browser has that can
 * sign a message (the same list homepage sign-in shows), Slush web last.
 * `id` is dApp Kit's unique wallet id, `icon` the wallet's own mark, and
 * `wallet` the registration the row was made from: two wallets may share an
 * id, so the adapter connects that exact one, never another with its id.
 */
export type LinkWalletChoice = Readonly<{ id: string; name: string; kind: SocialLinkedWalletKind; icon?: string; wallet?: UiWallet }>;

/**
 * The installed wallet that signs for a linked address whose app is known: the
 * app with that name, else, for Slush, its extension or its web wallet, since
 * either signs for a Slush address (as at sign-in). Undefined when none is
 * installed, so the trader picks the app instead.
 */
export function matchLinkedWallet(wallets: readonly LinkWalletChoice[], app: string): LinkWalletChoice | undefined {
  const wanted = app.toLowerCase();
  const named = wallets.find((wallet) => wallet.name.toLowerCase() === wanted);
  if (named || !isSlushApp(app)) return named;
  return wallets.find((wallet) => wallet.kind === "slush");
}

function isSlushApp(app: string): boolean {
  return isSlushWalletId(app) || app === SLUSH_WEB_NAME;
}

/**
 * A wallet's mark in the link sheet (OA-24): a neutral monogram, its name's
 * first letter. The earlier gate drew Suiet and Phantom with other projects'
 * coin marks (SuiNS, NAVI), which said something untrue about each wallet.
 */
export function walletMonogram(name: string): string {
  return name.charAt(0).toUpperCase();
}

export const LINK_COPY = {
  title: "Link a Sui wallet",
  lead: "You'll sign one message. Nothing is sent and it costs no gas.",
  signing: (name: string) => `Sign in ${name}`,
} as const;

/** A connected wallet account that can sign a personal message. */
export type ConnectedWallet = Readonly<{
  address: string;
  sign(message: Uint8Array): Promise<string>;
  /** Records this provider for the address the link API accepted. */
  rememberLinkedApp?(address: string): void;
}>;

export interface WalletAdapter {
  /** Connects the chosen wallet (asking the person) and returns its account; throws `WalletNotInstalledError` without it. */
  connect(choice: LinkWalletChoice): Promise<ConnectedWallet>;
  /** Forgets the connection after the link (best effort). */
  release?(): Promise<void>;
}

export class WalletNotInstalledError extends Error {
  readonly walletName: string;

  constructor(walletName: string) {
    super(`${walletName} is not installed.`);
    this.name = "WalletNotInstalledError";
    this.walletName = walletName;
  }
}

export type LinkOutcome =
  | Readonly<{ status: "linked"; wallet: SocialAccountWallet; name: string }>
  | Readonly<{ status: "cancelled"; message: string }>
  | Readonly<{ status: "failed"; message: string }>;

export const LINK_MESSAGES = {
  cancelled: "Signing was cancelled. Nothing was linked.",
  notInstalled: (name: string) => `${name} isn't installed in this browser. Install it, then try again.`,
  taken: "That wallet belongs to another Blast account. Nothing was linked.",
  invalid: "That signature didn't match the wallet. Nothing was linked. Try again.",
  limited: (seconds: number | null) =>
    seconds ? `Too many tries. Try again in ${Math.ceil(seconds / 60)} min. Nothing was linked.` : "Too many tries. Try again later. Nothing was linked.",
  session: "Your session ended. Sign in again, then link the wallet.",
  failed: "That link didn't go through. Nothing was linked. Pick your wallet to try again.",
} as const;

function refusal(result: Exclude<ApiResult<unknown>, { status: "ok" }>): LinkOutcome {
  if (result.status === "refused") {
    if (result.code === "wallet_taken") return { status: "failed", message: diagnosticMessage(LINK_MESSAGES.taken, result) };
    if (result.code === "invalid_signature") return { status: "failed", message: diagnosticMessage(LINK_MESSAGES.invalid, result) };
    if (result.code === "rate_limited") return { status: "failed", message: diagnosticMessage(LINK_MESSAGES.limited(result.retryAfterSeconds), result) };
    if (result.code === "unauthorized") return { status: "failed", message: diagnosticMessage(LINK_MESSAGES.session, result) };
  }
  return { status: "failed", message: diagnosticMessage(LINK_MESSAGES.failed, result) };
}

/** Runs the whole link for `choice`. Never throws: every way out is an outcome. */
export async function runWalletLink(
  input: Readonly<{ choice: LinkWalletChoice; adapter: WalletAdapter; getAccessToken: TokenSource; signal?: AbortSignal }>,
): Promise<LinkOutcome> {
  const { choice, adapter } = input;
  const api = { getAccessToken: input.getAccessToken, signal: input.signal };
  const cancelled = { status: "cancelled", message: LINK_MESSAGES.cancelled } as const;
  try {
    if (api.signal?.aborted) return cancelled;
    let connected: ConnectedWallet;
    try {
      connected = await adapter.connect(choice);
    } catch (error) {
      if (error instanceof WalletNotInstalledError) return { status: "failed", message: diagnosticMessage(LINK_MESSAGES.notInstalled(choice.name), { code: "request_failed" }) };
      return isWalletRejection(error) ? { status: "cancelled", message: LINK_MESSAGES.cancelled } : { status: "failed", message: diagnosticMessage(LINK_MESSAGES.failed, { code: "request_failed" }) };
    }
    if (api.signal?.aborted) return cancelled;
    const challenge = await requestWalletChallenge(api, connected.address);
    if (challenge.status !== "ok") return refusal(challenge);
    if (api.signal?.aborted) return cancelled;
    let signature: string;
    try {
      signature = await connected.sign(new TextEncoder().encode(challenge.body.message));
    } catch (error) {
      return isWalletRejection(error) ? { status: "cancelled", message: LINK_MESSAGES.cancelled } : { status: "failed", message: diagnosticMessage(LINK_MESSAGES.failed, { code: "request_failed" }) };
    }
    if (api.signal?.aborted) return cancelled;
    const linked = await linkWallet(api, challenge.body, signature, choice.kind, choice.name);
    if (linked.status !== "ok") return refusal(linked);
    rememberLinkedApp(connected, linked.body.wallet.address);
    return { status: "linked", wallet: linked.body.wallet, name: choice.name };
  } finally {
    await adapter.release?.().catch(() => undefined);
  }
}

function rememberLinkedApp(connected: ConnectedWallet, address: string) {
  try {
    connected.rememberLinkedApp?.(address);
  } catch {
    // The server accepted the proof. Recording a browser preference is best effort.
  }
}
