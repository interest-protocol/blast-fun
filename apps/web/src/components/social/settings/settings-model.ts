import type { SocialAccountWallet, SocialWalletKind } from "@blast/core/web/contracts/me.ts";
import {
  NOTIFICATION_PREFERENCE_KEYS,
  type NotificationPreferenceKey,
  type SocialSettingsResponse,
} from "@blast/core/web/contracts/settings.ts";


/**
 * The settings page's copy and formats (FEATURE-MAP §7, verbatim from the
 * canonical UI) and the pure rules behind its controls.
 */

// Keep the stored keys so existing notification preferences carry over. A switch the servers obey always has a row: without
// one, whoever turned it off could never turn it on again.
export const NOTIFICATION_ROWS: readonly Readonly<{ key: NotificationPreferenceKey; title: string }>[] = [
  // `FEATURE-MAP-R3.md` §7 (R3-05): "When someone you follow commits" became this.
  // Coins you follow (their watchlist stars) answer to the same switch (2026-12-18).
  { key: "people_you_follow", title: "People and coins you follow" },
  { key: "almost_full", title: "Near bonding (90%)" },
  // Stored as `funded`: the curve filling is what finishes a launch now.
  { key: "funded", title: "Coin bonded" },
  // A coin you called rose past +50%, +100%, +200%, +500% or +1,000%.
  { key: "call_moves", title: "Up since your call" },
  { key: "claims_open", title: "Ready to claim" },
  { key: "last_hour", title: "Last hour of a presale" },
  { key: "unlocks", title: "Token unlocks" },
];
// Every shown switch is a stored one; the stored set may be larger.
for (const row of NOTIFICATION_ROWS) {
  if (!NOTIFICATION_PREFERENCE_KEYS.includes(row.key)) {
    throw new Error(`NOTIFICATION_ROWS names ${row.key}, which is not a stored notification preference.`);
  }
}

export const COPY = {
  celebrations: { title: "Celebrations" },
  buyAlerts: { title: "Show trader names" },
  cursorGlow: { title: "Mouse glow" },
  // The Settings board's lines: sentence fragments, no closing period.
  explorer: { title: "Explorer", sub: "For transactions and wallets" },
  transactionDelay: { title: "Transaction delay", sub: "3 seconds to cancel any transaction" },
  oneBuy: { title: "Prevent double buys", sub: "In Blast mode, one buy of a coin at a time" },
  theme: { title: "Theme" },
  link: { title: "Link a Sui wallet" },
  signIn: { title: "Sign in" },
  logOut: { title: "Log out" },
} as const;

export const TOASTS = {
  copied: "Address copied",
  linked: (wallet: string) => `${walletNoun(wallet)} linked`,
  logOutFailed: "Sign-out did not finish. You are still signed in. Try again.",
} as const;

export const LINK_WALLET_BUTTON_ID = "settings-link-wallet";
export const UNLINK_FAILED = "Couldn’t finish unlinking that wallet. Check your wallets and try again.";

/**
 * A wallet's display name: a linked wallet is named by the app it was linked with. Before that was recorded, a Slush
 * wallet is "Slush" and any other is "External wallet".
 */
export function walletName(wallet: Readonly<{ kind: SocialWalletKind; app?: string }>): string {
  if (wallet.kind === "embedded") return "Blast wallet";
  if (wallet.app) return wallet.app;
  if (wallet.kind === "slush") return "Slush";
  return "External wallet";
}

/** "Slush wallet", but "External wallet" and "OKX Wallet" stay as they are, so copy never says "wallet wallet". */
export function walletNoun(name: string): string {
  return /\bwallet$/i.test(name) ? name : `${name} wallet`;
}

/**
 * `0x3f9a8c21…e7b1c21d`: the reference's `addrShort`, now the one rule for a
 * wallet address of your own wherever it is shown — the settings rows, the
 * wallet card, the deposit screen (`FEATURE-MAP-R3.md` §1, §7). The old build
 * hard-coded truncated literals and so showed the settings rows one digit
 * shorter than the card; both now read the same real address.
 */
export function shortWallet(address: string): string {
  if (address.length <= 19) return address;
  return `${address.slice(0, 10)}…${address.slice(-8)}`;
}

/** "Created Oct 1" for the Blast wallet, "Linked Oct 2" for any other, in the viewer's time zone. */
export function walletSince(wallet: Pick<SocialAccountWallet, "kind" | "linked_at_ms">, timeZone?: string): string {
  const day = new Date(wallet.linked_at_ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone });
  return `${wallet.kind === "embedded" ? "Created" : "Linked"} ${day}`;
}

/** The wallets in the list's order: the Blast wallet first, then the others as they were linked. */
export function walletRows(wallets: readonly SocialAccountWallet[]): SocialAccountWallet[] {
  return [...wallets].sort((a, b) => {
    const embedded = Number(b.kind === "embedded") - Number(a.kind === "embedded");
    return embedded || a.linked_at_ms - b.linked_at_ms || a.address.localeCompare(b.address);
  });
}

/** A change the page sends: any subset of the settings `PUT` accepts. */
export type SettingsPatch = Readonly<{
  explorer?: SocialSettingsResponse["explorer"];
  sound?: boolean;
  withdrawal_undo?: boolean;
  notifications?: Partial<Record<NotificationPreferenceKey, boolean>>;
}>;

/** Two patches as one: later values win, notification switches merge. */
export function mergePatches(first: SettingsPatch, second: SettingsPatch): SettingsPatch {
  const notifications = first.notifications || second.notifications ? { ...first.notifications, ...second.notifications } : undefined;
  return { ...first, ...second, ...(notifications ? { notifications } : {}) };
}

/** `settings` with `patch` applied, as the page shows it before the server answers. */
export function applyPatch(settings: SocialSettingsResponse, patch: SettingsPatch): SocialSettingsResponse {
  return {
    ...settings,
    ...(patch.explorer === undefined ? {} : { explorer: patch.explorer }),
    ...(patch.sound === undefined ? {} : { sound: patch.sound }),
    ...(patch.withdrawal_undo === undefined ? {} : { withdrawal_undo: patch.withdrawal_undo }),
    notifications: { ...settings.notifications, ...patch.notifications },
  };
}

/** Whether a patch changes nothing. */
export function isEmptyPatch(patch: SettingsPatch): boolean {
  return Object.entries(patch).every(([key, value]) =>
    value === undefined || (key === "notifications" && Object.keys(value as object).length === 0));
}
