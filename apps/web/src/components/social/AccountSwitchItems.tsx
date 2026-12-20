"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import type { Menu } from "@base-ui/react/menu";
import { useQuery } from "@tanstack/react-query";
import { getWallets } from "@wallet-standard/app";
import clsx from "clsx";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { shortAddress } from "@blast/core/web/format.ts";

import { rotateSession } from "#web/lib/browser-session.ts";
import { DesktopAccountMenu, PendingWalletRow, WalletDisclosure } from "#web/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx";
import { AccountIdentity } from "#web/components/blast-ui/blocks/home/AccountIdentity.tsx";
import { shellViewerOf } from "#web/components/blast-ui/shell-viewer.ts";
import { LinkWalletMenuItem } from "#web/components/blast-ui/LinkWalletMenuItem.tsx";
import { usePrivySession } from "#web/components/auth/privy-session.ts";
import styles from "#web/components/blast-ui/AppShell.module.css";
import {
  BlastMenu,
  BlastMenuItem,
  BlastMenuTrigger,
  BlastMenuRadioGroup,
  BlastMenuRadioItem,
  BlastMenuRadioItemIndicator,
  BlastSubmenu,
} from "#web/components/blast-ui/BlastMenu.tsx";
import { CopyGlyph, CopyStatus, useCopy } from "#web/components/blast-ui/CopyButton.tsx";
import { CheckIcon, DisconnectIcon, GoogleLogo, HelmetMark, MahaloLogo, NightlyLogo, ScallopLogo, SlushLogo, WalletIcon, XLogo } from "#web/components/blast-ui/Icons.tsx";
import { DisclosureButton } from "#web/components/blast-ui/Button.tsx";
import { MENU_PHONE_QUERY } from "#web/components/blast-ui/menu-motion.ts";
import { accountMenuPlacement } from "#web/components/blast-ui/menu-placement.ts";
import type { HomeWallet } from "#web/components/blast-ui/portfolio.ts";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import walletStyles from "./HomeWalletSwitcher.module.css";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { kitToast } from "#web/components/blast-ui/kit/kit-toast.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { findEmbeddedSuiWallet } from "#web/components/mission-control/privy-embedded-wallet.ts";
import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";
import { hasWalletSessionHint } from "#web/components/sign-in/wallet-sign-in-client.ts";
import { connectLinkedWallet, showUnavailableWallet } from "./wallet-switch-recovery";
import { PublicError } from "#web/lib/errors.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import {
  hasOutsideWallet,
  listsWallet,
  walletXHandle,
  LIVE_WALLET,
  signInMethodName,
  useRowSuiName,
  walletCookie,
  walletMenuRows,
  walletSessionName,
  walletTriggerText,
  walletValue,
  type RowValue,
} from "./account-wallets";
import {
  accountSwitchPending,
  setAccountSwitchVerifying,
  setWalletEnding,
  subscribeAccountSwitch,
  switchAccountSession,
  walletEndPending,
  type AccountSession,
} from "./account-selection";
import { readSocialAccount } from "./social-account-client";
import { fetchWalletIdentity } from "./coins/coins-client";
import { openLinkedWallet } from "./settings/settings-client";
import { withdrawalSwitchBlock, type WithdrawalSwitchBlock } from "./coins/withdraw-attempt";
import { previewWallet, rememberWallet } from "./wallet-switch-preview";
import { createWalletWarmup, stageWalletReads, switchTokenSource, SwitchWalletChanged } from "./wallet-switch-reads";
import { walletIdentityQuery, walletIdentityScope } from "./queries";
import { loadWalletSigner, useExternalWalletApp } from "./use-external-wallet-app";
import { useCaptureViewerScope, useSocialViewer } from "./SignInGate";
import { requirePrivyAccessToken } from "./use-active-privy-session";
import { useAccountSwitchPending } from "./use-header-account-state";
import { useSocialAccount } from "./use-social-account";
import { useWalletSession } from "./WalletSession";
import { viewerSession } from "./viewer-session";

function walletHandle(handle?: string | null) {
  return handle ? "@" + handle : null;
}

const VERIFICATION_TIMEOUT_MS = 10_000;
const SWITCH_FAILED = "Could not switch wallets. Try again.";
const WALLET_UNLINKED = "That wallet is no longer linked to your account. Link it again in Settings.";
const DISCONNECT_FAILED = "Could not disconnect the wallet. Try again.";
const COPY_FAILED = "Couldn’t copy the address.";
const SWITCH_RATE_LIMITED = "Too many wallet switches. Wait a few minutes, then try again.";
/** How long a row's copy icon shows its check. */
const COPIED_HOLD_MS = 1_000;
const switchNotice = { id: "account-switch", tone: "error" } as const;
const WITHDRAWAL_SWITCH_MESSAGE: Record<WithdrawalSwitchBlock, string> = {
  broadcasting: "Wait for your withdrawal to submit before switching wallets.",
  receipt: "Retry your withdrawal to check its status before switching wallets. This won’t send it again.",
};

const OPEN_REFUSAL_NOTICE: ReadonlyMap<string, string> = new Map([
  ["wallet_unlink_changed", WALLET_UNLINKED],
  ["rate_limited", SWITCH_RATE_LIMITED],
]);

/** Opens a linked wallet's session from the Privy session; on failure, the server's refusal code when it gave one. */
async function openLinkedSession(getAccessToken: () => Promise<string>, address: string): Promise<Readonly<{ ok: true } | { ok: false; refusal: string | null }>> {
  let refusal: string | null = null;
  try {
    await verifyAccountSwitch(async (signal) => {
      const result = await openLinkedWallet({ getAccessToken, signal }, address);
      refusal = result.status === "refused" ? result.code : null;
      unwrapApiResult(result);
    });
    return { ok: true };
  } catch {
    return { ok: false, refusal };
  }
}

const notEnding = () => false;

function endSession(end: () => Promise<void>): Promise<boolean> {
  return end().then(() => true, () => false);
}

/** Opening a linked wallet connects it first: its kit (code only) loads early, so the connect popup opens inside the tap. */
function usePreloadWalletSigner(when: boolean): void {
  useEffect(() => {
    if (when) void loadWalletSigner().catch(() => undefined);
  }, [when]);
}

export function AccountSwitchItems({ closeMenu }: Readonly<{ closeMenu: () => void }>) {
  const viewer = useSocialViewer();
  const privyAvailable = usePrivySessionMounted();
  const wallet = useWalletSession();

  if (!viewer.signedIn || viewer.sessionPending || !wallet.available || !privyAvailable) {
    return null;
  }

  const active = viewerSession(viewer) === "wallet" ? "wallet" : "privy";
  const walletScope = walletIdentityScope({ sessionIdentity: "wallet", callsign: active === "wallet" ? viewer.callsign : null });
  return <AccountChoices active={active} closeMenu={closeMenu} privyAvailable={privyAvailable} walletScope={walletScope} />;
}

export function HomeWalletSwitcher({ activeWallet, desktop = false, closeProfile }: Readonly<{ activeWallet?: HomeWallet; desktop?: boolean; closeProfile?: () => void }>) {
  const viewer = useSocialViewer();
  const wallet = useWalletSession();
  const privy = usePrivySession();
  const privyAvailable = usePrivySessionMounted();
  const phone = usePhoneLayout();
  const identityId = useId();
  const menu = useRef<Menu.Root.Actions>(null);
  const { account, linkedSession } = useSocialAccount();
  const client = useAppQueryClient();
  const active = viewerSession(viewer) === "wallet" ? "wallet" : "privy";
  const walletScope = walletIdentityScope({ sessionIdentity: "wallet", callsign: active === "wallet" ? viewer.callsign : null });
  // The menu mounts its rows on open: the live wallet session's address is read now, so they open settled.
  // Waits for the viewer to settle, so the read runs once under its final key.
  useQuery({ ...walletIdentityQuery(walletScope, walletCookie), enabled: wallet.active && (active === "wallet" || linkedSession === true) && !viewer.sessionPending, refetchOnWindowFocus: false }, client);
  usePreloadWalletSigner(privy.authenticated && hasOutsideWallet(account?.wallets));

  const trigger = walletTriggerText({ active, activeWallet, user: privy.user, phone: !desktop && phone,
    verifiedHandle: account?.verified ? account.x_handle : null });
  if (desktop) {
    return (
      <DesktopAccountMenu wallet={activeWallet ? trigger : undefined}>
        {closeMenu => wallet.available && (
          <AccountChoices active={active} closeMenu={closeMenu} home inline privyAvailable={privyAvailable} walletScope={walletScope} />
        )}
      </DesktopAccountMenu>
    );
  }
  if (!wallet.available) return null;
  if (closeProfile) {
    return <AccountChoices active={active} closeMenu={closeProfile} home inline collapsed privyAvailable={privyAvailable} walletScope={walletScope} />;
  }
  const { name, label, description, ariaLabel, title } = trigger;

  return (
    <BlastMenu actionsRef={menu} anchored={!phone} className={walletStyles.picker}
      label="Wallets" describedBy={account?.callsign ? identityId : undefined} placement={accountMenuPlacement} surface="kit" trigger={
        <BlastMenuTrigger data-header-wallet="" aria-label={ariaLabel}
          aria-description={description} className={walletStyles.trigger} title={title}
          render={<DisclosureButton leadingIcon={<ProviderMark name={name} />} size="chip">
            <span className={walletStyles.label}>{label}</span>
          </DisclosureButton>} />
      }>
      {account && <AccountIdentity id={identityId} viewer={shellViewerOf(account)} />}
      <AccountChoices active={active} closeMenu={() => menu.current?.close()} home privyAvailable={privyAvailable} walletScope={walletScope} />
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

function subscribeWallets(onChange: () => void): () => void {
  const wallets = getWallets();
  const off = [wallets.on("register", onChange), wallets.on("unregister", onChange)];
  return () => { for (const stop of off) stop(); };
}

/** Labels the menu shows when it cannot name a wallet app; never matched to an installed extension. */
const GENERIC_LABELS = new Set(["sui wallet", "email", "wallets"]);

/** The registered icon of the installed wallet app with exactly this (lowercased) name, read after hydration. */
function useInstalledWalletIcon(name: string | null): string | null {
  return useSyncExternalStore(
    subscribeWallets,
    () => {
      if (!name || GENERIC_LABELS.has(name)) return null;
      return getWallets().get().find((candidate) => candidate.name.toLowerCase() === name)?.icon ?? null;
    },
    () => null,
  );
}

export function ProviderMark({ name }: Readonly<{ name: string }>) {
  const key = name.toLowerCase();
  const provider = Object.hasOwn(providerMarks, key) ? key : key.split(" ", 1)[0] ?? "";
  const mark = Object.hasOwn(providerMarks, provider) ? providerMarks[provider] : null;
  // Any other wallet app (Phantom, Suiet, …) shows the icon its own extension registers, when installed here.
  const icon = useInstalledWalletIcon(mark ? null : key);
  return (
    <span aria-hidden="true" className={walletStyles.mark}>
      {/* eslint-disable-next-line @next/next/no-img-element -- the extension's own data-URI icon; next/image adds nothing for it */}
      {mark ?? (icon ? <img alt="" src={icon} /> : <WalletIcon />)}
    </span>
  );
}

function useWalletMenuRows({ active, account, privy, canUsePrivy, walletActive, walletRead }: Readonly<{
  active: AccountSession;
  account: ReturnType<typeof useSocialAccount>["account"];
  privy: ReturnType<typeof usePrivySession>;
  canUsePrivy: boolean;
  walletActive: boolean;
  walletRead: { data?: { address: string | null }; isPending: boolean };
}>) {
  const embedded = account?.wallets.filter(({ kind }) => kind === "embedded");
  const primary = embedded?.length === 1 ? embedded[0]?.address : undefined;
  const privyAddress = primary ? findEmbeddedSuiWallet(privy.user, primary)?.address : undefined;
  const resolveExternal = useExternalWalletApp(canUsePrivy && !!account?.wallets.some(({ kind }) => kind === "external"));
  const rows = walletMenuRows({
    active,
    walletActive,
    readAddress: walletRead.data?.address,
    readPending: walletRead.isPending,
    privySignedIn: canUsePrivy,
    resolveExternal: resolveExternal ?? (() => null),
    wallets: account?.wallets ?? [],
    privyAddress,
  });
  // The account lists its receive address even before the signer is available.
  return { ...rows, privyAddress, receiveAddress: primary };
}

type AccountChoicesProps = Readonly<{
  active: AccountSession;
  closeMenu: () => void;
  /** Home's wallet menu: kit rows, a copy control per row and Home's kit toast. */
  home?: boolean;
  inline?: boolean;
  collapsed?: boolean;
  privyAvailable: boolean;
  walletScope: string;
}>;

function useWalletChoices({ active, closeMenu, home = false, privyAvailable, walletScope }: AccountChoicesProps) {
  const viewer = useSocialViewer();
  const privy = usePrivySession();
  const wallet = useWalletSession();
  const { account, refresh, linkedSession, linkedSessionPending } = useSocialAccount();
  const canUsePrivy = privy.authenticated && (active === "privy" || linkedSession === true);
  const client = useAppQueryClient();
  const run = useShellActions();
  const shellToast = useToast();
  const captureViewer = useCaptureViewerScope();
  // Home uses its kit toast (the shell's after Home has gone); the V1 account submenu keeps the shell's toasts.
  function notifyError(message: string): void {
    // A persistent error at the bottom would cover the phone's wallet rows on retry.
    if (home) kitToast({ tone: "err", text: message }, {
      id: switchNotice.id,
      position: window.matchMedia(MENU_PHONE_QUERY).matches ? "top-center" : undefined,
    });
    else shellToast(message, switchNotice);
  }
  const [pendingValue, setPendingValue] = useState<RowValue | null>(null);
  const pending = useAccountSwitchPending();

  const walletQuery = walletIdentityQuery(walletScope, walletCookie);
  const walletActive = wallet.active && (active === "wallet" || linkedSession === true);
  const walletRead = useQuery({ ...walletQuery, enabled: walletActive, refetchOnWindowFocus: false }, client);
  const rows = useWalletMenuRows({
    active, account, privy, canUsePrivy, walletActive, walletRead,
  });
  const { privyAddress, liveValue, activeValue, outside, disconnectSlot } = rows;
  // Disconnect hides while Privy loads: until then a wallet-only sign-out and a switch to X look alike.
  const privyLoading = privyAvailable && !privy.ready;
  // Ending an inactive row's session switches nothing, so it holds the rows without the header's "Switching wallets".
  const ending = useSyncExternalStore(subscribeAccountSwitch, walletEndPending, notEnding);
  usePreloadWalletSigner(outside.length > 0);

  const warmup = useMemo(() => createWalletWarmup(client), [client]);
  const user = privy.user?.id;
  useEffect(() => warmup.clear, [warmup, user, wallet.active, viewer.sessionIdentity, account?.account_id, ending]);
  function warm(value: RowValue, address: string) {
    if (pending || ending || activeValue === value || !wallet.activateVerified) return;
    // A summary GET can provision a first-time member. Only warm sessions
    // resolved by the cookie identity read or a recent verified visit.
    if (value === liveValue && wallet.active && walletRead.isSuccess && walletRead.data.signer === "wallet"
      && walletRead.data.address === address) warmup.schedule(address, "wallet", walletCookie);
    if (value === "privy" && user && privy.authenticated && previewWallet(client, user, user, address).snapshot) {
      warmup.schedule(address, user, () => requirePrivyAccessToken(privy.getAccessToken));
    }
  }

  function reportWithdrawalBlock(): boolean {
    const block = withdrawalSwitchBlock();
    if (!block) {
      return false;
    }
    notifyError(WITHDRAWAL_SWITCH_MESSAGE[block]);
    return true;
  }

  function reportSwitchFailure() {
    notifyError(SWITCH_FAILED);
  }

  function settle() {
    setPendingValue(null);
    setAccountSwitchVerifying(false);
  }

  function switchTo(session: AccountSession, activate?: (session: AccountSession) => void): boolean {
    if (switchAccountSession(session, activate)) return true;
    settle();
    if (!reportWithdrawalBlock()) {
      reportSwitchFailure();
    }
    return false;
  }

  function linkWallet() {
    if (!account || accountSwitchPending() || reportWithdrawalBlock()) return;
    closeMenu();
    run("openWalletLink");
  }

  function choose(value: RowValue, address: string | undefined) {
    if (value === activeValue || accountSwitchPending() || walletEndPending() || reportWithdrawalBlock()) {
      return;
    }
    if (value === "privy" || value === liveValue) {
      if (!linkedSession || !account) return reportSwitchFailure();
      if (value === "privy" && !address) return void resumeLinkedPrivy(account.account_id);
      if (!address || !listsWallet(account.wallets, address)) return reportSwitchFailure();
      verifyAndSwitch(value, value === "privy" ? "privy" : "wallet", address, account.account_id);
    } else if (address && canUsePrivy) {
      void openLinked(value, address);
    }
  }

  // The account can predate its embedded wallet. Recheck the X owner and
  // reload without a balance preview when there's no verified address yet.
  async function resumeLinkedPrivy(owner: string) {
    const sameViewer = captureViewer();
    setPendingValue("privy");
    setAccountSwitchVerifying(true);
    try {
      await verifyAccountSwitch(async signal => {
        const target = await readSocialAccount({ getAccessToken: () => requirePrivyAccessToken(privy.getAccessToken), signal });
        if (target.account?.account_id !== owner) throw new SwitchWalletChanged();
      });
      if (sameViewer()) switchTo("privy");
      else settle();
    } catch {
      settle();
      if (sameViewer()) reportSwitchFailure();
    }
  }

  /** A session this browser already holds: verify it before replacing the account scope. */
  function verifyAndSwitch(value: RowValue, session: AccountSession, expected: string, accountId: string) {
    setPendingValue(value);
    const getAccessToken = session === "wallet" ? walletCookie : switchTokenSource(() => requirePrivyAccessToken(privy.getAccessToken));
    const sameViewer = captureViewer();
    const activate = wallet.activateVerified;
    const sessionIdentity = session === "wallet" ? "wallet" : privy.user?.id;
    if (!sessionIdentity || !activate) {
      settle();
      return reportSwitchFailure();
    }
    const candidate = { address: expected, sessionIdentity, client: warmup.take(expected, sessionIdentity) };
    const outgoing = active === "wallet" ? walletRead.data?.address : privyAddress;
    if (outgoing && user && viewer.sessionIdentity && account?.wallets.some(row => row.address === outgoing)) {
      rememberWallet(client, candidate.client, user, viewer.sessionIdentity, outgoing);
    }
    setAccountSwitchVerifying(true, viewer.sessionIdentity && account ? {
      ...previewWallet(client, user, candidate.sessionIdentity, candidate.address),
      source: client, sourceSession: viewer.sessionIdentity, sourceAccount: account.account_id,
      target: candidate.client, user,
    } : undefined);
    async function verifyIdentity(signal: AbortSignal) {
      const identity = unwrapApiResult(await fetchWalletIdentity({ getAccessToken, signal }));
      if (identity.signer !== session || (expected && identity.address !== expected)) throw new SwitchWalletChanged();
      return { wallet: identity, verifiedAt: Date.now() };
    }
    const verified = verifyAccountSwitch((signal) => {
      const identity = verifyIdentity(signal);
      return stageWalletReads(client, candidate, getAccessToken, signal, identity, accountId);
    });
    void verified.then(() => {
      if (!sameViewer()) {
        candidate.client.clear();
        return settle();
      }
      if (!switchTo(session, (selection) => activate(selection, candidate))) candidate.client.clear();
    }).catch((cause: unknown) => {
      candidate.client.clear();
      settle();
      if (!sameViewer()) return;
      if (user) client.removeQueries({ queryKey: queryKeys.me.walletPreview(user, candidate.sessionIdentity, candidate.address) });
      // Another tab may have replaced the wallet cookie before either GET.
      if (session === "wallet" && cause instanceof SwitchWalletChanged) void walletRead.refetch();
      if (session === "wallet" && cause instanceof PublicError && cause.httpStatus === 401) {
        wallet.refresh();
        reportSwitchFailure();
        return;
      }
      reportSwitchFailure();
    });
  }

  /**
   * A wallet linked to this account: connect it (silently, or one connect popup; never a
   * signed message), open its wallet session from the Privy session, then reload into it.
   */
  async function openLinked(value: RowValue, address: string) {
    setPendingValue(value);
    setAccountSwitchVerifying(true);
    const sameViewer = captureViewer();
    const connected = await connectLinkedWallet(address, outside.find((row) => row.address === address)?.kind ?? null);
    // A withdrawal may have started during the connect popup: check again before the server replaces the cookie.
    if (connected !== "ok" || !sameViewer() || reportWithdrawalBlock()) {
      settle();
      if (!sameViewer()) return;
      if (connected === "unavailable") {
        closeMenu();
        showUnavailableWallet(shellToast, address, sameViewer, run);
      } else if (connected === "failed") reportSwitchFailure();
      return;
    }
    const opened = await openLinkedSession(() => requirePrivyAccessToken(privy.getAccessToken), address);
    if (opened.ok && switchTo("wallet")) return;
    // The cookie may already be the new wallet's (a refused reload, or a timeout after the server set it):
    // re-read the hint and the identity, so the menu shows the session this browser now holds.
    wallet.refresh();
    if (hasWalletSessionHint(document.cookie)) void walletRead.refetch();
    if (opened.ok) return;
    settle();
    if (opened.refusal === "wallet_unlink_changed") refresh();
    notifyError(OPEN_REFUSAL_NOTICE.get(opened.refusal ?? "") ?? SWITCH_FAILED);
  }

  /** Ends this browser's wallet session; a link on the account stays, so a linked row stays too. */
  async function disconnect() {
    if (privyLoading || walletEndPending() || accountSwitchPending() || reportWithdrawalBlock()) {
      return;
    }
    if (active === "wallet" && !canUsePrivy) {
      closeMenu();
      void viewer.signOut?.().catch(() => notifyError(DISCONNECT_FAILED));
      return;
    }
    if (active !== "wallet") {
      setWalletEnding(true);
      const ended = await endSession(wallet.end);
      setWalletEnding(false);
      if (ended) rotateSession();
      if (!ended) notifyError(DISCONNECT_FAILED);
      else if (user && walletRead.data?.address) {
        client.removeQueries({ queryKey: queryKeys.me.walletPreview(user, "wallet", walletRead.data.address) });
      }
      return;
    }
    setPendingValue("privy");
    setAccountSwitchVerifying(true);
    if (await endSession(wallet.end)) {
      switchTo("privy");
      return;
    }
    settle();
    notifyError(DISCONNECT_FAILED);
  }

  const rowProps = { home, onIntent: warm, cancelIntent: warmup.cancelIntent, pending: pending || ending, pendingValue, onChoose: choose, disconnectSlot, disconnectHidden: privyLoading } as const;
  const provider = signInMethodName(privy.user);
  const showPrivy = active === "privy" || canUsePrivy;
  const xHandle = walletXHandle(provider, account?.verified ? account.x_handle : null, canUsePrivy ? privy.user : null);
  const pendingLink = privyLoading || linkedSessionPending || rows.sessionLoading;
  return { rows, rowProps, provider, showPrivy, xHandle, linkWallet, disconnect, hasAccount: !!account, pendingLink };
}

function WalletRows({ choices, home, inline, active }: Pick<AccountChoicesProps, "home" | "inline" | "active"> & Readonly<{
  choices: ReturnType<typeof useWalletChoices>;
}>) {
  const { rows, rowProps, provider, showPrivy, xHandle, linkWallet, disconnect, hasAccount, pendingLink } = choices;
  const { privyAddress, receiveAddress, liveValue, activeValue, outside, sessionLoading, placeholderRow } = rows;
  const reserveLink = inline && pendingLink && (active === "wallet" ? !showPrivy : outside.length === 0);
  return (
    <>
      {reserveLink && active === "wallet" && <PendingWalletRow />}
      <BlastMenuRadioGroup value={activeValue}>
        {showPrivy && (
          <AccountRow value="privy" name={provider} address={privyAddress} receiveAddress={receiveAddress}
            xHandle={xHandle} {...rowProps} />
        )}
        {outside.map(({ address, kind, app }) => {
          const value = walletValue(address);
          return (
            <AccountRow key={address} value={value} name={walletSessionName(address, kind, app)} address={address}
              onDisconnect={value === liveValue ? disconnect : undefined} {...rowProps} pending={rowProps.pending || sessionLoading} />
          );
        })}
        {placeholderRow && (
          <AccountRow value={LIVE_WALLET} name={walletSessionName(null)} onDisconnect={disconnect} {...rowProps} />
        )}
      </BlastMenuRadioGroup>
      {reserveLink && active === "privy" && <PendingWalletRow />}
      <LinkWalletMenuItem home={home ? walletStyles : undefined} inline={inline} pending={rowProps.pending || !hasAccount} onLink={linkWallet} />
    </>
  );
}

function AccountChoices(props: AccountChoicesProps) {
  const { home, inline, active } = props;
  const wallet = useWalletChoices(props);
  const choices = <WalletRows choices={wallet} home={home} inline={inline} active={active} />;
  if (inline) {
    const { rows: { activeValue, outside, placeholderRow }, provider, showPrivy, xHandle } = wallet;
    const count = outside.length + Number(showPrivy) + Number(placeholderRow);
    const current = outside.find(row => walletValue(row.address) === activeValue);
    const name = active === "privy" ? provider : walletSessionName(current?.address, current?.kind, current?.app);
    const label = walletHandle(active === "privy" ? xHandle : null) ?? name;
    return (
      <WalletDisclosure collapsed={props.collapsed} count={count} label={label} mark={<ProviderMark name={name} />}>
        <div className={clsx(walletStyles.picker, walletStyles.inline)}>{choices}</div>
      </WalletDisclosure>
    );
  }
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
    controller.abort();
  }
}

export function AccountRow({ value, name, address, receiveAddress = address, xHandle, home, pending, pendingValue, onChoose, onIntent, cancelIntent, onDisconnect, disconnectHidden = false, disconnectSlot = false, knownSuiName }: Readonly<{
  value: RowValue;
  name: string;
  address?: string | null;
  /** Display and copy only. Never used to open, warm or sign for a wallet. */
  receiveAddress?: string | null;
  xHandle?: string | null;
  /** Home's wallet menu: kit rows with the provider's mark, a copy control, and Disconnect on the live wallet session. */
  home: boolean;
  pending: boolean;
  pendingValue: RowValue | null;
  onChoose: (value: RowValue, address: string | undefined) => void;
  /** Ends this browser's wallet session (the live wallet session's row only). */
  onIntent?: (value: RowValue, address: string) => void;
  cancelIntent?: () => void;
  onDisconnect?: () => void;
  /** Disconnect hides (its column stays) while it cannot work yet. */
  disconnectHidden?: boolean;
  /** Some row in this menu has Disconnect: keep its column on every row. */
  disconnectSlot?: boolean;
  /** Catalog only: the row's SuiNS name, or null for none, in place of the live lookup (which then makes no request). */
  knownSuiName?: string | null;
}>) {
  const handle = home ? walletHandle(xHandle) : null;
  const suiName = useRowSuiName(address, handle ? null : knownSuiName);
  const label = handle ?? suiName ?? name;

  function intent() {
    if (!pending && address) onIntent?.(value, address);
  }
  const pick: PickProps = {
    value, name, address, receiveAddress, label, pending, switching: pendingValue === value, onChoose,
    intent: { onFocus: intent, onBlur: cancelIntent, onPointerEnter: e => { if (e.pointerType !== "touch") intent(); }, onPointerLeave: cancelIntent },
  };
  if (!home) return <ShellAccountPick {...pick} />;
  return (
    <div className={clsx(walletStyles.row, disconnectSlot && walletStyles.slotted)}>
      <HomeWalletPick {...pick} />
      {receiveAddress ? <CopyWalletAddress address={receiveAddress} name={label} /> : null}
      {onDisconnect && !disconnectHidden ? (
        <BlastMenuItem aria-label={`Disconnect ${label}`} className={clsx(kitSlots.menuItem, walletStyles.tool, walletStyles.disconnect)} closeOnClick={false}
          disabled={pending} onClick={onDisconnect} title={`Disconnect ${label}`}>
          <DisconnectIcon />
        </BlastMenuItem>
      ) : null}
    </div>
  );
}

type PickProps = Readonly<{
  intent: Pick<React.HTMLAttributes<HTMLElement>, "onFocus" | "onBlur" | "onPointerEnter" | "onPointerLeave">;
  value: RowValue;
  name: string;
  address?: string | null;
  receiveAddress?: string | null;
  label: string;
  pending: boolean;
  switching: boolean;
  onChoose: (value: RowValue, address: string | undefined) => void;
}>;

function WalletChoice({ name, label, receiveAddress, switching }: Pick<PickProps, "name" | "label" | "receiveAddress" | "switching">) {
  return (
    <>
      <span className={walletStyles.circle} aria-hidden="true"><CheckIcon /></span>
      {switching ? <span className={walletStyles.mark}><LoadingIndicator label={`Switching to ${label}`} /></span> : <ProviderMark name={name} />}
      <span className={walletStyles.details}>
        {name !== label && <span className="sr-only">{name}, </span>}
        <span className={walletStyles.name}>{label}</span>
        {receiveAddress && <span className={walletStyles.address}>{shortAddress(receiveAddress)}</span>}
      </span>
    </>
  );
}

function HomeWalletPick(props: PickProps) {
  const { value, address, receiveAddress, pending, onChoose, intent } = props;
  return (
    <BlastMenuRadioItem {...intent} className={clsx(kitSlots.menuItem, walletStyles.choice)} closeOnClick={false} disabled={pending}
      onClick={() => onChoose(value, address ?? undefined)} title={receiveAddress ?? undefined} value={value}>
      <WalletChoice {...props} />
    </BlastMenuRadioItem>
  );
}

/** The V1 account submenu's pick: name over address, with a check on the account you are on. */
function ShellAccountPick({ value, name, address, label, pending, switching, onChoose, intent }: PickProps) {
  return (
    <BlastMenuRadioItem {...intent} className={clsx(styles.mitem, styles.accountChoice)} closeOnClick={false} disabled={pending}
      onClick={() => onChoose(value, address ?? undefined)} title={address ?? undefined} value={value}>
      <span className={styles.mtext}>
        <b><span className="nm">{label}</span></b>
        {address && (
          <span className={styles.accountMenuDetails}>
            {name !== label && <span className="nm">{name} ·</span>}
            <span>{shortAddress(address)}</span>
          </span>
        )}
      </span>
      <span className={styles.accountChoiceStatus}>
        {switching ? (
          <LoadingIndicator label={`Switching to ${label}`} />
        ) : (
          <BlastMenuRadioItemIndicator aria-hidden="true"><CheckIcon /></BlastMenuRadioItemIndicator>
        )}
      </span>
    </BlastMenuRadioItem>
  );
}

/** A row's copy control: its own menu item, so copying never picks the row and the menu stays open. */
function CopyWalletAddress({ address, name }: Readonly<{ address: string; name: string }>) {
  const { copied, copy } = useCopy(async () => {
    await navigator.clipboard.writeText(address);
    return true;
  }, COPY_FAILED, (text) => kitToast({ tone: "err", text }), COPIED_HOLD_MS);
  return (
    <>
      <BlastMenuItem aria-label={copied ? "Copied" : `Copy ${name} address`} className={clsx(kitSlots.menuItem, walletStyles.tool, walletStyles.copy)}
        closeOnClick={false} data-copied={copied || undefined} onClick={() => { void copy(); }} title={copied ? "Copied" : "Copy address"}>
        <CopyGlyph copied={copied} />
      </BlastMenuItem>
      <CopyStatus copied={copied} />
    </>
  );
}
