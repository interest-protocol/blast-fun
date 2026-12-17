import type { KitExample } from "../../kit/catalog/example.ts";
import { AgentSignView, type AgentSignAction, type AgentSignState } from "./AgentSignView.tsx";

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
  view("agent-sign-checking", "Checking Sui", { kind: "review", reason: "Checking Sui." }),
  view("agent-sign-read-failed", "Sui read failed", { kind: "review", reason: "Couldn’t read Sui.", retry: () => {} }),
  view("agent-sign-account", "Another account", { kind: "review", reason: "This link is for another Blast account." }),
  view("agent-sign-stale", "Expired", { kind: "review", reason: "This link has expired. Ask the agent again." }),
  view("agent-sign-alias", "Main not linked", { kind: "review", reason: "Your active wallet can’t sign for this AI wallet." }),
  view("agent-sign-ready", "Ready", { kind: "review", reason: null }),
  view("agent-sign-revoke", "Revoke", { kind: "review", reason: null }, revoke),
  view("agent-sign-signing", "Signing", { kind: "signing" }),
  view("agent-sign-error", "Wallet declined", { kind: "error", message: "You cancelled. Nothing was sent." }),
  view("agent-sign-success", "Successful", { kind: "done", executed: "success", explorer }),
  view("agent-sign-failure", "Failed on Sui", { kind: "done", executed: "failure", explorer }),
  view("agent-sign-rejected", "Not accepted", { kind: "done", executed: "rejected", explorer }),
  view("agent-sign-unknown", "Unknown", { kind: "done", executed: "unknown", explorer }),
];

export default examples;
