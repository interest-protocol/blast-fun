import type { PrivateRouteContract } from "../private-routes.ts";
import type { RoutePath } from "../route-path.ts";

/**
 * The blastSUI deposit receipt's picture. The contract stores this address in
 * the receipt's on-chain Display, so v1 must keep answering once it ships.
 */
export const LST_RECEIPT_IMAGE_PATH = "/api/v1/lst/receipts/:receipt_id/image" satisfies RoutePath;

export const LST_RECEIPT_PRIVATE_ROUTES: readonly PrivateRouteContract[] = Object.freeze(
  ["GET", "HEAD"].map((method): PrivateRouteContract => ({
    id: "lst.receipt.image",
    method,
    path: LST_RECEIPT_IMAGE_PATH,
    maxBodyBytes: 0,
  })),
);
