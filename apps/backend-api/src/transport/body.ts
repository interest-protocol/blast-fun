import { privateBodyDeadlineMs } from "@blast/core/modules/backend-api/private-body.ts";

import { trackRequestWork } from "@blast/server/lib/request-work.ts";
import { refusal } from "./responses.ts";

/** Route-specific byte and time caps apply even to undeclared/chunked bodies. */
export function boundedPrivateBody(
  request: Request,
  maximum: number,
  outerSignal: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  return readBody(
    request,
    maximum,
    AbortSignal.any([outerSignal, AbortSignal.timeout(privateBodyDeadlineMs(maximum))]),
    "private",
  );
}

export async function readBody(
  request: Request,
  maximum: number,
  signal: AbortSignal,
  kind: "operator" | "private",
): Promise<Uint8Array<ArrayBuffer>> {
  const declared = request.headers.get("content-length");
  const invalidLength = declared && (!/^\d+$/.test(declared) || Number(declared) > maximum);
  const tooLarge = () => refusal(413, "body_too_large");
  if (invalidLength && (kind === "operator" || !request.body)) {
    throw tooLarge();
  }
  if (!request.body) {
    return new Uint8Array();
  }
  const reader = request.body.getReader();
  let cancellation: Promise<void> | undefined;
  const cancel = () => (cancellation ??= reader.cancel(signal.reason).catch(() => {}));
  const abort = () => {
    void cancel();
  };
  const chunks: Uint8Array[] = [];
  let size = 0;
  let complete = false;
  signal.addEventListener("abort", abort, { once: true });
  try {
    if (invalidLength) {
      throw tooLarge();
    }
    for (;;) {
      signal.throwIfAborted();
      const next = await reader.read();
      signal.throwIfAborted();
      if (next.done) {
        complete = true;
        break;
      }
      size += next.value.byteLength;
      if (size > maximum) {
        throw tooLarge();
      }
      chunks.push(next.value);
    }
  } finally {
    signal.removeEventListener("abort", abort);
    if (!complete) {
      const pending = cancel();
      if (kind === "private") {
        await pending;
      } else {
        // Return the operator refusal immediately while its request still owns cleanup.
        void trackRequestWork(pending);
      }
    }
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}
