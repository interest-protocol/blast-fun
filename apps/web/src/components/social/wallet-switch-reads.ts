import type { SocialWallet } from "@blast/core/web/contracts/coins.ts";
import type { QueryClient } from "@tanstack/react-query";

import { makeQueryClient } from "#web/lib/query/client.ts";
import { PublicError } from "#web/lib/errors.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

import { listsWallet } from "./account-wallets";
import { portfolioQuery, walletIdentityScope } from "./queries";
import { readSocialAccount } from "./social-account-client";
import type { SwitchCandidate } from "./WalletSession";

/** The three parallel reads share one Privy lookup. A 401 retry still gets a fresh token. */
export function switchTokenSource(read: () => Promise<string>) {
  let pending: Promise<string> | undefined;
  return () => pending ??= read().finally(() => { pending = undefined; });
}

export class SwitchWalletChanged extends Error {}

export function warmWalletSummary(
  current: QueryClient,
  { address, client }: Required<SwitchCandidate>,
  getAccessToken: () => Promise<string | null>,
) {
  // Avoid adding a summary request on pages that don't display a wallet balance.
  const key = queryKeys.me.portfolioRead();
  const summary = current.getQueryCache().find({
    queryKey: key, exact: false, type: "active",
    predicate: ({ queryKey }) => queryKey.length === key.length + 2 && queryKey[key.length] === "wallet",
  });
  if (summary) {
    // Never hold the switch open for a balance. The verified observer reuses this request.
    void client.prefetchQuery({ ...portfolioQuery(getAccessToken, undefined, true, address), retry: false });
  }
}

/** Parallel GETs with the destination session. Only verification may publish this client. */
export async function stageWalletReads(
  current: QueryClient,
  { address, sessionIdentity, client }: Required<SwitchCandidate>,
  getAccessToken: () => Promise<string | null>,
  signal: AbortSignal,
  identity: Promise<{ wallet: SocialWallet; verifiedAt: number }>,
  accountId: string,
) {
  warmWalletSummary(current, { address, client, sessionIdentity }, getAccessToken);
  // fetchSocialAccount can create an account. Defer that path until after activation.
  const read = () => readSocialAccount({ getAccessToken, signal });
  const [verified, first] = await Promise.all([identity, read()]);
  signal.throwIfAborted();
  const signer = sessionIdentity === "wallet" ? "wallet" : "privy";
  if (verified.wallet.address !== address || verified.wallet.signer !== signer) throw new SwitchWalletChanged();
  // On first use, the identity lookup itself may save the embedded wallet mapping.
  const listed = (state: typeof first) => state.account && listsWallet(state.account.wallets, address);
  const state = sessionIdentity !== "wallet" && first.account && !listed(first) ? await read() : first;
  signal.throwIfAborted();
  if (state.status === "signed_out") throw new PublicError("Sign in again.", { httpStatus: 401 });
  if (state.status !== "ready") throw new Error("Account unavailable");
  if (state.account?.account_id !== accountId || !listed(state)) throw new SwitchWalletChanged();
  client.setQueryData(queryKeys.me.account(sessionIdentity), state);
  const scope = walletIdentityScope({ sessionIdentity, callsign: state.account.callsign });
  client.setQueryData(queryKeys.me.walletIdentity(scope), verified.wallet, { updatedAt: verified.verifiedAt });
}

/** One disposable, unobserved summary per open menu. Only a matching click
 * takes ownership. Hover never looks up an identity or provisions an account. */
export function createWalletWarmup(current: QueryClient) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let staged: (Required<SwitchCandidate> & { expires: number; expiresTimer: ReturnType<typeof setTimeout> }) | undefined;
  function cancelIntent() {
    clearTimeout(timer);
  }
  function clear() {
    cancelIntent();
    if (staged) {
      clearTimeout(staged.expiresTimer);
      staged.client.clear();
      staged = undefined;
    }
  }
  function schedule(address: string, sessionIdentity: string, token: () => Promise<string | null>) {
    cancelIntent();
    if (staged?.address === address && staged.sessionIdentity === sessionIdentity && staged.expires > Date.now()) return;
    timer = setTimeout(() => {
      clear();
      const client = makeQueryClient();
      staged = { address, sessionIdentity, client, expires: Date.now() + 5_000, expiresTimer: setTimeout(clear, 5_000) };
      warmWalletSummary(current, staged, token);
    }, 100);
  }
  function take(address: string, sessionIdentity: string) {
    cancelIntent();
    if (staged?.address === address && staged.sessionIdentity === sessionIdentity && staged.expires > Date.now()) {
      const { client, expiresTimer } = staged;
      clearTimeout(expiresTimer);
      staged = undefined;
      return client;
    }
    clear();
    return makeQueryClient();
  }
  return { schedule, cancelIntent, take, clear };
}
