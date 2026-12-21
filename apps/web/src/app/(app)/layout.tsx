import { mainnetIdentity } from "@blast/core/modules/presale/deployment/mainnet-identity.ts";
import { backendPrivateServerRead } from "@blast/server/private/relay.ts";
import { cookies, headers } from "next/headers";
import { Suspense, type ReactNode } from "react";

import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { phoneDocument } from "#web/lib/phone-document.ts";
import { FeelProvider } from "#web/components/blast-feel/index.ts";
import { BlastUiRoot } from "#web/components/blast-ui/BlastUiRoot.tsx";
import { LEGACY_PRESET_COOKIE, parsePresetPrefs, PRESET_PREFS_COOKIE } from "#web/components/blast-ui/preset-prefs.ts";
import { serverTradeAvailability, type CurveTradeSetup } from "#web/components/launchpad/trade/server-availability.ts";
import { PresaleProviders } from "#web/components/presale/providers/PresaleProviders.tsx";
import { selectedAccountSession } from "#web/components/social/account-selection.ts";
import { BridgeProvider } from "#web/components/social/bridge/bridge-context.tsx";
import { SocialSession } from "#web/components/social/SocialSession.tsx";
import { SocialRouteFeedback, SocialShell } from "#web/components/social/SocialShell.tsx";
import { requestLaunchFlags } from "#web/lib/launch-flags.server.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { hasPrivySessionCookie, readHeaderSession } from "#web/modules/social/accounts/header-session.ts";

type ShellProps = Readonly<{ children: ReactNode; rail: ReactNode; banner: ReactNode }>;

/** Send stylesheet links while the private account and public board reads run.
 * Keep the same shell mounted across navigations and the no-script path inline. */
export default async function AppLayout(props: ShellProps) {
  const { social, trading } = await requestLaunchFlags();
  if (!social) return props.children;
  const request = await headers();
  const shell = <AppShell {...props} trading={trading} />;
  const stream = request.has("x-blast-home-document") && !phoneDocument(request) && await expandedLaunches();
  return <BlastUiRoot nonce={request.get("x-nonce")}>
    {stream ? <Suspense fallback={<>
      <noscript><meta httpEquiv="refresh" content="0;url=/?nojs=1" /></noscript>
      <SkeletonRows label="Home" />
    </>}>{shell}</Suspense> : shell}
  </BlastUiRoot>;
}

async function expandedLaunches() {
  const { parseAppHomePrefs, APP_HOME_PREFS_COOKIE } = await import("#web/components/social/app-home/app-home-model.ts");
  const prefs = parseAppHomePrefs((await cookies()).get(APP_HOME_PREFS_COOKIE)?.value);
  return prefs.top && prefs.tab === "launches";
}

/** Shared shell and session survive navigation between social, presale, settings and sign-in pages. */
async function AppShell({ children, rail, banner, trading }: ShellProps & { trading: boolean }) {
  const { presale: config, presaleDeployment, bridge, bridgeOut } = webConfig();
  const jar = await cookies();
  // The ⚡ preset rides every page, so the shell reads it; Home's older cookie seeds a reader who has not set it since.
  const preset = parsePresetPrefs(jar.get(PRESET_PREFS_COOKIE)?.value, jar.get(LEGACY_PRESET_COOKIE)?.value);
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
  );
}
