import { SUI_DECIMALS } from "@mysten/sui/utils";
import { z } from "zod";

import { exactDecimal, exactText, unitsAt } from "@blast/core/lib/exact-amount.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";
import { readTool } from "./mcp.ts";

const endpoint = "https://aftermath.finance/api/router/trade-route";
const maxAtoms = (1n << 64n) - 1n;
const token = z.string().regex(COIN_TYPE);
const protocol = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,31}$/);
const asset = z.object({
  type: token,
  amount: z
    .string()
    .regex(/^[1-9]\d{0,19}n$/)
    .transform((value) => BigInt(value.slice(0, -1)))
    .refine((value) => value <= maxAtoms),
});
const pair = z.object({ coinIn: asset, coinOut: asset });
const hop = pair.extend({
  protocolName: protocol,
  poolId: z.string().regex(SUI_OBJECT_ID_PATTERN),
});
const split = pair.extend({ paths: z.array(hop).min(1).max(8) });
const route = pair.extend({ routes: z.array(split).min(1).max(32) });

class AftermathQuoteError extends Error {
  override readonly name = "AftermathQuoteError";
}

export const suiAmount = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,10})?(?:\.\d{1,9})?$/)
  .min(1);

export function parseSpend(value: string) {
  const amount = suiAmount.parse(value);
  const decimal = exactDecimal(amount.startsWith(".") ? "0" + amount : amount);
  if (!decimal || decimal.n === 0n) {
    throw new AftermathQuoteError();
  }
  const atoms = unitsAt(decimal, SUI_DECIMALS, "floor");
  if (atoms > maxAtoms) {
    throw new AftermathQuoteError();
  }
  return { input: exactText(decimal), atoms };
}

// The public Aftermath MCP exposes perpetuals and documentation. Spot quotes use
// the same read-only POST as Aftermath SDK Router.getCompleteTradeRouteGivenAmountIn.
export function aftermathTool() {
  const request = boundedFetch(4_000);
  return readTool(
    "aftermath_quote",
    "Preview spending SUI on an exact mainnet coin type. Output is in raw token atoms.",
    z.strictObject({ coinType: token, amount: suiAmount }),
    z.strictObject({
      coinType: token,
      input: suiAmount,
      outputAtoms: z.string().regex(/^[1-9]\d{0,19}$/),
      protocols: z.array(protocol).min(1).max(32),
      blastPools: z.array(z.string().regex(SUI_OBJECT_ID_PATTERN)).max(32),
    }),
    async ({ coinType, amount }) => {
      const { input, atoms } = parseSpend(amount);
      if (coinType === SUI_COIN_TYPE) {
        throw new AftermathQuoteError();
      }
      const signal = AbortSignal.timeout(4_000);
      const response = await request(endpoint, {
        method: "POST",
        redirect: "error",
        credentials: "omit",
        signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          coinInType: SUI_COIN_TYPE,
          coinOutType: coinType,
          coinInAmount: atoms.toString(),
        }),
      });
      const text = await readBoundedText(response, 128 * 1024, { signal, fatal: true });
      if (!response.ok || !text) {
        throw new AftermathQuoteError();
      }
      const result = route.parse(JSON.parse(text));
      verifyRoute(result, coinType, atoms);
      const hops = result.routes.flatMap((leg) => leg.paths);
      return {
        coinType,
        input,
        outputAtoms: result.coinOut.amount.toString(),
        protocols: [...new Set(hops.map((path) => path.protocolName))],
        blastPools: [
          ...new Set(
            hops.filter((path) => path.protocolName === "BlastFun").map((path) => path.poolId),
          ),
        ],
      };
    },
  );
}

function verifyRoute(result: z.output<typeof route>, coinType: string, atoms: bigint) {
  let totalIn = 0n;
  let totalOut = 0n;
  for (const leg of result.routes) {
    let current = leg.coinIn;
    if (current.type !== SUI_COIN_TYPE || leg.coinOut.type !== coinType) {
      throw new AftermathQuoteError();
    }
    for (const path of leg.paths) {
      if (current.type !== path.coinIn.type || current.amount !== path.coinIn.amount) {
        throw new AftermathQuoteError();
      }
      current = path.coinOut;
    }
    if (current.type !== coinType || current.amount !== leg.coinOut.amount) {
      throw new AftermathQuoteError();
    }
    totalIn += leg.coinIn.amount;
    totalOut += leg.coinOut.amount;
  }
  if (
    result.coinIn.type !== SUI_COIN_TYPE ||
    result.coinIn.amount !== atoms ||
    totalIn !== atoms ||
    result.coinOut.type !== coinType ||
    totalOut !== result.coinOut.amount
  ) {
    throw new AftermathQuoteError();
  }
}
