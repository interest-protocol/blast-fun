import type { Pool } from "pg";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { isValidSuiNSName, normalizeSuiNSName } from "@mysten/sui/utils";
import { SUI_MAINNET_GRPC_URL } from "@blast/core/lib/sui-mainnet.ts";
import { isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import type { Post } from "./events.ts";

let node: SuiGrpcClient | undefined;

async function reverse(address: string) {
  node ??= new SuiGrpcClient({ network: "mainnet", baseUrl: SUI_MAINNET_GRPC_URL });
  const signal = AbortSignal.timeout(900);
  const { data: { name } } = await node.core.defaultNameServiceName({ address, signal });
  if (!name || !isValidSuiNSName(name)) return;
  const normalized = normalizeSuiNSName(name, "dot");
  const target = await node.resolveNameServiceAddress({ name: normalized, signal });
  if (target.address === address) return normalized;
}

export function buyerLabel(callsign?: string, name?: string) {
  const valid = callsign && /^[a-zA-Z0-9_]{1,48}$/.test(callsign);
  const sui = name && /^[a-z0-9.-]{1,100}\.sui$/.test(name);
  return [valid ? `<a href="https://blast.fun/@${callsign}">@${callsign}</a>` : "", sui ? name : ""].filter(Boolean).join(" · ");
}

// Only resolve an address the single alert will already display. Never persist an
// identity in the queue: a public account can go private before delivery.
export async function identifyBuyer(pool: Pool, post: Post) {
  const address = post.trade?.actor;
  if (!address || !isSuiAddress(address)) return "";
  const [callsign, name] = await Promise.all([
    pool.query<{ callsign: string }>({ text: "SELECT public.telegram_buyer($1,$2) AS callsign",
      values: [address, post.ms] }).then(r => r.rows[0]?.callsign).catch(() => undefined),
    reverse(address).catch(() => undefined),
  ]);
  return buyerLabel(callsign, name);
}
