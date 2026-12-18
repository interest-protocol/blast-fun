import type { KitExample } from "./kit/catalog/example.ts";
import { TelegramPanel } from "./TelegramPanel.tsx";
import { TelegramRecoveryExample } from "./TelegramPanel.example.client.tsx";

const wallet = { address: "0x" + "9bcd".repeat(16), botUsername: "BlastSampleBot" };
const account = {
  telegramId: "123456789",
  wallet: { address: "0x" + "eaf7".repeat(16), balanceMist: "2075000001", depositEnabled: true },
};
const connected = { ...wallet, telegramId: account.telegramId, step: "linked" as const, chatHref: "#private-chat", account };
const recovering = { ...connected, account: { ...account, wallet: { ...account.wallet, depositEnabled: false } } };
// Presentation only. No Privy provider or session; the recovery handler lives in the client file.
const swap = { coinType: "Example token", address: account.wallet.address, enabled: false, expiresAtMs: Date.UTC(2030, 0, 1, 12) };
const blasty = {
  ...swap, terms: { maxAmount: "1", maxFeeBps: 150, slippageBps: 50, gasBudgetMist: "50000000" },
  coinType: "0xe7a1a9ee8778d93fbbb968fa0cd82e4925c12dc972b631cc7dff82e1e103b235::blasty::BLASTY",
};
const recurring = { ...blasty, terms: { ...blasty.terms, repeat: true as const } };
const attached = { ...swap, enabled: true };
const swapPanel = { ...connected, account: recovering.account };
const examples: KitExample[] = [
  { id: "telegram-start", title: "Existing account", frame: "both", height: 480, render: () => <TelegramPanel step="signin" /> },
  { id: "telegram-busy", title: "Signing in", frame: "both", height: 480, render: () => <TelegramPanel step="signin" busy /> },
  { id: "telegram-loading", title: "Loading", frame: "both", height: 480, render: () => <TelegramPanel step="loading" /> },
  { id: "telegram-consent", title: "Alerts, credit usage and read-only access", frame: "both", height: 600, render: () => <TelegramPanel step="consent" {...wallet} /> },
  { id: "telegram-pending", title: "Enter bot code", frame: "both", height: 810, render: () => <TelegramPanel step="pending" {...wallet} chatHref="#private-chat" /> },
  { id: "telegram-verifying", title: "Connecting", frame: "both", height: 810, render: () => <TelegramPanel step="pending" {...wallet} chatHref="#private-chat" busy /> },
  { id: "telegram-invalid", title: "Code refused", frame: "both", height: 810, render: () => <TelegramPanel step="pending" {...wallet} chatHref="#private-chat" error="Check the code or cancel this link and start again." /> },
  { id: "telegram-unconfirmed", title: "Unknown outcome", frame: "both", height: 560, render: () => <TelegramPanel step="unconfirmed" {...wallet} error="Status unavailable. Try again." /> },
  { id: "telegram-cancelling", title: "Cancelling", frame: "both", height: 480, render: () => <TelegramPanel step="cancel" {...wallet} busy /> },
  { id: "telegram-cancel-retry", title: "Retry cancellation", frame: "both", height: 480, render: () => <TelegramPanel step="cancel" {...wallet} error="Cancellation unconfirmed. Try again." /> },
  { id: "telegram-linked", title: "Connected", frame: "both", height: 480, render: () => <TelegramPanel step="linked" {...wallet} chatHref="#private-chat" /> },
  { id: "telegram-ai-eligible", title: "AI wallet setup", frame: "both", height: 740, render: () => <TelegramPanel {...connected} account={{ ...account, wallet: null }} /> },
  { id: "telegram-ai-active", title: "AI wallet balance", frame: "both", height: 760, render: () => <TelegramPanel {...connected} /> },
  { id: "telegram-ai-deposit", title: "Verified deposit address", frame: "both", height: 960, render: () => <TelegramPanel {...connected} showDeposit /> },
  { id: "telegram-ai-disabled", title: "Deposits off", frame: "both", height: 810, render: () => <TelegramPanel {...connected} account={{ ...account, wallet: { ...account.wallet, depositEnabled: false, balanceMist: null } }} /> },
  { id: "telegram-ai-creating", title: "Creating the separate AI wallet", frame: "both", height: 810, render: () => <TelegramPanel {...connected} account={{ ...account, wallet: null }} busy walletAction="create" /> },
  { id: "telegram-ai-refresh", title: "Refreshing balance", frame: "both", height: 860, render: () => <TelegramRecoveryExample {...recovering} busy walletAction="refresh" /> },
  { id: "telegram-ai-recovery", title: "Review owner recovery", frame: "both", height: 1040, render: () => <TelegramRecoveryExample {...recovering} /> },
  { id: "telegram-ai-opening", title: "Verifying owner", frame: "both", height: 860, render: () => <TelegramRecoveryExample {...recovering} recovery="opening" busy /> },
  { id: "telegram-ai-closed", title: "Privy closed", frame: "both", height: 960, render: () => <TelegramRecoveryExample {...recovering} recovery="closed" /> },
  { id: "telegram-ai-recovery-failed", title: "Recovery unavailable", frame: "both", height: 960, render: () => <TelegramRecoveryExample {...recovering} recovery="failed" /> },
  { id: "telegram-swap-setup", title: "One Telegram swap · consent", frame: "both", height: 1310, render: () => <TelegramPanel {...swapPanel} offlineAuto={swap} /> },
  { id: "telegram-swap-blasty", title: "BLASTY Auto · one order up to 1 SUI", frame: "both", height: 1640, render: () => <TelegramPanel {...swapPanel} offlineAuto={blasty} /> },
  { id: "telegram-swap-recurring", title: "Repeat swaps · per-order consent until expiry", frame: "both", height: 1740, render: () => <TelegramPanel {...swapPanel} offlineAuto={recurring} /> },
  { id: "telegram-swap-recurring-active", title: "Repeat swaps · remove signer", frame: "both", height: 1740, render: () => <TelegramPanel {...swapPanel} offlineAuto={{ ...recurring, enabled: true }} /> },
  { id: "telegram-full-access", title: "Supervised Auto · full AI wallet access", frame: "both", height: 1740, render: () => <TelegramPanel {...swapPanel} offlineAuto={{ ...recurring, expiresAtMs: null }} /> },
  { id: "telegram-full-active", title: "Supervised Auto · remove signer", frame: "both", height: 1740, render: () => <TelegramPanel {...swapPanel} offlineAuto={{ ...recurring, expiresAtMs: null, enabled: true }} /> },
  { id: "telegram-swap-pending", title: "Verifying signer · disconnect available", frame: "both", height: 1380, render: () => <TelegramPanel {...swapPanel} offlineAuto={swap} busy signer="pending" /> },
  { id: "telegram-swap-active", title: "AI wallet signer attached", frame: "both", height: 1380, render: () => <TelegramPanel {...swapPanel} offlineAuto={attached} /> },
  { id: "telegram-swap-uncertain", title: "Unconfirmed signer · check status", frame: "both", height: 1450, render: () => <TelegramPanel {...swapPanel} offlineAuto={swap} signer="uncertain" error="Wallet access unconfirmed. Check status before trading." /> },
  { id: "telegram-swap-expired", title: "Expired signer · removal available", frame: "both", height: 1310, render: () => <TelegramPanel {...swapPanel} offlineAuto={{ ...attached, revokeOnly: true, expiresAtMs: Date.UTC(2025, 0, 1) }} /> },
  { id: "telegram-swap-unlinked", title: "Disconnect · remove signer separately", frame: "both", height: 1050, render: () => <TelegramPanel step="consent" {...wallet} disconnected offlineAuto={{ ...attached, revokeOnly: true }} /> },
  { id: "telegram-swap-removed", title: "Signer removed", frame: "both", height: 920, render: () => <TelegramPanel step="consent" {...wallet} disconnected signer="removed" /> },
  { id: "telegram-disconnected", title: "Disconnected, recovery available", frame: "both", height: 840, render: () => <TelegramRecoveryExample step="consent" {...wallet} disconnected /> },
  { id: "telegram-disconnect-retry", title: "Still connected", frame: "both", height: 940, render: () => <TelegramRecoveryExample {...recovering} error="Telegram is still connected. Try disconnecting again." /> },
  { id: "telegram-retry", title: "Unavailable", frame: "both", height: 480, render: () => <TelegramPanel step="retry" error="Check the connection before trying again. Code: telegram_link_failed." /> },
  { id: "telegram-missing", title: "Wallet missing", frame: "both", height: 480, render: () => <TelegramPanel step="missing" /> },
];

export default examples;
