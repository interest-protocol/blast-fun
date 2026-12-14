import type { KitExample } from "./kit/catalog/example.ts";
import { TelegramPanel } from "./TelegramPanel.tsx";

const wallet = { address: "0x" + "9bcd".repeat(16), botUsername: "BlastSampleBot" };
const examples: KitExample[] = [
  { id: "telegram-start", title: "Existing account", frame: "both", height: 480, render: () => <TelegramPanel step="signin" /> },
  { id: "telegram-busy", title: "Signing in", frame: "both", height: 480, render: () => <TelegramPanel step="signin" busy /> },
  { id: "telegram-loading", title: "Loading", frame: "both", height: 480, render: () => <TelegramPanel step="loading" /> },
  { id: "telegram-consent", title: "Read-only access", frame: "both", height: 480, render: () => <TelegramPanel step="consent" {...wallet} /> },
  { id: "telegram-pending", title: "Enter bot code", frame: "both", height: 660, render: () => <TelegramPanel step="pending" {...wallet} chatHref="#private-chat" /> },
  { id: "telegram-verifying", title: "Connecting", frame: "both", height: 660, render: () => <TelegramPanel step="pending" {...wallet} chatHref="#private-chat" busy /> },
  { id: "telegram-invalid", title: "Code refused", frame: "both", height: 660, render: () => <TelegramPanel step="pending" {...wallet} chatHref="#private-chat" error="Check the code or cancel this link and start again." /> },
  { id: "telegram-unconfirmed", title: "Unknown outcome", frame: "both", height: 560, render: () => <TelegramPanel step="unconfirmed" {...wallet} error="Status unavailable. Try again." /> },
  { id: "telegram-cancelling", title: "Cancelling", frame: "both", height: 480, render: () => <TelegramPanel step="cancel" {...wallet} busy /> },
  { id: "telegram-cancel-retry", title: "Retry cancellation", frame: "both", height: 480, render: () => <TelegramPanel step="cancel" {...wallet} error="Cancellation unconfirmed. Try again." /> },
  { id: "telegram-linked", title: "Connected", frame: "both", height: 480, render: () => <TelegramPanel step="linked" {...wallet} chatHref="#private-chat" /> },
  { id: "telegram-retry", title: "Unavailable", frame: "both", height: 480, render: () => <TelegramPanel step="retry" error="Check the connection before trying again. Code: telegram_link_failed." /> },
  { id: "telegram-missing", title: "Wallet missing", frame: "both", height: 480, render: () => <TelegramPanel step="missing" /> },
];

export default examples;
