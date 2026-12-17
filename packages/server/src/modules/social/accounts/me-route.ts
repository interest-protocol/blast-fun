import { SOCIAL_ME_ROUTE, SOCIAL_ME_SIGN_IN_FIELD_HEADER, type PrivyAccountReadProof, type SocialAccountWallet, type SocialMeAccount, type SocialMeResponse } from "@blast/core/modules/social/contracts/me.ts";
import type { SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";

import { signingWallet } from "../wallets/signing-wallet.ts";

/** Lists an account's wallets (`social_wallet_owners`), on the primary. */
export interface SocialAccountWalletLister {
  wallets(accountId: string): Promise<SocialAccountWallet[]>;
  walletsForAccounts?(accountIds: readonly string[]): Promise<ReadonlyMap<string, readonly SocialAccountWallet[]>>;
}

/** Reads the verified caller's account and wallets from one account snapshot. */
export interface SocialMeAccountReader {
  resolveWithWallets(did: string): Promise<SocialMeAccount | null>;
  resolveWalletWithWallets(address: string, sessionId?: string): Promise<SocialMeAccount | null>;
}

/**
 * `GET /api/social/me`: the signed-in caller's Blast Account with its
 * wallets, or `account: null`. A member's first call creates its account row
 * (through the compound account reader). The account-scoped `social_me_read`
 * guard applies; every answer is `Cache-Control: private, no-store`.
 */
export function createSocialMeRoute(dependencies: Readonly<{ kit: SocialRouteKit; accounts: SocialMeAccountReader }>) {
  const { kit, accounts } = dependencies;
  const read = (page: boolean) => kit.route(
    { name: SOCIAL_ME_ROUTE, auth: "account", bucket: "social_me_read", cache: "private" },
    async (context) => {
      const { caller, privyTokenExpiresAtMs } = context;
      const resolved = caller?.kind === "privy"
        ? await accounts.resolveWithWallets(caller.did)
        : caller?.kind === "wallet"
          ? await accounts.resolveWalletWithWallets(caller.address, caller.sessionId)
          : null;
      const account = resolved && caller ? { ...resolved, signing_wallet: signingWallet(caller, resolved.wallets) } : resolved;
      // Only a client that asks can parse the additive fields; older tabs reject unknown fields.
      const body: SocialMeResponse = {
        account: context.request.headers.get(SOCIAL_ME_SIGN_IN_FIELD_HEADER) === "1" ? account : withoutSignInField(account),
      };
      const proof: PrivyAccountReadProof | null = page && body.account && caller?.kind === "privy" && privyTokenExpiresAtMs !== undefined
        ? { did: caller.did, expiresAtMs: privyTokenExpiresAtMs }
        : null;
      const answer = context.json(proof ? { ...body, privy: proof } : body);
      answer.headers.append("Vary", SOCIAL_ME_SIGN_IN_FIELD_HEADER);
      return answer;
    },
  );
  return Object.freeze({ GET: read(false), readForPage: read(true) });
}

/** The account in exactly the shape strict older tabs parse: no `x_or_google_sign_in`, no `signing_wallet`, no wallet `app`. */
function withoutSignInField(account: SocialMeAccount | null): SocialMeAccount | null {
  if (!account) return null;
  const rest = { ...account, wallets: account.wallets.map((wallet) => ({ ...wallet })) };
  delete rest.x_or_google_sign_in;
  delete rest.signing_wallet;
  for (const wallet of rest.wallets) delete wallet.app;
  return rest;
}
