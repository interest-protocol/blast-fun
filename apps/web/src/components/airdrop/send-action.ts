import type { ActionBlock, MainActionProps } from "#web/components/blast-ui/kit/MainAction.tsx";
import { walletBlock } from "#web/components/social/wallet-block.ts";
import { AIRDROP_MAX_RECIPIENTS, type AirdropDraftIssue } from "#web/lib/airdrop/airdrop-model.ts";

import type { AirdropForm } from "./use-airdrop.tsx";

/** What Send waits for: the coin, the amount, the first wallet, the rows to fix, or the short addresses to read in full. */
export type IssueTarget = "coin" | "amount" | "rows" | "fix" | "check" | "holders";

/** A coin's holders are on their way into the list, or it was filled for another coin or another sending wallet. */
export type HoldersHold = "filling" | "other-list" | null;

const counted = (verb: string, { length }: readonly unknown[], one: string, many: string) => `${verb} ${length.toLocaleString("en-US")} ${length === 1 ? one : many}`;

const ISSUE: Readonly<Record<AirdropDraftIssue, Readonly<{ text: (form: AirdropForm) => string; tone?: ActionBlock["tone"]; target?: IssueTarget }>>> = {
  coin: { text: () => "Select a coin", target: "coin" },
  amount: { text: () => "Enter an amount", target: "amount" },
  recipients: { text: () => "Add a wallet", target: "rows" },
  list: { text: (form) => counted("Fix", form.parsed.issues, "row", "rows"), tone: "wrong", target: "fix" },
  unwritten: { text: (form) => counted("Check", form.parsed.unwritten, "address", "addresses"), tone: "wrong", target: "check" },
  too_many: { text: () => `Up to ${AIRDROP_MAX_RECIPIENTS.toLocaleString("en-US")} wallets at a time`, tone: "wrong" },
  balance: { text: (form) => `Not enough ${form.coin?.symbol ?? "coins"}`, tone: "wrong", target: "coin" },
};

export type GoTo = (target: IssueTarget) => void;

/** The estimate builds the airdrop, so it also finds a coin the wallet is short of when its balance did not load. A press estimates again. */
function gasBlock({ coin, estimate }: AirdropForm): ActionBlock {
  const estimateAgain = () => void estimate.refetch();
  const message = estimate.error instanceof Error ? estimate.error.message : "";
  if (/insufficient balance of/i.test(message)) return { reason: `Not enough ${coin?.symbol ?? "coins"}`, tone: "wrong", goTo: estimateAgain };
  if (/insufficient|not enough|No valid gas coins/i.test(message)) return { reason: "Not enough SUI for gas", tone: "wrong", goTo: estimateAgain };
  return { reason: "Couldn’t estimate the gas. Try again", fix: estimateAgain };
}

/** Why a draft cannot be sent yet. */
function draftBlock(form: AirdropForm, goTo: GoTo): ActionBlock | null {
  const { issue, estimate } = form;
  if (!issue) return estimate.isError ? gasBlock(form) : null;
  const { text, tone, target } = ISSUE[issue];
  return { reason: text(form), tone, goTo: target && (() => goTo(target)) };
}

type SendAction = Pick<MainActionProps, "verb" | "block" | "waiting" | "working" | "terms" | "onPress">;

/** Sign in, send the draft, resume a stopped airdrop, or start the next one: its button and the quiet line above it. */
export function sendAction(form: AirdropForm, goTo: GoTo, signIn: () => void, hold: HoldersHold = null): Readonly<{ action: SendAction; note: string | null }> {
  const start = () => void form.start();
  if (form.running) return { action: { verb: "Send airdrop", working: "Sending…", onPress: start }, note: "Keep this tab open until it finishes" };
  if (form.walletLoading) return { action: { verb: "Send airdrop", waiting: "Checking your wallet", onPress: start }, note: null };
  if (!form.viewer.signedIn) return { action: { verb: "Sign in", onPress: signIn }, note: null };
  if (form.finished) return { action: { verb: "Send another", onPress: () => { form.dismiss(); goTo("rows"); } }, note: form.listed ? "Your next list is ready" : null };
  const noWallet = walletBlock({ ...form, wallet: form.sender });
  const verb = form.replaces && "Send anyway";
  if (form.unfinished) return { action: { verb: verb ?? "Resume", block: noWallet, terms: [form.unfinished.id, form.replaces].join(" "), onPress: start }, note: null };
  const terms = [form.sender, form.coin?.coinType, form.listKey, form.replaces].join(" ");
  if (hold === "filling") return { action: { verb: "Send airdrop", waiting: "Filling the wallets", onPress: start }, note: null };
  if (hold === "other-list") return { action: { verb: "Send airdrop", block: { reason: "Choose how many holders", goTo: () => goTo("holders") }, onPress: start }, note: null };
  return { action: { verb: verb ?? "Send airdrop", block: noWallet ?? draftBlock(form, goTo), terms, onPress: start }, note: null };
}
