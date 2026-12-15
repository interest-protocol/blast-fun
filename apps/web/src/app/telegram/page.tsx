import { backendPrivateServerRead } from "@blast/server/private/relay.ts";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { BlastUiRoot } from "#web/components/blast-ui/BlastUiRoot.tsx";
import { PrivySessionProvider } from "#web/components/presale/providers/PrivySessionProvider.tsx";
import { TelegramConnect } from "./TelegramConnect.tsx";
import { webConfig } from "#web/lib/server-config.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { hasPrivySessionCookie, readHeaderSession } from "#web/modules/social/accounts/header-session.ts";

export const metadata: Metadata = {
  title: { absolute: "Telegram · Blast" },
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

// Outside SocialSession so pairing cannot trigger onboarding or account creation.
export default async function TelegramPage() {
  const { canonicalDev, privyAppId, telegramEnabled, telegramOwner, telegramDepositsEnabled } = webConfig();
  if (!telegramEnabled || !telegramOwner || !privyAppId) notFound();
  const request = await headers();
  if (!hasPrivySessionCookie(request)) notFound();

  // Only the signed page read can return an unexpired Privy proof for this account.
  const session = await readHeaderSession(
    new Request(`${SITE_ORIGIN}/api/social/me`, { headers: request }),
    backendPrivateServerRead,
    true,
  );
  const owner = session?.accountSeed;
  if (!owner || owner.did !== telegramOwner.did || owner.account.account_id !== telegramOwner.accountId) notFound();

  const nonce = request.get("x-nonce");
  return (
    <BlastUiRoot nonce={nonce}>
      <PrivySessionProvider appId={privyAppId} nonce={nonce} sessionCookie>
        <TelegramConnect existingSessionOnly offlineAutoAllowed={canonicalDev} depositsEnabled={telegramDepositsEnabled} />
      </PrivySessionProvider>
    </BlastUiRoot>
  );
}
