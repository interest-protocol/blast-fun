import type { ClientWithCoreApi } from "@mysten/sui/client";

import { Position, POSITION_KEY } from "@blast/core/modules/perps/aftermath/chain.ts";

/** Sui gives at most this many fields at once. */
const PAGE = 1_000;
export type OpenPositions = Readonly<{ longs: number; shorts: number }>;

/** How many accounts are long and short in a market, counted on Sui: Aftermath's service doesn't say. A market keeps every account that ever used it. */
export async function countOpenPositions(client: ClientWithCoreApi, marketId: string): Promise<OpenPositions> {
  let [longs, shorts] = [0, 0];
  for (let cursor: string | null = null; ;) {
    const page: Awaited<ReturnType<typeof client.core.listDynamicFields<{ value: true }>>> = await client.core.listDynamicFields({ parentId: marketId, cursor, limit: PAGE, include: { value: true } });
    for (const { name, value } of page.dynamicFields) {
      if (name.type !== POSITION_KEY) continue;
      const { base_asset_amount: base } = Position.parse(value.bcs);
      if (base > 0n) longs += 1;
      if (base < 0n) shorts += 1;
    }
    if (!page.hasNextPage) return { longs, shorts };
    cursor = page.cursor;
  }
}
