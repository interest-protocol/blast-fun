import { createServer, type IncomingMessage } from "node:http";

import { marketCoverage } from "./coverage.ts";
import { createMarketSource, type MarketBatch } from "./source.ts";

const host = "127.0.0.1";
const path = "/internal/telegram/market";

async function dispatch(request: IncomingMessage, receive: ReturnType<typeof createMarketSource>) {
  if (request.url !== path) return 404;
  if (request.method !== "POST") return 405;
  if (request.headersDistinct.authorization?.length !== 1) return 401;

  // Keep the body streaming so the source can authenticate before reading it
  // and enforce its byte limit on both fixed and chunked requests.
  const headers = new Headers({ authorization: request.headers.authorization ?? "" });
  const length = request.headers["content-length"];
  if (length !== undefined) headers.set("content-length", length);
  // Returning early on a chunked overrun must leave the socket alive for the 413.
  const chunks = request.iterator({ destroyOnReturn: false });
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const chunk = await chunks.next();
        if (chunk.done) controller.close();
        else controller.enqueue(chunk.value);
      },
      async cancel() {
        await chunks.return?.();
      },
    },
    { highWaterMark: 0 },
  );
  const init: RequestInit & { duplex: "half" } = {
    method: "POST",
    headers,
    duplex: "half",
    body,
  };
  return (await receive(new Request("http://" + host + path, init))).status;
}

export async function startListener(
  env: Readonly<Record<string, string | undefined>>,
  baseUrl: string,
  accept: (batch: MarketBatch) => Promise<void>,
): Promise<() => Promise<void>> {
  const port = env.BLAST_TELEGRAM_MARKET_PORT;
  const token = env.BLAST_TELEGRAM_MARKET_TOKEN;
  const signingKey = env.BLAST_TELEGRAM_MARKET_SIGNING_KEY;
  if (port === undefined && token === undefined && signingKey === undefined) return async () => {};
  if (
    !port ||
    !/^[1-9]\d{0,4}$/.test(port) ||
    Number(port) > 65535 ||
    !token ||
    !/^[!-~]{1,4096}$/.test(token) ||
    !signingKey
  ) {
    throw new Error("Invalid market listener configuration");
  }
  const coverage = marketCoverage(accept);
  const receive = createMarketSource({ token, signingKey, baseUrl, accept: coverage.commit });
  // The writer can time out and close its socket before projection or
  // storage settles. Draining sockets alone would release the pool too soon.
  const pending = new Set<Promise<void>>();
  const server = createServer(
    {
      maxHeaderSize: 8192,
      headersTimeout: 1500,
      requestTimeout: 3000,
      connectionsCheckingInterval: 500,
      keepAliveTimeout: 2000,
    },
    (request, response) => {
      const task = dispatch(request, receive)
        .catch(() => 500)
        .then((status) => {
          if (response.destroyed) return;
          if (!request.complete) response.setHeader("connection", "close");
          response.writeHead(status, { "cache-control": "no-store", "content-length": "0" });
          response.end();
        });
      pending.add(task);
      const done = () => pending.delete(task);
      void task.then(done, done);
    },
  );
  server.maxConnections = 8;
  server.setTimeout(4000);
  await new Promise<void>((resolve, reject) => {
    server.once("error", () => reject(new Error("Market listener unavailable")));
    server.listen({ host, port: Number(port), exclusive: true }, resolve);
  });
  const timer = setInterval(coverage.report, 60_000);
  timer.unref();
  let closing: Promise<void> | undefined;
  return () =>
    (closing ??= new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeIdleConnections();
    }).then(async () => {
      await Promise.allSettled(pending);
      clearInterval(timer);
      coverage.report();
    }));
}
