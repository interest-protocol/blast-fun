import { SuiGrpcClient } from "@mysten/sui/grpc";
import { unstable_cache } from "next/cache";

import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { SUI_MAINNET_GRPC_URL } from "@blast/core/lib/sui-mainnet.ts";

const client = new SuiGrpcClient({ network: "mainnet", baseUrl: SUI_MAINNET_GRPC_URL });

// Cap ownership is public Sui data. All viewers of a coin share this read.
const ownerOf = unstable_cache(async (capId: string) => {
  const { objects } = await client.core.getObjects({ objectIds: [capId], signal: AbortSignal.timeout(3_000) });
  const cap = objects[0];
  if (!cap || cap instanceof Error || !cap.type.includes("::creator_authority::CurveFeeCap<")) return null;
  return cap.owner.$kind === "AddressOwner" ? cap.owner.AddressOwner : null;
}, ["curve-fee-cap-owner"], { revalidate: 5 });

export async function GET(_request: Request, { params }: Readonly<{ params: Promise<{ capId: string }> }>) {
  const { capId } = await params;
  if (!SUI_OBJECT_ID_PATTERN.test(capId)) return Response.json({ owner: null }, { status: 400 });
  try {
    const owner = await ownerOf(capId);
    return Response.json({ owner }, { headers: { "Cache-Control": "public, max-age=0, s-maxage=5" } });
  } catch {
    return Response.json({ owner: null }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
