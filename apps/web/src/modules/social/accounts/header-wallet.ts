import { socialPortfolioReadPath, socialPortfolioSchema } from "@blast/core/modules/social/contracts/portfolio.ts";

import type { ServedWallet } from "#web/components/social/served-wallet.tsx";
import type { PrivyAccountSeed } from "#web/components/social/use-social-account.ts";
import { sessionWallet } from "#web/components/social/viewer-session.ts";

import { cutShort, pageReadHeaders, readPrivyAccessCookie, recordHeaderRead } from "./header-session.ts";
import { readSocialAnswer } from "#web/components/social/social-api.ts";

/** Ours: past this the browser's own read is as close, and the page's response should not stay open for it. */
const HEADER_WALLET_TIMEOUT_MS = 2_000;

/**
 * The balance of the wallet the reader's Privy sign-in holds, read with the credential the page came with and
 * streamed after it: the page never waits for it. Undefined when there is nothing to read; a failure is null,
 * and the browser then reads the balance itself, as it did before. Privy only: a wallet session is known at once.
 */
export function readHeaderWallet(
  request: Request,
  seed: PrivyAccountSeed | undefined,
  read: (request: Request) => Promise<Response>,
): Promise<ServedWallet | null> | undefined {
  // Only a page load starts without a session in the browser. A refresh in place already has one.
  if (!seed || request.headers.get("sec-fetch-dest") !== "document") return undefined;
  const address = sessionWallet(seed.account.wallets, "privy");
  const token = readPrivyAccessCookie(request.headers.get("cookie") ?? "");
  return address && token ? readSummary(request, { did: seed.did, address, token }, read) : undefined;
}

async function readSummary(
  request: Request,
  { did, address, token }: Readonly<{ did: string; address: string; token: string }>,
  read: (request: Request) => Promise<Response>,
): Promise<ServedWallet | null> {
  const startedMs = performance.now();
  const deadline = AbortSignal.timeout(HEADER_WALLET_TIMEOUT_MS);
  try {
    const signal = AbortSignal.any([request.signal, deadline]);
    const url = new URL(socialPortfolioReadPath({ summary: true, wallet: address }), request.url);
    const response = await read(new Request(url, { headers: pageReadHeaders(request, token), signal }));
    if (!response.ok) {
      recordHeaderRead("social.header_wallet", startedMs, cutShort(request, deadline) ?? `status_${response.status}`);
      return null;
    }
    const portfolio = readSocialAnswer(socialPortfolioSchema, await response.json())?.data;
    if (!portfolio) throw new TypeError("The portfolio answer is not readable.");
    signal.throwIfAborted();
    const ready = portfolio.wallet_sync?.status === "ready";
    recordHeaderRead("social.header_wallet", startedMs, ready ? "ready" : "syncing");
    return ready ? { did, address, portfolio, readAtMs: Date.now() } : null;
  } catch {
    recordHeaderRead("social.header_wallet", startedMs, cutShort(request, deadline) ?? "failed");
    return null;
  }
}
