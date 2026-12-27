import { address, isAddress, isOffCurveAddress } from "@solana/kit";
import { z } from "zod";

import type { BuildResult, SendPort } from "../chains.ts";
import { mintIn, readAccounts, readHolding } from "./accounts.ts";
import type { SolanaBuilder } from "./build.ts";
import { mintOf, openAccount, sendCoin, sendLamports, SOL_MINT, SYSTEM, tokenAccount, tokenProgram } from "./programs.ts";
import type { SolanaRpc } from "./rpc.ts";

/** A coin whose maker runs its own program at each transfer. */
const hook = z.object({ programId: z.string().nullable() });

export function createSolanaSends({ rpc, builder }: Readonly<{ rpc: SolanaRpc; builder: SolanaBuilder }>): SendPort {
  return {
    chain: "solana",
    // An address off the curve belongs to a program, not to a person, and what arrives there can be lost.
    validRecipient: (recipient) => isAddress(recipient) && !isOffCurveAddress(address(recipient)) && recipient !== builder.feePayer,

    async most({ sender, assetId }, signal) {
      const mint = mintOf(assetId);
      return mint ? readHolding(rpc, sender, mint, signal) : null;
    },

    async build({ sender, recipient, assetId, atoms }, signal): Promise<BuildResult> {
      const mint = mintOf(assetId);
      if (!mint || atoms <= 0n || recipient === sender) return { refused: "no_route" };
      const [found = null, wallet = null] = await readAccounts(rpc, [mint, recipient], signal);
      const coin = mintIn(found);
      const program = coin && tokenProgram(coin.program);
      // A coin's own address or another account of a program cannot give the money back.
      if (!coin || !program || (wallet && wallet.owner !== SYSTEM)) return { refused: "no_route" };
      const hasHook = coin.extensions.has("transferHook") && hook.safeParse(coin.extensions.get("transferHook")).data?.programId !== null;
      if (hasHook) return { refused: "no_route" };

      const ask = {
        sender,
        pay: { assetId, atoms },
        // The dry run refuses a coin that keeps a part of what is sent.
        receive: { assetId, minAtoms: atoms, to: recipient, promised: true },
        facts: { receive_mint: mint, receiver: recipient },
      };
      if (mint === SOL_MINT) {
        const built = await builder.buildTransaction({ ...ask, instructions: [sendLamports(sender, recipient, atoms)], open: [recipient] }, signal);
        return "bytesOver" in built ? { refused: "no_route" } : built;
      }
      const [from, to] = await Promise.all([tokenAccount(sender, mint, program), tokenAccount(recipient, mint, program)]);
      const instructions = [
        openAccount({ payer: builder.feePayer, owner: recipient, account: to, mint, program }),
        sendCoin({ from, to, owner: sender, mint, program, atoms, decimals: coin.decimals }),
      ];
      const built = await builder.buildTransaction({ ...ask, instructions, open: [recipient, mint, from, to] }, signal);
      return "bytesOver" in built ? { refused: "no_route" } : built;
    },
  };
}
