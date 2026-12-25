import assert from "node:assert/strict";
import test from "node:test";

import { launchVaultId, LaunchpadTransactions, type LaunchState } from "@interest-protocol/blast-sdk/launchpad";
import { defineBlastDeployment, launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import { Transaction } from "@mysten/sui/transactions";
import { normalizeSuiAddress } from "@mysten/sui/utils";

import { NON_PRODUCTION_MANIFEST } from "../../../../../core/test/fixtures/modules/launchpad-coin/manifest-fixtures.ts";
import type { LaunchReadChain } from "@blast/server/modules/launchpad-coin/fresh.ts";
import { addFeeClaims } from "@blast/server/modules/social/launch-claims/chain.ts";
import { createCreatorCapsChain } from "./chain.ts";

const CLAIMANT = normalizeSuiAddress("0xc1a1");
const LAUNCH_ID = normalizeSuiAddress("0xa1");

const launchOf = (fees: bigint, lifecycle = "Live") => ({
  objectId: LAUNCH_ID, initialSharedVersion: "5", mutable: true, memeType: "0xa::meme::MEME", quoteType: "0x2::sui::SUI",
  lifecycle, creatorMemeFees: 0n, creatorQuoteFees: fees,
}) as unknown as LaunchState;

/** Which command's results a transfer hands over. */
const sentBy = (command: ReturnType<Transaction["getData"]>["commands"][number]) =>
  command.TransferObjects!.objects.map((object) => object.$kind === "NestedResult" ? object.NestedResult : object.$kind);

/** The Move calls and transfers of a claim, in order. */
async function commandsOf(launch: LaunchState, fees: boolean) {
  const asked: string[] = [];
  const client = { core: { getObjects: async ({ objectIds }: { objectIds: string[] }) => { asked.push(...objectIds); return { objects: [new Error("absent")] }; } } };
  const chain = createCreatorCapsChain({ client, manifest: NON_PRODUCTION_MANIFEST } as unknown as LaunchReadChain);
  const built = await chain.kind({ launch, claimant: CLAIMANT, attestation: null, fees });
  return { asked, fees: built.fees, commands: Transaction.fromKind(built.kindBytes).getData().commands };
}

const callsOf = (commands: Awaited<ReturnType<typeof commandsOf>>["commands"]) =>
  commands.map((command) => command.MoveCall ? command.MoveCall.function : command.$kind);

test("one transaction claims both caps, then the waiting fees with the fee cap it was just given", async () => {
  const { commands, fees } = await commandsOf(launchOf(21_920_000_000n), true);
  assert.equal(fees, true);
  assert.deepEqual(callsOf(commands), ["claim_creator_caps", "claim_creator_fees", "TransferObjects", "TransferObjects"]);
  // The fee claim borrows the first thing the caps claim returned, never an object the wallet must own already.
  assert.deepEqual(commands[1]!.MoveCall!.arguments.at(-1), { $kind: "NestedResult", NestedResult: [0, 0] });
  assert.deepEqual(sentBy(commands[2]!), [[1, 0], [1, 1]]);
  assert.deepEqual(sentBy(commands[3]!), [[0, 0], [0, 1]]);
});

test("a launch without fees, or a claim asked without them, is the caps alone", async () => {
  for (const [launch, wanted] of [[launchOf(0n), true], [launchOf(5n), false]] as const) {
    const { commands, fees } = await commandsOf(launch, wanted);
    assert.equal(fees, false);
    assert.deepEqual(callsOf(commands), ["claim_creator_caps", "TransferObjects"]);
  }
});

test("a bonded launch is asked for its own vault, and claims the curve when the vault cannot be read", async () => {
  const { asked, commands } = await commandsOf(launchOf(5n, "Migrated"), true);
  assert.deepEqual(asked, [launchVaultId(launchpadDeployment(defineBlastDeployment(NON_PRODUCTION_MANIFEST)), LAUNCH_ID)]);
  assert.deepEqual(callsOf(commands), ["claim_creator_caps", "claim_creator_fees", "TransferObjects", "TransferObjects"]);
});

test("the pool's fees come in the same transaction, proved with the same fee cap", () => {
  const transactions = new LaunchpadTransactions(launchpadDeployment(defineBlastDeployment(NON_PRODUCTION_MANIFEST)));
  const transaction = new Transaction();
  const vault = { objectId: normalizeSuiAddress("0xb0"), initialSharedVersion: "7", ownerMeme: 0n, ownerQuote: 9n } as unknown as Parameters<typeof addFeeClaims>[2]["vault"];
  const legs = addFeeClaims(transaction, transactions, {
    launch: launchOf(5n, "Migrated"), vault, types: { memeType: "0xa::meme::MEME", quoteType: "0x2::sui::SUI" }, curveFeeCap: normalizeSuiAddress("0xfee"), recipient: CLAIMANT,
  });
  assert.deepEqual(legs, ["curve", "vault"]);
  assert.deepEqual(callsOf(transaction.getData().commands), ["claim_creator_fees", "TransferObjects", "prove_owner", "claim_owner_balances", "TransferObjects"]);
});
