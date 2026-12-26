import { bcs } from "@mysten/sui/bcs";
import { normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";
import { defineBlastDeployment, launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import { LaunchpadTransactions } from "@interest-protocol/blast-sdk/launchpad";

import type { CurveSponsoredBuild, CurveSponsorRequest } from "@blast/core/modules/launchpad-coin/curve-payment.ts";
import { TRADE_MEME_TYPE, type createTradeFixtureChain } from "../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import { NON_PRODUCTION_MANIFEST } from "../transaction/fixtures.ts";

export const SPONSOR = normalizeSuiAddress("0x123");
export const RESERVATION = "00000000-0000-4000-8000-000000000001";

/** Blast's sponsor on a trade of the fixture curve: the exact trade, its sender, and a gas owner of its own. */
export async function sponsorCurveTrade({ client }: Pick<ReturnType<typeof createTradeFixtureChain>, "client">, trader: string, quoteType: string, request: CurveSponsorRequest): Promise<CurveSponsoredBuild & Readonly<{ bytes: Uint8Array }>> {
  const sdk = new LaunchpadTransactions(launchpadDeployment(defineBlastDeployment(NON_PRODUCTION_MANIFEST)));
  const trade = { launch: { objectId: request.launch_id, initialSharedVersion: "12", mutable: true as const }, memeType: TRADE_MEME_TYPE, quoteType, recipient: trader };
  const tx = request.direction === "buy"
    ? sdk.buy({ ...trade, quoteAmount: BigInt(request.amount), minMemeOut: BigInt(request.min_out), useGasCoin: false })
    : sdk.sell({ ...trade, memeAmount: BigInt(request.amount), minQuoteOut: BigInt(request.min_out) });
  tx.setSender(trader);
  const kind = await tx.build({ client, onlyTransactionKind: true });
  const bytes = sponsoredBytes(kind, trader);
  return { reservation_id: RESERVATION, transaction_bytes: toBase64(bytes), transaction_kind_bytes: toBase64(kind), expires_at_ms: Date.now() + 60_000, bytes };
}

export function sponsoredBytes(kind: Uint8Array, sender: string): Uint8Array {
  return bcs.TransactionData.serialize({ V1: { kind: bcs.TransactionKind.parse(kind), sender, gasData: { owner: SPONSOR, price: 1000, budget: 50000000, payment: [] }, expiration: { None: true } } }).toBytes();
}
