import { Worker } from "node:worker_threads";
import type { MemeCreatorRecipientInput } from "@interest-protocol/blast-sdk/launchpad/template";

import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import { requestWorkSignal } from "@blast/server/lib/request-work.ts";

/** A bytecode build failure, named so logs and metrics can tell the steps apart. */
class MemeBytecodeError extends Error {
  constructor(name: string, message: string) {
    super(message);
    this.name = name;
  }
}

/**
 * A launch coin's package: the launchpad's `launch_ticket_template`
 * (`meme.move`) with the draft's name, ticker, line, logo, decimals, supply
 * kind, sell burn and creator recipient patched in. The SDK patches the bytecode offline; it runs in a
 * worker thread so a slow WASM build never stalls the request loop.
 */
export type MemeBytecodeInput = Readonly<{
  decimals: number;
  symbol: string;
  name: string;
  description: string;
  iconUrl: string;
  burnable: boolean;
  sellBurnBps: string;
  creatorRecipient: MemeCreatorRecipientInput;
  launchpadOriginalPackageId: string;
  coreOriginalPackageId: string;
}>;

export type MemeTemplate = Readonly<{ bytecode: (input: MemeBytecodeInput) => Promise<string> }>;

const MAX_BYTES = 1024 * 1024;

/** A build takes about half a second of a server’s one processor, so a launch waits for its turn instead of failing. */
const BUILD_WAIT_MS = 10_000;

/** Two offline builds at a time, the others in line; a permit survives cancellation until its worker exits. */
export function createMemeTemplateExecutor(ports: Readonly<{ timeoutMs?: number; waitMs?: number; worker?: (input: MemeBytecodeInput) => Worker }> = {}): MemeTemplate {
  const slots = createSemaphore(2);
  return {
    async bytecode(input) {
      const signal = requestWorkSignal();
      signal?.throwIfAborted();
      const release = await slots.acquire(ports.waitMs ?? BUILD_WAIT_MS, signal).catch(() => {
        signal?.throwIfAborted();
        throw new MemeBytecodeError("MemeBytecodeBusy", "Meme bytecode busy");
      });
      let worker: Worker | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let cancel: (() => void) | undefined;
      try {
        signal?.throwIfAborted();
        timer = setTimeout(() => cancel?.(), ports.timeoutMs ?? 4000);
        worker = ports.worker ? ports.worker(input) : new Worker(new URL("./meme-template-worker.ts", import.meta.url), {
          env: {}, workerData: input, stdout: true, stderr: true,
        });
        worker.stdout.resume();
        worker.stderr.resume();
        const result: unknown = await new Promise((resolve, reject) => {
          cancel = () => reject(new MemeBytecodeError("MemeBytecodeCancelled", "Meme bytecode cancelled"));
          signal?.addEventListener("abort", cancel, { once: true });
          worker!.once("message", resolve);
          worker!.once("error", reject);
          worker!.once("exit", () => reject(new MemeBytecodeError("MemeBytecodeWorkerExited", "Meme bytecode worker exited")));
          if (signal?.aborted) cancel();
        });
        if (typeof result !== "string" || result.length === 0 || result.length > MAX_BYTES) throw new MemeBytecodeError("MemeBytecodeUnavailable", "Meme bytecode unavailable");
        return result;
      } finally {
        clearTimeout(timer);
        if (cancel) signal?.removeEventListener("abort", cancel);
        try { if (worker) await worker.terminate(); }
        finally { release(); }
      }
    },
  };
}

export const launchMemeTemplate: MemeTemplate = createMemeTemplateExecutor();
