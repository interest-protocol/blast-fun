import type { KitExample } from "../../kit/catalog/example.ts";
import { AGENT_SIGN_REASONS as R, AgentSignView, type AgentSignAction, type AgentSignState } from "./AgentSignView.tsx";

const sender = "0x93d198f1" + "0".repeat(48) + "00c26fde";
const withdraw: AgentSignAction = { kind: "withdraw", amountText: "1.5" };
const revoke: AgentSignAction = { kind: "revoke", venue: "blast::Blast", quote: "sui::SUI" };
const explorer = "https://suiscan.xyz/mainnet/tx/example";

const view = (id: string, title: string, state: AgentSignState, action: AgentSignAction = withdraw): KitExample => ({
  id, title, frame: "both",
  render: () => <AgentSignView action={action} sender={sender} gasText="0.004" state={state} signInHref="/sign-in" />,
});

const examples: KitExample[] = [
  view("agent-sign-signed-out", "Signed out", { kind: "signed-out" }),
  view("agent-sign-session", "Session starting", { kind: "session" }),
  view("agent-sign-wallet", "Waiting for wallet", { kind: "review", reason: R.wallet }),
  view("agent-sign-checking", "Checking Sui", { kind: "review", reason: R.checking }),
  view("agent-sign-read-failed", "Read failed", { kind: "review", reason: R.read, retry: () => {} }),
  view("agent-sign-ai-failed", "AI wallet read failed", { kind: "review", reason: R.aiRead, retry: () => {} }),
  view("agent-sign-no-ai", "No AI wallet", { kind: "review", reason: R.noAi }),
  view("agent-sign-privy", "Wallet session", { kind: "review", reason: R.privy }),
  view("agent-sign-account", "Another account", { kind: "review", reason: R.account }),
  view("agent-sign-stale", "Expired", { kind: "review", reason: R.stale }),
  view("agent-sign-vault", "Not the AI wallet's vault", { kind: "review", reason: R.vault }),
  view("agent-sign-alias", "Main not linked", { kind: "review", reason: R.alias }),
  view("agent-sign-ready", "Ready", { kind: "review", reason: null }),
  view("agent-sign-revoke", "Revoke", { kind: "review", reason: null }, revoke),
  view("agent-sign-signing", "Signing", { kind: "signing" }),
  view("agent-sign-error", "Wallet declined", { kind: "error", message: "You cancelled. Nothing was sent." }),
  view("agent-sign-success", "Successful", { kind: "done", executed: "success", explorer }),
  view("agent-sign-failure", "Failed on Sui", { kind: "done", executed: "failure", explorer }),
  view("agent-sign-unknown", "Not shown yet", { kind: "done", executed: "unknown", explorer }),
];

export default examples;
