import { getBlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { decodeLaunchObject, launchId } from "@interest-protocol/blast-sdk/launchpad";
import { fromBase64 } from "@mysten/sui/utils";
import { LRUCache } from "lru-cache";
import { z } from "zod";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";
import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";

export type LaunchRef = Readonly<{ launchId: string; symbol: string; coinType: string }>;

class TelegramCatalogError extends Error {
  override readonly name = "TelegramCatalogError";
}

const mainnet = getBlastDeployment("mainnet");
const launchpad = {
  originalPackageId: mainnet.packages.launchpad.originalPackageId,
  launchRegistry: mainnet.sharedObjects.launchpad.launchRegistry,
};
const creation = `${launchpad.originalPackageId}::events::LaunchCreated`;
// Keep each batch below the public GraphQL service's 5,000-byte query limit.
const batchSize = 8;
const windowSize = batchSize * 3;
const symbolPattern = /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/;

const envelope = z.object({
  errors: z.array(z.unknown()).max(0).optional(),
  data: z.looseObject({ chainIdentifier: z.literal(mainnet.chainIdentifier) }),
});
const moveType = z.object({ repr: z.string().max(1024) });
const events = z.object({
  nodes: z.array(z.object({ contents: z.object({ type: moveType }) })).max(windowSize),
});
const sharedLaunch = z.object({
  address: z.string(),
  owner: z.object({ initialSharedVersion: z.number().int().positive() }),
  asMoveObject: z.object({ contents: z.object({ type: moveType, bcs: z.string().max(16_384) }) }),
});
const metadata = z.object({ symbol: z.string().regex(symbolPattern) });

/** Recent symbols are discovery hints. A full coin type identifies one registry entry even outside the window. */
export function createLaunchCatalog(baseUrl: string) {
  const request = boundedFetch(8_000);
  async function query(document: string, variables: Record<string, unknown>, signal: AbortSignal) {
    const response = await request(baseUrl, {
      method: "POST", redirect: "error", signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: document, variables }),
    });
    const text = await readBoundedText(response, 256 * 1024, { signal, fatal: true });
    if (!response.ok || !text) throw new TelegramCatalogError();
    return envelope.parse(JSON.parse(text)).data;
  }

  async function live(coins: string[], signal: AbortSignal): Promise<LaunchRef[]> {
    if (!coins.length) return [];
    const keys = coins.map((type) => ({ address: launchId(launchpad, type) }));
    const types = Object.fromEntries(coins.map((coin, i) => [`t${i}`, coin]));
    const declarations = coins.map((_, i) => `$t${i}: String!`).join(", ");
    const symbols = coins.map((_, i) => `m${i}: coinMetadata(coinType: $t${i}) { symbol }`).join("\n");
    const result = await query(`query LiveLaunches($keys: [ObjectKey!]!, ${declarations}) {
      chainIdentifier
      multiGetObjects(keys: $keys) {
        address owner { ... on Shared { initialSharedVersion } }
        asMoveObject { contents { type { repr } bcs } }
      }
      ${symbols}
    }`, { keys, ...types }, signal);
    const objects = z.array(z.unknown()).length(keys.length).parse(result.multiGetObjects);
    return objects.flatMap((row, i) => {
      const object = sharedLaunch.safeParse(row);
      const coin = metadata.safeParse(result[`m${i}`]);
      if (!object.success || !coin.success || object.data.address !== keys[i].address) return [];
      const { address, owner, asMoveObject: { contents } } = object.data;
      const state = decodeLaunchObject({
        objectId: address, initialSharedVersion: String(owner.initialSharedVersion), mutable: true,
        type: contents.type.repr, content: fromBase64(contents.bcs),
      }, launchpad.originalPackageId);
      // The market reader displays the Move name. Never present conflicting metadata as that ticker.
      if (state.lifecycle !== "Live" || state.publicStartMs === null || state.quoteType !== SUI_COIN_TYPE ||
          state.memeType !== coins[i] || !state.memeType.endsWith("::" + coin.data.symbol)) return [];
      return [{ launchId: address, symbol: coin.data.symbol, coinType: state.memeType }];
    });
  }

  async function recent(): Promise<LaunchRef[]> {
    const signal = AbortSignal.timeout(8_000);
    const result = await query(`query RecentLaunches($event: String!) {
      chainIdentifier
      events(last: ${windowSize}, filter: {type: $event}) { nodes { contents { type { repr } } } }
    }`, { event: creation }, signal);
    // GraphQL returns the last page in ascending order. Derive each ID from Blast's own registry.
    const types = new Set<string>();
    for (const { contents: { type: { repr } } } of events.parse(result.events).nodes.reverse()) {
      if (!repr.startsWith(creation + "<") || !repr.endsWith(`,${SUI_COIN_TYPE}>`)) continue;
      const coin = repr.slice(creation.length + 1, -(SUI_COIN_TYPE.length + 2));
      if (COIN_TYPE.test(coin) && coin !== SUI_COIN_TYPE) types.add(coin);
    }
    const coins = [...types];
    const batches = [];
    for (let i = 0; i < coins.length; i += batchSize) batches.push(live(coins.slice(i, i + batchSize), signal));
    return (await Promise.all(batches)).flat();
  }

  const cache = new LRUCache<string, LaunchRef[]>({
    max: 64, ttl: 10_000,
    fetchMethod: (key) => key === "latest" ? recent() : live([key], AbortSignal.timeout(8_000)),
  });
  async function read(key: string): Promise<LaunchRef[]> {
    try {
      return (await cache.forceFetch(key)).map((entry) => ({ ...entry }));
    } catch {
      throw new TelegramCatalogError();
    }
  }

  const latest = () => read("latest");
  async function find(input: string): Promise<LaunchRef[]> {
    const term = input.trim();
    if (term === SUI_COIN_TYPE) return [];
    if (COIN_TYPE.test(term)) return read(term);
    if (!symbolPattern.test(term)) return [];
    return (await latest()).filter(({ symbol }) => symbol.toUpperCase() === term.toUpperCase());
  }
  return { latest, find };
}
