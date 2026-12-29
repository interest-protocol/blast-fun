import type { PrivateRouteContract } from "../private-routes.ts";

export const ORDER_RECORD_PRIVATE_ROUTES: readonly PrivateRouteContract[] = Object.freeze([
  { id: "orders.record", method: "POST", path: "/api/launchpad/order-records", maxBodyBytes: 4096 },
]);
