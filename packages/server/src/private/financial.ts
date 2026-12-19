import type { ClientAddress } from "@blast/core/lib/web-security/client-address.ts";
import {
  myVestingHistoryRoute,
  myVestingsRoute,
  vestingAttemptRoute,
} from "../modules/vesting/routes.ts";
import { socialBridgeWithdrawRoutes } from "../modules/social/bridge-withdraw/runtime.ts";
import { mayanBridgeOutRoutes } from "../modules/social/mayan-bridge-out/route.ts";
import { promotionRoutes } from "../modules/social/promotions/route.ts";
import { coinNameRoutes } from "../modules/social/coin-names/route.ts";
import { mayanBridgeOutAllowed } from "./mayan-bridge-out.ts";
import type { PrivateHandler, PrivateHandlers } from "./handler.ts";

/** A verified HEAD follows the existing GET business branch; HTTP owns body settlement. */
function headAsGet(handler: (request: Request, client: ClientAddress) => Promise<Response>): PrivateHandler {
  return (request, { client }) =>
    handler(
      request.method === "HEAD"
        ? new Request(request, { method: "GET" })
        : request,
      client,
    );
}

function devBridge(handler: (request: Request, client: ClientAddress) => Promise<Response>): PrivateHandler {
  return (request, context) => mayanBridgeOutAllowed(context.proof)
    ? headAsGet(handler)(request, context)
    : Promise.resolve(new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } }));
}

export const FINANCIAL_HANDLERS = {
  "social.vesting.mine": headAsGet(myVestingsRoute),
  "social.vesting.history": headAsGet(myVestingHistoryRoute),
  "social.vesting.attempt.read": headAsGet(vestingAttemptRoute),
  "social.vesting.attempt.prepare": headAsGet(vestingAttemptRoute),
  "social.bridge.out.recent": devBridge((request, client) => mayanBridgeOutRoutes().recent(request, client)),
  "social.bridge.out.settle": devBridge((request, client) => mayanBridgeOutRoutes().settle(request, client)),
  "social.bridge.out.prepare": devBridge((request, client) => mayanBridgeOutRoutes().prepare(request, client)),
  "social.bridge.withdraw.quote": headAsGet((request, client) =>
    socialBridgeWithdrawRoutes().quote.GET(request, client),
  ),
  "social.bridge.withdraw.create": headAsGet((request, client) =>
    socialBridgeWithdrawRoutes().create.POST(request, client),
  ),
  "social.bridge.withdraw.settle": headAsGet((request, client) =>
    socialBridgeWithdrawRoutes().settle.POST(request, client),
  ),
  "social.promotions.mine": headAsGet((request, client) => promotionRoutes().mine(request, client)),
  "social.promotions.buy": headAsGet((request, client) => promotionRoutes().buy(request, client)),
  "social.promotions.settle": headAsGet((request, client) => promotionRoutes().settle(request, client)),
  "social.coin-names.mine": headAsGet((request, client) => coinNameRoutes().mine(request, client)),
  "social.coin-names.buy": headAsGet((request, client) => coinNameRoutes().buy(request, client)),
  "social.coin-names.settle": headAsGet((request, client) => coinNameRoutes().settle(request, client)),
} satisfies PrivateHandlers;
