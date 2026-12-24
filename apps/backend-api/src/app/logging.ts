import { createStructuredLog } from "@blast/core/lib/logging.ts";

const info = createStructuredLog((line) => process.stdout.write(`${line}\n`));
const error = createStructuredLog((line) => process.stderr.write(`${line}\n`), [], "error");

export function logBackendListening(role: "api" | "hints"): void {
  info("backend.listening", { role });
}

/** One line a minute per hints process: the live socket count against its configured cap. */
export function logLiveSockets(fields: {
  sockets: number;
  addresses: number;
  limit: number;
}): void {
  info("backend.live_sockets", fields);
}

export function logAfterResponseFailure(): void {
  error("backend.after_response_failed");
}
