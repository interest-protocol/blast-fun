import { concurrencyFromEnvironment } from "@blast/server/lib/concurrency.ts";
import type { ChainPort, SendPort, TradePort } from "../chains.ts";
import { createSolanaBuilder, type SolanaBuilder } from "./build.ts";
import { createSolanaChain, readPayer } from "./chain.ts";
import { createJupiter } from "./jupiter.ts";
import { TOKEN, tokenAccount, USDC_MINT } from "./programs.ts";
import { createSolanaRpc } from "./rpc.ts";
import { createSolanaSends } from "./send.ts";
import { createStocks, type ReadStock } from "./stocks.ts";
import { createSolanaTrades } from "./trade.ts";

export type SolanaPorts = Readonly<{ chain: ChainPort; trades: TradePort; sends: SendPort; builder: SolanaBuilder; stock: ReadStock }>;

/**
 * Null while Solana is not set up. It needs three settings: a node's address (`BLAST_SOLANA_RPC_URL`), the key of the
 * wallet that pays network fees (`BLAST_SOLANA_FEE_PAYER_KEY`), and the address that gets Blast's fee
 * (`BLAST_SOLANA_FEE_RECIPIENT`), which must have a USDC account already.
 */
export async function solanaPorts(env: Readonly<Record<string, string | undefined>>, transport: typeof fetch = fetch): Promise<SolanaPorts | null> {
  const url = env.BLAST_SOLANA_RPC_URL?.trim();
  const secret = env.BLAST_SOLANA_FEE_PAYER_KEY?.trim();
  const recipient = env.BLAST_SOLANA_FEE_RECIPIENT?.trim();
  if (!url || !secret || !recipient) return null;
  const rpc = createSolanaRpc({ url, transport, maxConcurrency: concurrencyFromEnvironment(env, "BLAST_SOLANA_RPC_MAX_CONCURRENCY", 16, 256) });
  const jupiter = createJupiter({
    apiKey: env.JUPITER_API_KEY?.trim(), transport, maxConcurrency: concurrencyFromEnvironment(env, "BLAST_JUPITER_MAX_CONCURRENCY", 4, 64),
  });
  const payer = readPayer(secret);
  const stock = createStocks(transport);
  const feeAccount = await tokenAccount(recipient, USDC_MINT, TOKEN);
  const builder = createSolanaBuilder({ rpc, feePayer: payer.address });
  return {
    chain: createSolanaChain({ rpc, payer }),
    trades: createSolanaTrades({ rpc, jupiter, stock, builder, feeAccount }),
    sends: createSolanaSends({ rpc, builder }),
    builder, stock,
  };
}
