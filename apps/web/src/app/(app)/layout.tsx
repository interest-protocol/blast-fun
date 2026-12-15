import { mainnetIdentity } from "@blast/core/modules/presale/deployment/mainnet-identity.ts";
import { backendPrivateServerRead } from "@blast/server/private/relay.ts";
import { cookies, headers } from "next/headers";
import type { ReactNode } from "react";

import { FeelProvider } from "#web/components/blast-feel/index.ts";
import { BlastUiRoot } from "#web/components/blast-ui/BlastUiRoot.tsx";
import { APP_HOME_PREFS_COOKIE } from "#web/components/social/app-home/app-home-model.ts";
import { parsePresetPrefs, PRESET_PREFS_COOKIE } from "#web/components/blast-ui/preset-prefs.ts";
import { serverTradeAvailability, type CurveTradeSetup } from "#web/components/launchpad/trade/server-availability.ts";
import { PresaleProviders } from "#web/components/presale/providers/PresaleProviders.tsx";
import { selectedAccountSession } from "#web/components/social/account-selection.ts";
import { BridgeProvider } from "#web/components/social/bridge/bridge-context.tsx";
import { SocialSession } from "#web/components/social/SocialSession.tsx";
import { FirstCoinTap } from "#web/components/social/app-home/FirstCoinTap.tsx";
import { SocialRouteFeedback, SocialShell } from "#web/components/social/SocialShell.tsx";
import { requestLaunchFlags } from "#web/lib/launch-flags.server.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { hasPrivySessionCookie, readHeaderSession } from "#web/modules/social/accounts/header-session.ts";

/** Shared shell and session survive navigation between social, presale, settings and sign-in pages. */
export default async function AppLayout({
  children,
  rail,
  banner,
}: Readonly<{ children: ReactNode; rail: ReactNode; banner: ReactNode }>) {
  const { social, trading } = await requestLaunchFlags();
  if (!social) {
    return children;
  }

  const { presale: config, presaleDeployment, bridge, bridgeOut } = webConfig();
  const jar = await cookies();
  // The ⚡ preset rides every page, so the shell reads it; Home's older cookie seeds a reader who has not set it since.
  const preset = parsePresetPrefs(jar.get(PRESET_PREFS_COOKIE)?.value, jar.get(APP_HOME_PREFS_COOKIE)?.value);
  const requestHeaders = await headers();
  const nonce = requestHeaders.get("x-nonce");
  const initialAccount = await readHeaderSession(
    new Request(`${SITE_ORIGIN}/api/social/me`, { headers: requestHeaders }),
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

  return (
    <BlastUiRoot nonce={nonce}>
      <FirstCoinTap />
      <FeelProvider>
        <PresaleProviders config={config} nonce={nonce} privySession={hasPrivySessionCookie(requestHeaders)}>
          <SocialSession
            initialSelection={selectedAccountSession(requestHeaders.get("cookie") ?? "")}
            accountSeed={initialAccount?.accountSeed}
          >
            <BridgeProvider enabled={bridge} reverseEnabled={bridgeOut}>
              <SocialRouteFeedback>{shell}</SocialRouteFeedback>
            </BridgeProvider>
          </SocialSession>
        </PresaleProviders>
      </FeelProvider>
    </BlastUiRoot>
  );
}
