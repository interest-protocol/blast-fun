import assert from "node:assert/strict";
import { launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import { launchBcs, launchId, launchpadEventBcs } from "@interest-protocol/blast-sdk/launchpad";
import { GrpcTypes } from "@mysten/sui/grpc";
import { toBase58 } from "@mysten/sui/utils";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { signedBody } from "@blast/server/modules/social/telegram/signals/feed-frame.ts";
import { mainnet } from "@blast/server/modules/social/telegram/signals/source-codec.ts";
import { createMarketSource } from "@blast/server/modules/social/telegram/signals/source.ts";
import {
  createTradeFixtureChain,
  TRADE_LAUNCH_ID,
  TRADE_MEME_TYPE,
} from "../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";

const baseUrl = "https://node.invalid";
const id = launchId(launchpadDeployment(mainnet), TRADE_MEME_TYPE);
const origin = mainnet.packages.launchpad.originalPackageId;

function chunk(flag, bytes) {
  const header = Buffer.alloc(5);
  header[0] = flag;
  header.writeUInt32BE(bytes.length, 1);
  return Buffer.concat([header, bytes]);
}

// Serve actual launch BCS to both event hydration and the Blast quote reader.
// No request leaves this process, including unexpected RPCs or model calls.
export async function mockBlast(t) {
  const chain = createTradeFixtureChain();
  const { object } = await chain.client.core.getObject({
    objectId: TRADE_LAUNCH_ID,
    include: { content: true },
  });
  const state = launchBcs.parse(object.content);
  state.id.id.bytes = id;
  state.public_start_ms = BigInt(Date.now());
  const bytes = GrpcTypes.GetObjectResponse.toBinary({
    object: {
      objectId: id,
      objectType: object.type.replace(/^0x[^:]+/, origin),
      contents: { value: launchBcs.serialize(state).toBytes() },
      owner: { kind: GrpcTypes.Owner_OwnerKind.SHARED, version: 4n },
    },
  });
  const body = Buffer.concat([chunk(0, bytes), chunk(128, Buffer.from("grpc-status: 0\r\n"))]);
  const transport = t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(url.origin, baseUrl);
    assert.ok(url.pathname.endsWith("/GetObject"));
    return new Response(body.toString("base64"), {
      headers: {
        "content-type": "application/grpc-web-text+proto",
        "x-sui-chain-id": mainnet.chainIdentifier,
        "x-sui-checkpoint-height": "103",
        "x-sui-timestamp": new Date().toISOString(),
      },
    });
  });
  return { id, baseUrl, state, transport };
}

function created(state) {
  return {
    ticket_id: "0x" + "4".repeat(64),
    venue: state.venue,
    lp_fee_split: state.lp_fee_split,
    virtual_quote: state.virtual_quote,
    graduation_target: state.graduation_target,
    quote_fee_bps: state.quote_fee_bps,
    meme_fee_bps: state.meme_fee_bps,
    allocation_plan: state.allocation_plan,
    opening_round_ms: state.opening_round_ms,
    creation_fee: 1_000_000_000n,
    partner_id: null,
  };
}

export function marketFeed({ state }, accept) {
  const token = "fixture";
  const signingKey = "a".repeat(64);
  const receive = createMarketSource({ baseUrl, token, signingKey, accept });
  function signed(height, transactions) {
    const data = {
      version: 2,
      kind: "market",
      chain: mainnet.chainIdentifier,
      checkpoint: String(height),
      timestampMs: Date.now() + 100,
      complete: true,
      transactions,
    };
    return new Request("https://relay.invalid", {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      body: signedBody(data, signingKey),
    });
  }
  function frame(height, name, fields) {
    const event = {
      index: 0,
      venue: "blast",
      sender: "0x" + "9".repeat(64),
      type: origin + "::events::" + name + "<" + TRADE_MEME_TYPE + "," + SUI_COIN_TYPE + ">",
      bcs: launchpadEventBcs[name].serialize({ launch_id: id, ...fields }).toBase64(),
    };
    const digest = toBase58(new Uint8Array(32).fill(height));
    return signed(height, [{ position: 0, digest, events: [event] }]);
  }
  return {
    receive,
    creation: frame(101, "LaunchCreated", created(state)),
    opening: frame(102, "LaunchShared", { public_start_ms: state.public_start_ms }),
    next: signed(103, []),
  };
}
