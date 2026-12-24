import { AGENT_SIGN_REASONS as R } from "./agent-sign-copy.ts";
import { AgentSignView } from "./AgentSignView.tsx";
import { AgentSignRetryExample } from "./AgentSignView.example.client.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";

const sender = "0x93d198f1" + "0".repeat(48) + "00c26fde";
const explorer = "https://suiscan.xyz/mainnet/tx/example";

const examples: KitExample[] = [
  { id: "agent-sign-signed-out", title: "Signed out", frame: "both", render: () => <AgentSignView action={{ op: "withdraw", amountText: "1.5" }} sender={sender} gasText="0.004" step={{ phase: "signed-out" }} signInHref="/sign-in" /> },
  { id: "agent-sign-session", title: "Session starting", frame: "both", render: () => <AgentSignView action={{ op: "withdraw", amountText: "1.5" }} sender={sender} gasText="0.004" step={{ phase: "session" }} signInHref="/sign-in" /> },
  { id: "agent-sign-wallet", title: "Waiting for wallet", frame: "both", render: () => <AgentSignView action={{ op: "withdraw", amountText: "1.5" }} sender={sender} gasText="0.004" step={{ phase: "review", reason: R.wallet }} signInHref="/sign-in" /> },
  { id: "agent-sign-checking", title: "Checking Sui", frame: "both", render: () => <AgentSignView action={{ op: "withdraw", amountText: "1.5" }} sender={sender} gasText="0.004" step={{ phase: "review", reason: R.checking }} signInHref="/sign-in" /> },
  { id: "agent-sign-read-failed", title: "Read failed", frame: "both", render: () => <AgentSignRetryExample action={{ op: "withdraw", amountText: "1.5" }} sender={sender} gasText="0.004" reason={R.read} signInHref="/sign-in" /> },
  { id: "agent-sign-ai-failed", title: "AI wallet read failed", frame: "both", render: () => <AgentSignRetryExample action={{ op: "withdraw", amountText: "1.5" }} sender={sender} gasText="0.004" reason={R.aiRead} signInHref="/sign-in" /> },
  { id: "agent-sign-no-ai", title: "No AI wallet", frame: "both", render: () => <AgentSignView action={{ op: "withdraw", amountText: "1.5" }} sender={sender} gasText="0.004" step={{ phase: "review", reason: R.noAi }} signInHref="/sign-in" /> },
  { id: "agent-sign-privy", title: "Wallet session", frame: "both", render: () => <AgentSignView action={{ op: "withdraw", amountText: "1.5" }} sender={sender} gasText="0.004" step={{ phase: "review", reason: R.privy }} signInHref="/sign-in" /> },
  { id: "agent-sign-account", title: "Another account", frame: "both", render: () => <AgentSignView action={{ op: "withdraw", amountText: "1.5" }} sender={sender} gasText="0.004" step={{ phase: "review", reason: R.account }} signInHref="/sign-in" /> },
  { id: "agent-sign-stale", title: "Expired", frame: "both", render: () => <AgentSignView action={{ op: "withdraw", amountText: "1.5" }} sender={sender} gasText="0.004" step={{ phase: "review", reason: R.stale }} signInHref="/sign-in" /> },
  { id: "agent-sign-vault", title: "Not the AI wallet’s vault", frame: "both", render: () => <AgentSignView action={{ op: "withdraw", amountText: "1.5" }} sender={sender} gasText="0.004" step={{ phase: "review", reason: R.vault }} signInHref="/sign-in" /> },
  { id: "agent-sign-alias", title: "Main not linked", frame: "both", render: () => <AgentSignView action={{ op: "withdraw", amountText: "1.5" }} sender={sender} gasText="0.004" step={{ phase: "review", reason: R.alias }} signInHref="/sign-in" /> },
  { id: "agent-sign-ready", title: "Ready", frame: "both", render: () => <AgentSignView action={{ op: "withdraw", amountText: "1.5" }} sender={sender} gasText="0.004" step={{ phase: "review", reason: null }} signInHref="/sign-in" /> },
  { id: "agent-sign-revoke", title: "Revoke", frame: "both", render: () => <AgentSignView action={{ op: "revoke", venue: "blast::Blast", quote: "sui::SUI" }} sender={sender} gasText="0.004" step={{ phase: "review", reason: null }} signInHref="/sign-in" /> },
  { id: "agent-sign-signing", title: "Signing", frame: "both", render: () => <AgentSignView action={{ op: "withdraw", amountText: "1.5" }} sender={sender} gasText="0.004" step={{ phase: "signing" }} signInHref="/sign-in" /> },
  { id: "agent-sign-error", title: "Wallet declined", frame: "both", render: () => <AgentSignView action={{ op: "withdraw", amountText: "1.5" }} sender={sender} gasText="0.004" step={{ phase: "error", message: "You cancelled. Nothing was sent." }} signInHref="/sign-in" /> },
  { id: "agent-sign-success", title: "Successful", frame: "both", render: () => <AgentSignView action={{ op: "withdraw", amountText: "1.5" }} sender={sender} gasText="0.004" step={{ phase: "done", executed: "success", explorer }} signInHref="/sign-in" /> },
  { id: "agent-sign-failure", title: "Failed on Sui", frame: "both", render: () => <AgentSignView action={{ op: "withdraw", amountText: "1.5" }} sender={sender} gasText="0.004" step={{ phase: "done", executed: "failure", explorer }} signInHref="/sign-in" /> },
  { id: "agent-sign-unknown", title: "Not shown yet", frame: "both", render: () => <AgentSignView action={{ op: "withdraw", amountText: "1.5" }} sender={sender} gasText="0.004" step={{ phase: "done", executed: "unknown", explorer }} signInHref="/sign-in" /> },
];

export default examples;
