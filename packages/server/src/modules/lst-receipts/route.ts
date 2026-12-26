import { publicErrorResponse } from "@blast/core/lib/http-errors.ts";
import type { ClientAddress } from "@blast/core/lib/web-security/client-address.ts";
import { LST_RECEIPT_IMAGE_PATH } from "@blast/core/modules/backend-api/private/lst-receipt-contracts.ts";
import { routeSegments } from "@blast/core/modules/backend-api/route-path.ts";
import { withRouteLimits } from "@blast/core/modules/web-security/route-limits.ts";
import { receiptSvg, type ReceiptPicture } from "./svg.ts";

export type DepositReceipt = Readonly<{ principalSui: bigint; activationEpoch: bigint }>;
export type EpochClock = Readonly<{ epoch: bigint; startedAtMs: number; durationMs: number; safeMode: boolean }>;

export type LstReceiptDependencies = Readonly<{
  /** The live receipt, or null when none has this id: never made, claimed or cancelled. */
  receipt: (receiptId: string) => Promise<DepositReceipt | null>;
  epoch: () => Promise<EpochClock>;
  limit?: typeof withRouteLimits;
  now?: () => number;
}>;

const RECEIPT_ID = /^0x[0-9a-f]{64}$/i;
/** A stored countdown would start late by its age in the cache, so only a finished wait is kept. */
const READY_CACHE_CONTROL = "public, max-age=60, s-maxage=60";
const NO_STORE = { "Cache-Control": "no-store" };

export function receiptPicture(receipt: DepositReceipt, clock: EpochClock, nowMs: number): ReceiptPicture {
  const principalMist = receipt.principalSui;
  const epochsLeft = Number(receipt.activationEpoch - clock.epoch);
  if (epochsLeft <= 0) {
    // Safe mode starts an epoch without new validator rates, and a claim needs them.
    return { state: clock.safeMode ? "opening" : "ready", principalMist };
  }

  const opensAtMs = clock.startedAtMs + epochsLeft * clock.durationMs;
  const secondsLeft = Math.floor((opensAtMs - nowMs) / 1_000);
  if (secondsLeft <= 0) return { state: "opening", principalMist };
  return { state: "waiting", principalMist, opensAtMs, secondsLeft, waitSeconds: Math.ceil((epochsLeft * clock.durationMs) / 1_000) };
}

/**
 * `GET /api/v1/lst/receipts/{receipt_id}/image`: a blastSUI deposit receipt's
 * live picture, for wallets and explorers. Public, limited per client address.
 */
export function createLstReceiptImageRoute(dependencies: LstReceiptDependencies) {
  const { receipt, epoch, limit = withRouteLimits, now = Date.now } = dependencies;
  return (request: Request, client: ClientAddress): Promise<Response> =>
    limit(client, ["lst_receipt_image"], async () => {
      const id = routeSegments(LST_RECEIPT_IMAGE_PATH, new URL(request.url).pathname)?.receipt_id ?? "";
      if (!RECEIPT_ID.test(id)) {
        return publicErrorResponse("invalid_parameter", "The receipt id is not valid.", 400, { headers: NO_STORE });
      }

      let picture: ReceiptPicture;
      try {
        const found = await receipt(id.toLowerCase());
        if (!found) return publicErrorResponse("not_found", "Not found.", 404, { headers: NO_STORE });
        picture = receiptPicture(found, await epoch(), now());
      } catch (cause) {
        return publicErrorResponse("service_unavailable", "The service is temporarily unavailable.", 503, {
          cause,
          route: "lst.receipt.image",
          headers: { ...NO_STORE, "Retry-After": "5" },
        });
      }

      return new Response(receiptSvg(picture), {
        headers: {
          "Cache-Control": picture.state === "ready" ? READY_CACHE_CONTROL : NO_STORE["Cache-Control"],
          "Content-Type": "image/svg+xml; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
        },
      });
    });
}
