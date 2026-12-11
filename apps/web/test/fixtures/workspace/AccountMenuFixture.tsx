"use client";

import { QueryClient } from "@tanstack/react-query";
import { useState } from "react";

import clsx from "clsx";

import { AppShell } from "../../../src/components/blast-ui/AppShell.tsx";
import styles from "../../../src/components/blast-ui/AppShell.module.css";
import { BlastSubmenu } from "../../../src/components/blast-ui/BlastMenu.tsx";
import { bricolage, geist, geistMono } from "../../../src/components/blast-ui/fonts.ts";
import { ShellPrefsBoot } from "../../../src/components/blast-ui/ShellPrefsBoot.tsx";
import { SignedOutAccountRow } from "../../../src/components/social/AccountSwitchItems.tsx";
import { SocialViewerProvider } from "../../../src/components/social/SignInGate.tsx";
import { queryKeys } from "../../../src/lib/query/keys.ts";
import { QueryProvider } from "../../../src/lib/query/provider.tsx";

const EMBEDDED = `0x${"1f".repeat(32)}`;
const NAMED = `0x${"2a".repeat(32)}`;
const token = async () => null;

/**
 * Every data case of the Accounts menu's signed-out Blast account row, inside a
 * real menu, so its width, truncation and tap target can be seen at phone and
 * desktop size (PR #600).
 */
export function AccountMenuFixture({ initial }: { initial: Record<string, string | undefined> }) {
  const [client] = useState(() => {
    const cache = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false, refetchOnWindowFocus: false } } });
    cache.setQueryData(queryKeys.suiName(NAMED), "jose.sui");
    return cache;
  });
  return <QueryProvider client={client}><div className={`${bricolage.variable} ${geist.variable} ${geistMono.variable}`} data-blast-ui="" data-theme={initial.theme ?? "dark"} suppressHydrationWarning>
    <ShellPrefsBoot nonce={null} />
    <SocialViewerProvider signedIn callsign="fixture-reader" getAccessToken={token}>
      <AppShell
        accountMenuItems={() => (
          <BlastSubmenu
            className={clsx(styles.menu, styles.accountSubmenu)}
            label="Accounts"
            trigger={<span className={styles.mtext}><b>Accounts</b></span>}
            triggerClassName={clsx(styles.mitem, styles.accountsTrigger)}
          >
            <SignedOutAccountRow address={EMBEDDED} disabled={false} handle="blast__jose" name="X" onSignIn={() => {}} />
            <SignedOutAccountRow address={EMBEDDED} disabled={false} handle="a_very_long_trader_handle" name="X" onSignIn={() => {}} />
            <SignedOutAccountRow address={NAMED} disabled={false} handle="blast__jose" name="X" onSignIn={() => {}} />
            <SignedOutAccountRow address={EMBEDDED} disabled={false} handle={null} name="Blast account" onSignIn={() => {}} />
            <SignedOutAccountRow address={null} disabled={false} handle={null} name="Blast account" onSignIn={() => {}} />
            <SignedOutAccountRow address={EMBEDDED} disabled handle="blast__jose" name="X" onSignIn={() => {}} />
          </BlastSubmenu>
        )}
        portfolio={{ status: "unavailable" }}
        signInHref="/sign-in"
        signedIn
        viewer={{ accountId: "fixture-reader", callsign: "fixture-reader", displayName: "Fixture reader", avatarUrl: null, verified: false }}
      >
        <p>Open the account menu to see the signed-out Blast account rows.</p>
      </AppShell>
    </SocialViewerProvider>
  </div></QueryProvider>;
}
