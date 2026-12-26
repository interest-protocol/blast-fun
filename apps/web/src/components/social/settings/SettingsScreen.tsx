"use client";

import { publicErrorMessage } from "#web/lib/errors.ts";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { setDevicePref, useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { SocialExplorer, SocialSettingsResponse } from "@blast/core/web/contracts/settings.ts";

import { signInHref } from "../sign-in-gate";
import { useSocialViewer } from "../SignInGate";
import { useSocialAccount } from "../use-social-account";
import { TOASTS } from "./settings-model";
import { SettingsView, type SettingsMode } from "./SettingsView";
import { useSettingsRecord, type SettingsRecord } from "./use-settings-record.ts";
import { useSettingsSaver } from "./use-settings-saver";

/**
 * The settings page (FEATURE-MAP §7) with its data: the signed-in account
 * (`me`, shared by the session), its settings (`GET /api/social/me/settings`,
 * once per account), saves through `useSettingsSaver`, the device's theme,
 * celebrations and (for visitors) explorer, the wallet list with copy and
 * "Link a Sui wallet" (T-017), the welcome tour and log out.
 */
function settingsMode(signedIn: boolean, status: ReturnType<typeof useSocialAccount>["status"], account: boolean, current: SettingsRecord | null, settings: SocialSettingsResponse | null): SettingsMode {
  if (status === "loading") return "loading";
  if (!signedIn || status === "signed_out") return "visitor";
  if (status === "error" && !account) return "error";
  if (!account) return status === "ready" ? "no-account" : "loading";
  if (current?.status === "error") return "error";
  return settings ? "account" : "loading";
}

export function SettingsScreen() {
  const viewer = useSocialViewer();
  const { status, account: liveAccount, walletCount, refresh } = useSocialAccount();
  const device = useDevicePrefs();
  const toast = useToast();
  const run = useShellActions();
  const router = useRouter();
  const client = useAppQueryClient();
  const [loggingOut, setLoggingOut] = useState(false);
  const account = viewer.signedIn ? liveAccount : null;
  const accountId = account?.account_id ?? null;
  const { current, setStored, retry } = useSettingsRecord(client, accountId, viewer.getAccessToken);
  const stored = current?.status === "ready" ? current.settings : null;
  const saver = useSettingsSaver({
    accountId,
    stored,
    getAccessToken: viewer.getAccessToken,
    onStored: setStored,
    onFailed: (message) => toast(message, { id: "settings-save", tone: "error", life: 7000 }),
  });
  const settings = saver.shown;

  const mode = settingsMode(viewer.signedIn, status, account !== null, current, settings);

  const logOut = () => {
    if (!viewer.signOut || loggingOut) return;
    setLoggingOut(true);
    void viewer.signOut().then(
      () => {
        setLoggingOut(false);
      },
      (error) => {
        setLoggingOut(false);
        toast(publicErrorMessage(error, TOASTS.logOutFailed), { id: "sign-out", tone: "error", life: 7000 });
      },
    );
  };

  const explorer: SocialExplorer = mode === "account" && settings ? settings.explorer : device.explorer;

  return (
    <SettingsView
      accountReady={account !== null}
      errorMessage={current?.status === "error" ? current.message : undefined}
      callsign={account?.callsign ?? null}
      celebrate={device.celebrate}
      buyAlerts={device.buyAlerts}
      cursorGlow={device.cursorGlow}
      oneBuy={device.oneBuy}
      explorer={explorer}
      loggingOut={loggingOut}
      mode={mode}
      onCelebrate={(on) => {
        setDevicePref("celebrate", on);
      }}
      onBuyAlerts={(on) => {
        setDevicePref("buyAlerts", on);
      }}
      onCursorGlow={(on) => {
        setDevicePref("cursorGlow", on);
      }}
      onOneBuy={(on) => {
        setDevicePref("oneBuy", on);
      }}
      onTransactionDelay={(on) => saver.change({ patch: { withdrawal_undo: on } })}
      onExplorer={(next) => {
        if (mode === "account") saver.change({ patch: { explorer: next } });
        else setDevicePref("explorer", next);
      }}
      onLinkWallet={() => run("openWalletLink")}
      onUnlinkWallet={(wallet) => run("openWalletUnlink", wallet.address)}
      onLogOut={logOut}
      onNotification={(key, on) => saver.change({ patch: { notifications: { [key]: on } } })}
      onRetry={() => {
        if (!account) refresh();
        else retry();
      }}
      onSignIn={() => {
        if (!run("openSignIn")) router.push(signInHref(window.location.pathname));
      }}
      settings={settings}
      walletCount={walletCount}
      wallets={account?.wallets ?? []}
    />
  );
}
