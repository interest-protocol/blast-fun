import { withAnyAbort } from "#web/lib/any-abort.ts";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import { SOCIAL_ME_SIGN_IN_FIELD_HEADER, privyAccountReadProofSchema, socialMeResponseSchema } from "@blast/core/modules/social/contracts/me.ts";
import { readWalletSessionToken } from "@blast/core/modules/social/wallet-sign-in/session-cookies.ts";

import { selectedAccountSession } from "#web/components/social/account-selection.ts";
import { shellViewerOf } from "#web/components/blast-ui/shell-viewer.ts";
import type { HeaderProfileSeed, HeaderSession } from "#web/components/social/use-header-session.ts";
import type { PrivyAccountSeed } from "#web/components/social/use-social-account.ts";

type HeaderAccountRead = Readonly<{ session: HeaderSession; accountSeed?: PrivyAccountSeed; profileSeed?: HeaderProfileSeed; walletCount?: number }>;

const SIGNED_OUT: HeaderAccountRead = { session: { signedIn: false, viewer: null, viewerLoading: false, viewerError: false } };
const HEADER_SESSION_TIMEOUT_MS = 1_000;
/** One in ten expected answers logs its time; a timeout, failure or server error always does. */
const HEADER_SESSION_SAMPLE_RATE = 0.1;
const EXPECTED_OUTCOMES: ReadonlySet<string> = new Set(["signed_in", "no_account", "ready", "syncing", "aborted", "status_401"]);

/** How long a read for the header took: the account the page waits on, or the balance it streams after. */
export function recordHeaderRead(name: "social.header_session" | "social.header_wallet", startedMs: number, outcome: string): void {
  observeMetric(
    name,
    { outcome, durationMs: Math.round(performance.now() - startedMs) },
    { sampleRate: EXPECTED_OUTCOMES.has(outcome) ? HEADER_SESSION_SAMPLE_RATE : 1 },
  );
}

/** The request carries a Privy access or session cookie: the page loads Privy's SDK at once. */
export function hasPrivySessionCookie(headers: Headers): boolean {
  return (headers.get("cookie") ?? "").split(";").some((part) => /^privy-(?:token|session)=/.test(part.trim()));
}

/** How many wallets the page holds room for: the read's own count, or one when only a session cookie says there is an account. */
export function expectedWallets(read: HeaderAccountRead | null, request: Request): number {
  if (read) return read.walletCount ?? 0;
  return Number(hasPrivySessionCookie(request.headers) || readWalletSessionToken(request) !== null);
}

/** A request-local read through the existing me handler; credentials never reach client props. */
export async function readHeaderSession(
  request: Request,
  readMe: (request: Request) => Promise<Response>,
  privyEnabled: boolean,
): Promise<HeaderAccountRead | null> {
  // The proxy strips this marker everywhere else. A null seed leaves the
  // account pending until SocialSession resolves it through the usual me read.
  if (request.headers.get("x-blast-wallet-document") === "1") return null;
  const cookieHeader = request.headers.get("cookie") ?? "";
  const selection = selectedAccountSession(cookieHeader);
  const usePrivy = privyEnabled && selection !== "wallet";
  const privyToken = usePrivy ? readPrivyAccessCookie(cookieHeader) : null;
  if (privyToken === undefined) return null;
  if (!privyToken && (selection === "privy" || !readWalletSessionToken(request))) {
    // Existing Privy sessions may live only in local storage; absence is not proof of sign-out.
    return privyEnabled ? null : SIGNED_OUT;
  }

  const headers = pageReadHeaders(request, privyToken);
  // This build reads the additive fields, so the seeded account carries them (`signing_wallet` signs an unlink).
  headers.set(SOCIAL_ME_SIGN_IN_FIELD_HEADER, "1");
  // Bun restores trusted SSR metadata only after verifying the separate read-only proof.
  // With Privy enabled, an unselected wallet cookie can coexist with a browser-only Privy session.
  const explicitWallet = selection === "wallet" || !privyEnabled;
  return readAccount(request, headers, readMe, { privyEnabled, sentPrivyToken: privyToken !== null, explicitWallet });
}

/** The page's own headers with the reader's Privy cookie as the credential; an Authorization header it came with is never passed on. */
export function pageReadHeaders(request: Request, privyToken: string | null): Headers {
  const headers = new Headers(request.headers);
  headers.delete("authorization");
  if (privyToken) headers.set("authorization", `Bearer ${privyToken}`);
  return headers;
}

/** The me read within the header's wait; every outcome is timed (`recordHeaderRead`). */
async function readAccount(
  request: Request,
  headers: Headers,
  readMe: (request: Request) => Promise<Response>,
  { privyEnabled, sentPrivyToken, explicitWallet }: Readonly<{
    privyEnabled: boolean;
    sentPrivyToken: boolean;
    explicitWallet: boolean;
  }>,
): Promise<HeaderAccountRead | null> {
  const startedMs = performance.now();
  const deadline = AbortSignal.timeout(HEADER_SESSION_TIMEOUT_MS);
  try {
    return await withAnyAbort([request.signal, deadline], undefined, async (signal) => {
      const response = await readMe(new Request(request.url, { headers, signal }));
      if (!response.ok) {
        // The relay answers its own 503 when either signal aborts it, so the signals say why the wait ended.
        recordHeaderRead("social.header_session", startedMs, cutShort(request, deadline) ?? `status_${response.status}`);
        return response.status === 401 && !privyEnabled ? SIGNED_OUT : null;
      }
      // The shared account schema strips the private proof. Validate that field
      // separately below without loading a second copy of Zod in the web shell.
      const body: unknown = await response.json();
      const { account } = socialMeResponseSchema.parse(body);
      signal.throwIfAborted();
      recordHeaderRead("social.header_session", startedMs, account ? "signed_in" : "no_account");
      // First-time account creation remains in the existing client sign-in flow.
      if (!account) return null;
      const session: HeaderSession = { signedIn: true, viewer: shellViewerOf(account), viewerLoading: false, viewerError: false };
      const proof = sentPrivyToken && typeof body === "object" && body !== null && "privy" in body
        ? privyAccountReadProofSchema.safeParse(body.privy).data
        : undefined;
      const accountSeed = proof && proof.expiresAtMs > Date.now() ? { ...proof, account } : undefined;
      return { session, accountSeed, profileSeed: profileSeedFor(account.avatar_url, accountSeed?.did, explicitWallet), walletCount: account.wallets.length };
    });
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    recordHeaderRead("social.header_session", startedMs, timedOut ? "timeout" : (cutShort(request, deadline) ?? "failed"));
    return null;
  }
}

function profileSeedFor(avatarUrl: string | null, privyDid: string | undefined, explicitWallet: boolean): HeaderProfileSeed | undefined {
  const sessionIdentity = privyDid ?? (explicitWallet ? "wallet" : null);
  return sessionIdentity && avatarUrl ? { sessionIdentity, avatarUrl } : undefined;
}

/** Why the read ended early: its wait ran out, or the visitor left. */
export function cutShort(request: Request, deadline: AbortSignal): "timeout" | "aborted" | null {
  if (deadline.aborted) return "timeout";
  return request.signal.aborted ? "aborted" : null;
}

/** A refreshable or malformed cookie leaves the browser to resolve Privy's session. */
export function readPrivyAccessCookie(cookieHeader: string): string | null | undefined {
  const cookies = cookieHeader.split(";").map((part) => part.trim());
  const tokens = cookies.filter((part) => part.startsWith("privy-token=")).map((part) => part.slice("privy-token=".length));
  if (tokens.length === 0) {
    return cookies.some((part) => part.startsWith("privy-session=")) ? undefined : null;
  }
  const [token] = tokens;
  return tokens.length === 1 && token && token.length <= 8192 && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token) ? token : undefined;
}
