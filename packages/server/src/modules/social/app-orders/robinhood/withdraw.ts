import { Interface, isAddress } from "ethers";
import { z } from "zod";

import type { ChainPort, SendPort } from "../chains.ts";
import { NATIVE, tokenOf, transferCall, type RobinhoodChain } from "./chain.ts";
import { hexNumber, type RobinhoodNode } from "./node.ts";

const erc20 = new Interface(["function decimals() view returns (uint8)"]);

/** Dollars, coins and stock tokens to another address on Robinhood Chain. Blast pays the network fee here too. */
export function createRobinhoodSend({ node, chain }: Readonly<{ node: RobinhoodNode; chain: Pick<RobinhoodChain, "buildBatch"> & Pick<ChainPort, "balance"> }>): SendPort {
  // `isAddress` also refuses mixed letters whose checksum is wrong: a typing mistake.
  const validRecipient = (address: string) => /^0x/.test(address) && isAddress(address) && address !== NATIVE;
  return {
    chain: "robinhood",
    validRecipient,
    async most({ sender, assetId }, signal) {
      const token = tokenOf(assetId);
      if (token === NATIVE) return { atoms: 0n, decimals: 18 };
      const [atoms, decimals] = await Promise.all([
        chain.balance(sender, assetId, signal),
        node("eth_call", [{ to: token, data: erc20.encodeFunctionData("decimals") }, "latest"], hexNumber.pipe(z.bigint().max(36n)), signal),
      ]);
      return atoms === null ? null : { atoms, decimals: Number(decimals) };
    },
    async build({ sender, recipient, assetId, atoms }, signal) {
      const to = recipient.toLowerCase(), token = tokenOf(assetId);
      // A coin sent to its own contract is lost.
      if (!validRecipient(recipient) || to === token || token === NATIVE) return { refused: "no_route" };
      return chain.buildBatch({
        sender, calls: [transferCall(token, to, atoms)], pay: { assetId, atoms }, receive: { assetId, minAtoms: atoms, to, promised: true },
      }, signal);
    },
  };
}
