import type { QueryClient } from "@tanstack/react-query";

import { PublicError } from "#web/lib/errors.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

import { portfolioQuery } from "./queries";
import { readSocialAccount } from "./social-account-client";
import type { SwitchCandidate } from "./WalletSession";

/** The three parallel reads share one Privy lookup. A 401 retry still gets a fresh token. */
export function switchTokenSource(read: () => Promise<string>) {
  let pending: Promise<string> | undefined;
  return () => pending ??= read().finally(() => { pending = undefined; });
}

export class SwitchWalletChanged extends Error {}

/** Parallel GETs with the destination session. Only verification may publish this client. */
export async function stageWalletReads(
  current: QueryClient,
  { address, sessionIdentity, client }: Required<SwitchCandidate>,
  getAccessToken: () => Promise<string | null>,
  signal: AbortSignal,
  identity: Promise<void>,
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
  // fetchSocialAccount can create an account. Defer that path until after activation.
  const read = () => readSocialAccount({ getAccessToken, signal });
  const [, first] = await Promise.all([identity, read()]);
  signal.throwIfAborted();
  // On first use, the identity lookup itself may save the embedded wallet mapping.
  const listed = (state: typeof first) => state.account?.wallets.some((wallet) => wallet.address === address);
  const state = sessionIdentity !== "wallet" && first.account && !listed(first) ? await read() : first;
  signal.throwIfAborted();
  if (state.status === "signed_out") throw new PublicError("Sign in again.", { httpStatus: 401 });
  if (state.status !== "ready") throw new Error("Account unavailable");
  if (!state.account) return;
  if (!listed(state)) throw new SwitchWalletChanged();
  client.setQueryData(queryKeys.me.account(sessionIdentity), state);
}
