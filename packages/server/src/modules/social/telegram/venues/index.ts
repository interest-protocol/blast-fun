import { z } from "zod";

import { exactText } from "@blast/core/lib/exact-amount.ts";
import { launchIdSchema } from "@blast/core/lib/launchpad/launch-id.ts";
import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";
import type { createLaunchCatalog } from "../catalog.ts";
import type { createBlastMarket } from "../market.ts";
import { curvePriceText } from "../price.ts";
import { aftermathTool, parseSpend } from "./aftermath.ts";
import { createToolServer, readTool } from "./mcp.ts";

type Providers = {
  catalog: ReturnType<typeof createLaunchCatalog>;
  market: ReturnType<typeof createBlastMarket>;
  env?: Readonly<Record<string, string | undefined>>;
};

const coinType = z.string().regex(COIN_TYPE);
const ticker = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,31}$/);
const asset = z.strictObject({ launchId: launchIdSchema, symbol: ticker, coinType });
const matches = z.strictObject({ launches: z.array(asset).max(24) });
const snapshot = asset.extend({
  priceSui: z.string().min(1).max(64).nullable(),
  lifecycle: z.enum(["OpeningRound", "Live", "MigrationReady", "Migrated"]),
  decimals: z.int().min(0).max(10),
  checkpoint: z.string().regex(/^[1-9]\d{0,19}$/),
  asOf: z.iso.datetime(),
});
const amount = z
  .string()
  .min(1)
  .regex(/^(?:0|[1-9]\d{0,19})?(?:\.\d{1,10})?$/);
const quoteSchema = z.strictObject({
  input: amount,
  output: amount,
  minimum: amount,
  fee: z.string().max(256),
});

class BlastVenueError extends Error {
  override readonly name = "BlastVenueError";
}

export function createVenues({ catalog, market, env = {} }: Providers) {
  async function load(launchId: string) {
    const coin = await market.read(launchId);
    if (coin.launchId !== launchId || !coin.coinType.endsWith("::" + coin.symbol)) {
      throw new BlastVenueError();
    }
    const { symbol, coinType, lifecycle, decimals, checkpoint, asOf } = coin;
    const info = snapshot.parse({
      priceSui: lifecycle === "Live" ? curvePriceText(coin) : null,
      launchId,
      symbol,
      coinType,
      lifecycle,
      decimals,
      checkpoint,
      asOf,
    });
    return { coin, info };
  }

  const latest = readTool(
    "blast_latest",
    "Recent live SUI launches on Blast, newest first.",
    z.strictObject({}),
    matches,
    async () => ({ launches: await catalog.latest() }),
  );
  const find = readTool(
    "blast_find",
    "Match an exact coin type or recent ticker. Preserve ambiguous matches.",
    z.strictObject({ query: z.union([ticker, coinType]) }),
    matches,
    async ({ query }) => ({ launches: await catalog.find(query) }),
  );
  const read = readTool(
    "blast_market",
    "Read a Blast launch using its canonical mainnet launch ID.",
    z.strictObject({ launchId: launchIdSchema }),
    snapshot,
    async ({ launchId }) => (await load(launchId)).info,
  );
  const quote = readTool(
    "blast_quote",
    "Preview a Blast curve buy in SUI or a sell in token units. Gas excluded.",
    z.strictObject({ launchId: launchIdSchema, side: z.enum(["buy", "sell"]), amount }),
    z.strictObject({ market: snapshot, quote: quoteSchema.nullable() }),
    async ({ launchId, side, amount }) => {
      if (side === "buy") {
        parseSpend(amount);
      } else if (!/[1-9]/.test(amount)) {
        throw new BlastVenueError();
      }
      const { coin, info } = await load(launchId);
      try {
        return { market: info, quote: market.quote(coin, side, amount) };
      } catch {
        return { market: info, quote: null };
      }
    },
  );
  const router = aftermathTool();
  // Only reviewed local adapters belong in this list. Neither tool discovery nor
  // a caller-supplied venue name can register additional tools or transports.
  const { call, request } = createToolServer([latest, find, read, quote, router], env);

  function preview(launchId: string, side: "buy" | "sell", amount: string) {
    return call(quote, { launchId, side, amount });
  }

  function aftermath(coinType: string, amount: string) {
    return call(router, { coinType, amount });
  }

  async function compare(launchId: string, amount: string) {
    const { input } = parseSpend(amount);
    const { market, quote: blast } = await preview(launchId, "buy", input);
    const { symbol, coinType, decimals } = market;
    const route = await aftermath(coinType, input).catch(() => null);
    // A late route must not resurrect a stale native quote or a closed curve.
    const fresh = Math.abs(Date.now() - Date.parse(market.asOf)) <= 15_000;
    const compatible =
      route &&
      (route.blastPools.length === 0 ||
        (market.lifecycle === "Live" &&
          fresh &&
          route.blastPools.every((pool) => pool === launchId)));
    return {
      market,
      symbol,
      coinType,
      input,
      blast: fresh ? blast : null,
      aftermath: compatible
        ? {
            output: exactText({ n: BigInt(route.outputAtoms), scale: decimals }),
            protocols: route.protocols,
          }
        : null,
    };
  }

  return {
    request,
    preview,
    compare,
    aftermath,
    latest: async () => (await call(latest, {})).launches,
    find: async (query: string) => (await call(find, { query })).launches,
    read: (launchId: string) => call(read, { launchId }),
    async quote(launchId: string, side: "buy" | "sell", amount: string) {
      const result = await preview(launchId, side, amount);
      if (!result.quote) {
        throw new BlastVenueError();
      }
      return result.quote;
    },
  };
}

export type Venues = ReturnType<typeof createVenues>;
