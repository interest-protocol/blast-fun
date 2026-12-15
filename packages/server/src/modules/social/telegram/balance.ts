import { getBlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { isValidSuiAddress } from "@mysten/sui/utils";
import { z } from "zod";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";

/** All three amounts are decimal strings in MIST. This read confers no spending authority. */
export type TelegramBalance = Readonly<{
  total: string;
  coins: string;
  addressBalance: string;
  checkpoint: string;
  asOf: string;
}>;

class TelegramBalanceError extends Error {
  override readonly name = "TelegramBalanceError";
}

const observation = z.object({
  "x-sui-chain-id": z.literal(getBlastDeployment("mainnet").chainIdentifier),
  "x-sui-checkpoint-height": z.string().regex(/^[0-9]{1,20}$/),
  "x-sui-timestamp": z.iso.datetime(),
});

const amounts = z.object({
  coinType: z.literal(SUI_COIN_TYPE),
  balance: z.bigint().nonnegative(),
  // gRPC can omit either zero component. Require an explicit, matching total.
  coinBalance: z.bigint().nonnegative().default(0n),
  addressBalance: z.bigint().nonnegative().default(0n),
});

export function projectTelegramBalance(headers: unknown, balance: unknown, now = Date.now()): TelegramBalance {
  const meta = observation.safeParse(headers);
  const values = amounts.safeParse(balance);
  if (!meta.success || !values.success) throw new TelegramBalanceError();
  const asOf = meta.data["x-sui-timestamp"];
  const { balance: total, coinBalance: coins, addressBalance } = values.data;
  if (total !== coins + addressBalance || Math.abs(now - Date.parse(asOf)) > 60_000) throw new TelegramBalanceError();
  return {
    total: total.toString(),
    coins: coins.toString(),
    addressBalance: addressBalance.toString(),
    checkpoint: meta.data["x-sui-checkpoint-height"],
    asOf,
  };
}

export function createTelegramBalanceReader(baseUrl: string) {
  const client = new SuiGrpcClient({ network: "mainnet", baseUrl, format: "text", fetch: boundedFetch(4_000) });
  return async (address: string): Promise<TelegramBalance> => {
    if (!isValidSuiAddress(address)) throw new TelegramBalanceError();
    // Core.getBalance drops the checkpoint headers and defaults an absent total to zero.
    const { headers, response } = await client.stateService.getBalance({ owner: address, coinType: SUI_COIN_TYPE });
    return projectTelegramBalance(headers, response.balance);
  };
}
