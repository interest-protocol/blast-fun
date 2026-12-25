import { AIRDROP_SEND_PATH, airdropSendResponse, type AirdropSendRequest, type AirdropSendResponse } from "@blast/core/modules/social/contracts/airdrops.ts";
import { callSocialApi, type TokenSource } from "#web/components/social/social-api.ts";

import { AirdropHeld, type AirdropDeps, type AirdropRun } from "./airdrop-run.ts";

const CLAIM_TIMEOUT_MS = 15_000;

export const UNCHECKED = "Couldn't check this wallet's earlier airdrops, so nothing more was sent. Try again.";
const WAITING = "An airdrop from this wallet isn't confirmed yet, so nothing more was sent. Try again in 10 minutes.";
const REPLACED = "A newer airdrop was started from this wallet, so this one can't go on. The batches it sent stay sent.";
const unfinished = ({ sent, batches }: Extract<AirdropSendResponse, { status: "unfinished" }>) =>
  `Another airdrop from this wallet stopped after ${sent} of ${batches} batches. If this is the same list, those wallets get paid twice.`;

/** Asks the server, which every browser of this wallet shares, whether a batch may go out. Only its yes lets one go. */
export function airdropClaim(getAccessToken: TokenSource, run: Pick<AirdropRun, "id" | "sender" | "batches">, replaces: string | null): AirdropDeps["claim"] {
  return async (send) => {
    const body: AirdropSendRequest = { sender: run.sender, run_id: run.id, batches: run.batches.length, ...(send && { send }), ...(replaces && { replaces }) };
    const answer = await callSocialApi({ getAccessToken, signal: AbortSignal.timeout(CLAIM_TIMEOUT_MS) }, AIRDROP_SEND_PATH, { method: "POST", body }, airdropSendResponse);
    if (answer.status !== "ok") throw new AirdropHeld(UNCHECKED, false);
    const said = answer.body;
    if (said.status === "waiting") throw new AirdropHeld(WAITING, true);
    if (said.status === "replaced") throw new AirdropHeld(REPLACED, true);
    if (said.status === "unfinished") throw new AirdropHeld(unfinished(said), true, said.run_id);
  };
}
