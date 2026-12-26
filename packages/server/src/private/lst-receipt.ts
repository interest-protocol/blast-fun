import { lstReceiptImageRoute } from "../modules/lst-receipts/runtime.ts";
import type { PrivateHandlers } from "./handler.ts";

export const LST_RECEIPT_HANDLERS = {
  "lst.receipt.image": (request, { client }) => lstReceiptImageRoute()(request, client),
} satisfies PrivateHandlers;
