"use client";

import type { Menu } from "@base-ui/react/menu";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { useRef, useState } from "react";
import { shortAddress } from "@blast/core/web/format.ts";

import { usePrivySession } from "#web/components/auth/privy-session.ts";
import styles from "#web/components/blast-ui/AppShell.module.css";
import {
  BlastMenu,
  BlastMenuItem,
  BlastMenuSeparator,
  BlastMenuTrigger,
  BlastMenuLinkItem,
  BlastMenuRadioGroup,
  BlastMenuRadioItem,
  BlastMenuRadioItemIndicator,
  BlastSubmenu,
} from "#web/components/blast-ui/BlastMenu.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { CheckIcon, CopyIcon, GoogleLogo, HelmetMark, MahaloLogo, NightlyLogo, ScallopLogo, SlushLogo, WalletIcon, XLogo } from "#web/components/blast-ui/Icons.tsx";
import { DisclosureButton } from "#web/components/blast-ui/Button.tsx";
import { accountMenuPlacement } from "#web/components/blast-ui/menu-placement.ts";
import type { HomeWallet } from "#web/components/blast-ui/portfolio.ts";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import walletStyles from "./HomeWalletSwitcher.module.css";
import { LoadingIndicator, Spinner } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { kitToast } from "#web/components/blast-ui/kit/kit-toast.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { findEmbeddedSuiWallet } from "#web/components/mission-control/privy-embedded-wallet.ts";
import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";
import { diagnosticMessage, PublicError } from "#web/lib/errors.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { signInMethodName, useWalletSuiName, walletCookie, walletSessionName } from "./account-wallets";
import { accountSwitchPending, setAccountSwitchVerifying, switchAccountSession, type AccountSession } from "./account-selection";
import { fetchWalletIdentity } from "./coins/coins-client";
import { withdrawalSwitchBlock, type WithdrawalSwitchBlock } from "./coins/withdraw-attempt";
import { walletIdentityQuery, walletIdentityScope } from "./queries";
import { useSocialViewer } from "./SignInGate";
import { requirePrivyAccessToken } from "./use-active-privy-session";
import { useAccountSwitchPending } from "./use-header-account-state";
import { useSocialAccount } from "./use-social-account";
import { useHomeErrorToast, type HomeErrorToast } from "./use-home-error-toast";
import { useWalletSession } from "./WalletSession";

const VERIFICATION_TIMEOUT_MS = 10_000;
const SWITCH_FAILED = "Could not switch accounts. Try again.";
const switchNotice = { id: "account-switch", tone: "error" } as const;
const WITHDRAWAL_SWITCH_MESSAGE: Record<WithdrawalSwitchBlock, string> = {
  broadcasting: "Wait for your withdrawal to submit before switching accounts.",
  receipt: "Retry your withdrawal to check its status before switching accounts. This won’t send it again.",
};

export function AccountSwitchItems({ closeMenu }: Readonly<{ closeMenu: () => void }>) {
  const viewer = useSocialViewer();
  const privyAvailable = usePrivySessionMounted();
  const wallet = useWalletSession();

  if (!viewer.signedIn || viewer.sessionPending || !wallet.available || !privyAvailable) {
    return null;
  }

  const active = viewer.sessionIdentity === "wallet" ? "wallet" : "privy";
  const walletScope = walletIdentityScope({ sessionIdentity: "wallet", callsign: active === "wallet" ? viewer.callsign : null });
  return <AccountChoices active={active} closeMenu={closeMenu} privyAvailable={privyAvailable} walletScope={walletScope} />;
}

export function HomeWalletSwitcher({ activeWallet }: Readonly<{ activeWallet?: HomeWallet }>) {
  const viewer = useSocialViewer();
  const wallet = useWalletSession();
  const privy = usePrivySession();
  const privyAvailable = usePrivySessionMounted();
  const phone = usePhoneLayout();
  const menu = useRef<Menu.Root.Actions>(null);
  const switching = useAccountSwitchPending();
  const homeError = useHomeErrorToast();

  if (!wallet.available) return null;

  const active = viewer.sessionIdentity === "wallet" ? "wallet" : "privy";
  const name = active === "wallet" ? walletSessionName(activeWallet?.address) : signInMethodName(privy.user);
  const walletScope = walletIdentityScope({ sessionIdentity: "wallet", callsign: active === "wallet" ? viewer.callsign : null });
  const label = phone && activeWallet && activeWallet.label === shortAddress(activeWallet.address)
    ? shortAddress(activeWallet.address, 4, 4)
    : activeWallet?.label ?? "Wallets";
  const description = activeWallet ? `${name} · ${activeWallet.address}` : name;

  async function copyAddress(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      kitToast({ text: "Address copied" });
    } catch {
      kitToast({ tone: "err", text: "Couldn’t copy the address." });
    }
  }

  return (
    <BlastMenu actionsRef={menu} anchored={!phone} className={walletStyles.picker}
      label="Wallets" placement={accountMenuPlacement} surface="kit" trigger={
        <BlastMenuTrigger data-header-wallet="" aria-label={activeWallet ? `Wallets, active: ${activeWallet.label}` : "Wallets"}
          aria-description={description} className={walletStyles.trigger} title={activeWallet?.address ?? name}
          render={<DisclosureButton leadingIcon={switching ? <span className={walletStyles.mark}><Spinner /></span> : <ProviderMark name={name} />} size="chip">
            <span className={walletStyles.label}>{label}</span>
            {switching ? <span className={walletStyles.switchStatus} role="status">Switching wallets</span> : null}
          </DisclosureButton>} />
      }>
      <AccountChoices active={active} closeMenu={() => menu.current?.close()} home homeError={homeError} privyAvailable={privyAvailable} walletScope={walletScope} />
      {activeWallet && <>
        <BlastMenuSeparator className="mm-sep" />
        <BlastMenuItem className="mm-i" disabled={switching} onClick={() => { void copyAddress(activeWallet.address); }}>
          <CopyIcon /> Copy address
        </BlastMenuItem>
      </>}
    </BlastMenu>
  );
}

const providerMarks: Readonly<Record<string, React.ReactNode>> = {
  x: <XLogo />,
  google: <GoogleLogo />,
  "blast account": <HelmetMark />,
  slush: <SlushLogo />,
  nightly: <NightlyLogo />,
  scallop: <ScallopLogo />,
  mahalo: <MahaloLogo />,
};

function ProviderMark({ name }: Readonly<{ name: string }>) {
  const key = name.toLowerCase();
  const provider = Object.hasOwn(providerMarks, key) ? key : key.split(" ", 1)[0] ?? "";
  const mark = Object.hasOwn(providerMarks, provider) ? providerMarks[provider] : null;
  return <span aria-hidden="true" className={walletStyles.mark}>{mark ?? <WalletIcon />}</span>;
}

function AccountChoices({ active, closeMenu, home = false, homeError, privyAvailable, walletScope }: Readonly<{
  active: AccountSession;
  closeMenu: () => void;
  home?: boolean;
  /** Home's failure toast, from a part that outlives this menu's rows. */
  homeError?: HomeErrorToast;
  privyAvailable: boolean;
  walletScope: string;
}>) {
  const privy = usePrivySession();
  const wallet = useWalletSession();
  const { account } = useSocialAccount();
  const client = useAppQueryClient();
  const run = useShellActions();
  const shellToast = useToast();
  // Home passes its kit toast; the V1 account submenu keeps the shell's toasts.
  function notifyError(message: string, code: string): void {
    const detail = <DiagnosticText message={diagnosticMessage(message, { code })} />;
    if (homeError) homeError(message, detail, switchNotice.id);
    else shellToast(message, { ...switchNotice, titleContent: detail });
  }
  const [pendingSession, setPendingSession] = useState<AccountSession | null>(null);
  const pending = useAccountSwitchPending();

  const walletQuery = walletIdentityQuery(walletScope, walletCookie);
  const walletRead = useQuery({ ...walletQuery, enabled: wallet.active, refetchOnWindowFocus: false }, client);
  const walletAddress = walletRead.data?.address;
  const walletName = walletSessionName(walletAddress);
  const privyAddress = findEmbeddedSuiWallet(privy.user)?.address;

  function reportWithdrawalBlock(): boolean {
    const block = withdrawalSwitchBlock();
    if (!block) {
      return false;
    }
    notifyError(WITHDRAWAL_SWITCH_MESSAGE[block], "withdrawal_switch_blocked");
    return true;
  }

  function reportSwitchFailure() {
    notifyError(SWITCH_FAILED, "account_switch_failed");
  }

  function signIn(session: AccountSession) {
    if (accountSwitchPending() || reportWithdrawalBlock()) {
      return;
    }
    if (!wallet.keepAccount(active)) {
      reportSwitchFailure();
      return;
    }
    closeMenu();
    run("openAccountSignIn", session);
  }

  function select(session: AccountSession) {
    if (session === active || accountSwitchPending() || reportWithdrawalBlock()) {
      return;
    }
    setPendingSession(session);
    setAccountSwitchVerifying(true);
    const getAccessToken = session === "wallet" ? walletCookie : () => requirePrivyAccessToken(privy.getAccessToken);
    const verified = verifyAccountSwitch(async (signal) => {
      unwrapApiResult(await fetchWalletIdentity({ getAccessToken, signal }));
    });
    void verified.then(() => {
      if (!switchAccountSession(session)) {
        setPendingSession(null);
        setAccountSwitchVerifying(false);
        if (!reportWithdrawalBlock()) {
          reportSwitchFailure();
        }
      }
    }).catch((cause: unknown) => {
      setPendingSession(null);
      setAccountSwitchVerifying(false);
      if (session === "wallet" && cause instanceof PublicError && cause.httpStatus === 401) {
        wallet.refresh();
        signIn("wallet");
        return;
      }
      reportSwitchFailure();
    });
  }

  const choices = (
    <>
      <BlastMenuRadioGroup value={active}>
        {(privy.authenticated || active === "privy") && (
          <AccountRow session="privy" name={signInMethodName(privy.user)} address={privyAddress} showProvider={home} pending={pending} pendingSession={pendingSession} onSelect={select} />
        )}
        {wallet.active && (
          <AccountRow session="wallet" name={walletName} address={walletAddress} showProvider={home} pending={pending} pendingSession={pendingSession} onSelect={select} />
        )}
      </BlastMenuRadioGroup>
      <AccountActions active={active} home={home} pending={pending} privyReady={privyAvailable && privy.ready}
        privySignedIn={privy.authenticated} walletSignedIn={wallet.active} walletCount={account?.wallets.length ?? 0} onSignIn={signIn} />
    </>
  );

  return home ? choices : (
    <BlastSubmenu
      className={clsx(styles.menu, styles.accountSubmenu)}
      label="Accounts"
      trigger={<span className={styles.mtext}><b>Accounts</b></span>}
      triggerClassName={clsx(styles.mitem, styles.accountsTrigger)}
    >
      {choices}
    </BlastSubmenu>
  );
}

function AccountActions({ active, home, pending, privyReady, privySignedIn, walletSignedIn, walletCount, onSignIn }: Readonly<{
  active: AccountSession;
  home: boolean;
  pending: boolean;
  privyReady: boolean;
  privySignedIn: boolean;
  walletSignedIn: boolean;
  walletCount: number;
  onSignIn: (session: AccountSession) => void;
}>) {
  const multiple = walletCount > 1 || (walletSignedIn && privySignedIn);
  const choice = home ? "mm-i" : clsx(styles.mitem, styles.accountChoice);
  return (
    <>
      {active === "wallet" && privyReady && !privySignedIn && (
        <BlastMenuItem className={choice} closeOnClick={false} disabled={pending} onClick={() => onSignIn("privy")}>Add Blast account</BlastMenuItem>
      )}
      {active === "privy" && !walletSignedIn && (
        <BlastMenuItem className={choice} closeOnClick={false} disabled={pending} onClick={() => onSignIn("wallet")}>{home ? "Connect wallet" : "Sign in with Slush"}</BlastMenuItem>
      )}
      {home && <HomeWalletLinks className={choice} multiple={multiple} pending={pending} />}
    </>
  );
}

function HomeWalletLinks({ className, multiple, pending }: Readonly<{ className: string; multiple: boolean; pending: boolean }>) {
  return (
    <>
      <BlastMenuLinkItem className={className} aria-disabled={pending || undefined} href={pending ? undefined : "/settings#settings-wallets"}>Link wallet</BlastMenuLinkItem>
      {multiple && <BlastMenuLinkItem className={className} aria-disabled={pending || undefined} href={pending ? undefined : "/portfolio"}>All wallets</BlastMenuLinkItem>}
    </>
  );
}

async function verifyAccountSwitch(verify: (signal: AbortSignal) => Promise<void>): Promise<void> {
  const controller = new AbortController();
  let deadline: number | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    deadline = window.setTimeout(() => {
      reject(new Error("Account verification timed out."));
      controller.abort();
    }, VERIFICATION_TIMEOUT_MS);
  });
  try {
    await Promise.race([verify(controller.signal), timedOut]);
  } finally {
    window.clearTimeout(deadline);
  }
}

function AccountRow({ session, name, address, showProvider, pending, pendingSession, onSelect }: Readonly<{
  session: AccountSession;
  name: string;
  address?: string | null;
  showProvider: boolean;
  pending: boolean;
  pendingSession: AccountSession | null;
  onSelect: (session: AccountSession) => void;
}>) {
  const suiName = useWalletSuiName(address);

  return (
    <BlastMenuRadioItem
      className={showProvider ? clsx("mm-i", walletStyles.choice) : clsx(styles.mitem, styles.accountChoice)}
      closeOnClick={false}
      disabled={pending}
      onClick={() => onSelect(session)}
      title={address ?? undefined}
      value={session}
    >
      {showProvider ? <ProviderMark name={name} /> : null}
      <span className={styles.mtext}>
        <b><span className={clsx("nm", showProvider && walletStyles.label)}>{suiName ?? name}</span></b>
        {address && (
          <span className={styles.accountMenuDetails}>
            {suiName && <span className="nm">{name} ·</span>}
            <span>{shortAddress(address)}</span>
          </span>
        )}
      </span>
      <span className={styles.accountChoiceStatus}>
        {pendingSession === session ? (
          <LoadingIndicator label={`Switching to ${suiName ?? name}`} />
        ) : (
          <BlastMenuRadioItemIndicator aria-hidden="true"><CheckIcon /></BlastMenuRadioItemIndicator>
        )}
      </span>
    </BlastMenuRadioItem>
  );
}
