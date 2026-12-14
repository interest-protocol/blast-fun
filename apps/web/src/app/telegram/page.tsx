import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { BlastUiRoot } from "#web/components/blast-ui/BlastUiRoot.tsx";
import { PrivySessionProvider } from "#web/components/presale/providers/PrivySessionProvider.tsx";
import { TelegramConnect } from "./TelegramConnect.tsx";
import { webConfig } from "#web/lib/server-config.ts";
import { hasPrivySessionCookie } from "#web/modules/social/accounts/header-session.ts";

export const metadata: Metadata = {
  title: { absolute: "Telegram · Blast" },
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

// Outside SocialSession so pairing cannot trigger onboarding or account creation.
export default async function TelegramPage() {
  const { privyAppId, telegramEnabled, telegramDepositsEnabled } = webConfig();
  if (!telegramEnabled || !privyAppId) notFound();
  const request = await headers();
  const nonce = request.get("x-nonce");
  return (
    <BlastUiRoot nonce={nonce}>
      <PrivySessionProvider appId={privyAppId} nonce={nonce} sessionCookie={hasPrivySessionCookie(request)}>
        <TelegramConnect depositsEnabled={telegramDepositsEnabled} />
      </PrivySessionProvider>
    </BlastUiRoot>
  );
}
