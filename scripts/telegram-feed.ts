// Independent Sui observer. --check never reads deployment settings or starts a relay.
import { SUI_MAINNET_GRPC_URL } from "@blast/core/lib/sui-mainnet.ts";
import { mainnetNodeUrl } from "@blast/core/modules/presale/deployment/node.ts";
import { loopbackRelay, runFeed } from "@blast/server/modules/social/telegram/signals/feed.ts";
import { observe } from "@blast/server/modules/social/telegram/signals/source-codec.ts";

async function check(signal: AbortSignal) {
  const done = new AbortController();
  const abort = AbortSignal.any([signal, done.signal, AbortSignal.timeout(12000)]);
  let previous = 0;
  let frames = 0;
  let events = 0;
  await runFeed(
    SUI_MAINNET_GRPC_URL,
    abort,
    async (frame) => {
      if (!frame.complete) throw new Error("Incomplete frame");
      const cp = Number(frame.checkpoint);
      if (cp !== previous + 1) {
        frames = 0;
        events = 0;
      }
      for (const tx of frame.transactions) {
        for (const row of tx.events) if (observe(row)) events++;
      }
      previous = cp;
      frames++;
      if (frames === 3) done.abort();
    },
    () => {},
  );
  if (!done.signal.aborted) throw new Error("Public feed unavailable");
  console.info(
    JSON.stringify({
      event: "telegram_feed_checked",
      first: previous - 2,
      last: previous,
      frames,
      events,
    }),
  );
}

async function relay(signal: AbortSignal) {
  const baseUrl = mainnetNodeUrl(process.env);
  if (!baseUrl) throw new Error("Invalid Sui source");
  const deliver = loopbackRelay(process.env);
  let rotations = 0;
  let last = 0;
  let lastLog = 0;
  await runFeed(
    baseUrl,
    signal,
    async (frame, abort) => {
      await deliver(frame, abort);
      const checkpoint = Number(frame.checkpoint);
      const gap = last > 0 && checkpoint !== last + 1;
      last = checkpoint;
      if (gap || !frame.complete || Date.now() - lastLog >= 30000) {
        lastLog = Date.now();
        console.info(
          JSON.stringify({ event: "telegram_feed_accepted", checkpoint, gap, rotations }),
        );
      }
    },
    () => {
      rotations++;
      if (!lastLog || Date.now() - lastLog > 35000) {
        lastLog = Date.now();
        console.warn("telegram_feed_reconnecting");
      }
    },
  );
}

const controller = new AbortController();
const stop = () => controller.abort();
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
try {
  const args = process.argv.slice(2);
  if (args.length > 1) throw new Error("Invalid arguments");
  if (args[0] === "--relay") await relay(controller.signal);
  else if (!args.length || args[0] === "--check") await check(controller.signal);
  else throw new Error("Invalid mode");
} catch {
  if (!controller.signal.aborted) {
    console.error("telegram_feed_unavailable");
    process.exitCode = 1;
  }
} finally {
  process.off("SIGINT", stop);
  process.off("SIGTERM", stop);
}
