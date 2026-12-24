import { mainnetIdentity } from "@blast/core/modules/presale/deployment/mainnet-identity.ts";
import { backendPrivateServerRead } from "@blast/server/private/relay.ts";
import { cookies, headers } from "next/headers";
import type { ReactNode } from "react";

import { AssistantProvider } from "#web/components/assistant/AssistantSlot.tsx";
import { FeelProvider } from "#web/components/blast-feel/index.ts";
import { BlastUiRoot } from "#web/components/blast-ui/BlastUiRoot.tsx";
import { LEGACY_PRESET_COOKIE, parsePresetPrefs, PRESET_PREFS_COOKIE } from "#web/components/blast-ui/preset-prefs.ts";
import { serverTradeAvailability, type CurveTradeSetup } from "#web/components/launchpad/trade/server-availability.ts";
import { PresaleProviders } from "#web/components/presale/providers/PresaleProviders.tsx";
import { PublicPage } from "#web/components/PublicPage.tsx";
import { selectedAccountSession } from "#web/components/social/account-selection.ts";
import { BridgeProvider } from "#web/components/social/bridge/bridge-context.tsx";
import { WalletStart } from "#web/components/social/profile/WalletStart.tsx";
import { SocialSession } from "#web/components/social/SocialSession.tsx";
import { SocialRouteFeedback, SocialShell } from "#web/components/social/SocialShell.tsx";
import { TradeFlights } from "#web/components/social/TradeFlights.tsx";
import { requestLaunchFlags } from "#web/lib/launch-flags.server.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { expectedWallets, hasPrivySessionCookie, readHeaderSession } from "#web/modules/social/accounts/header-session.ts";
import { readHeaderWallet } from "#web/modules/social/accounts/header-wallet.ts";

/** Shared shell and session survive navigation between social, presale, settings and sign-in pages. */
export default async function AppLayout({
  children,
  rail,
  banner,
}: Readonly<{ children: ReactNode; rail: ReactNode; banner: ReactNode }>) {
  const requestHeaders = await headers();
  const nonce = requestHeaders.get("x-nonce");
  const { social, trading, assistant } = await requestLaunchFlags();
  if (!social) {
    // As in the app shell, the layout owns the page's <main>.
    return <PublicPage nonce={nonce}><main>{children}</main></PublicPage>;
  }

  const { presale: config, presaleDeployment, bridge, bridgeOut } = webConfig();
  const jar = await cookies();
  // The ⚡ preset rides every page, so the shell reads it; Home's older cookie seeds a reader who has not set it since.
  const preset = parsePresetPrefs(jar.get(PRESET_PREFS_COOKIE)?.value, jar.get(LEGACY_PRESET_COOKIE)?.value);
  const accountRequest = new Request(`${SITE_ORIGIN}/api/social/me`, { headers: requestHeaders });
  const initialAccount = await readHeaderSession(
    accountRequest,
    backendPrivateServerRead,
    config.privyAppId.status === "available",
  );
  // Request-local, no I/O: a Home row's Buy mounts the coin page's curve rail with it.
  const curveTrade: CurveTradeSetup = {
    availability: serverTradeAvailability(webConfig(), trading),
    connection: { privyAppId: webConfig().privyAppId, nonce: nonce ?? "" },
  };

  const shell = (
    <SocialShell
      banner={banner}
      initialPreset={preset}
      curveTrade={curveTrade}
      initialSession={initialAccount?.session ?? null}
      initialProfile={initialAccount?.profileSeed ?? null}
      presaleDeployed={mainnetIdentity(presaleDeployment) !== null}
      rail={rail}
      trading={trading}
    >
      {children}
    </SocialShell>
  );

  const app = (
    <FeelProvider>
      <TradeFlights />
      <PresaleProviders config={config} nonce={nonce} privySession={hasPrivySessionCookie(requestHeaders)}>
        <SocialSession
          initialSelection={selectedAccountSession(requestHeaders.get("cookie") ?? "")}
          accountSeed={initialAccount?.accountSeed}
          walletCount={expectedWallets(initialAccount, accountRequest)}
          servedWallet={readHeaderWallet(accountRequest, initialAccount?.accountSeed, backendPrivateServerRead)}
        >
          <BridgeProvider enabled={bridge} reverseEnabled={bridgeOut}>
            <SocialRouteFeedback><AssistantProvider on={assistant}>{shell}</AssistantProvider></SocialRouteFeedback>
          </BridgeProvider>
        </SocialSession>
      </PresaleProviders>
    </FeelProvider>
  );
  const preview = requestHeaders.get("x-blast-wallet-document") === "1" && webConfig().canonicalDev;
  return <BlastUiRoot nonce={nonce}>
    {preview ? <WalletStart app={app}>{children}</WalletStart> : app}
  </BlastUiRoot>;
}
