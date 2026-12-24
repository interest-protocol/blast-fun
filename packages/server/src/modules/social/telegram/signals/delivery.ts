import type { PaperResult } from "./paper.ts";
import { waitsForPrice } from "./schema.ts";
import type { BotReply } from "../bot.ts";
import { button, encode } from "../chat/cards.ts";
import type { TrialStore } from "../trial-store.ts";
import { padName } from "./guide-input.ts";
import type { SignalJob, SignalStore } from "./types.ts";

type Tools = {
  store: Pick<SignalStore, "claim" | "current" | "defer" | "finish">;
  access: Pick<TrialStore, "deliveryAccess">;
  paper: (job: SignalJob) => Promise<PaperResult>;
  send: (id: string, text: string, buttons?: BotReply["buttons"]) => Promise<void>;
};

function card({ event, rule }: SignalJob, summary: string): BotReply {
  const buttons = [];
  if (event?.venue === "blast") {
    const key = encode(event.launchId);
    const actions = [button("View coin", "coin:" + key)];
    if (
      rule.action.kind === "notify" &&
      ["open", "buy", "sell"].includes(event.kind) &&
      Math.abs(Date.now() - event.at) <= 30_000
    )
      actions.push(button("Preview paper buy", "t:buy:" + key));
    buttons.push(actions);
  }
  if (rule.action.kind === "notify") {
    buttons.push([button("Manage", "g:view:" + rule.id), button("Pause", "g:pause:" + rule.id)]);
  }
  buttons.push([button("Watchlist", "g:list")]);
  const evidence = event
    ? [
        "Checkpoint " + event.checkpoint + " · " + new Date(event.at).toISOString(),
        event.id,
        event.launchId,
        event.wallet && "Wallet " + event.wallet,
      ]
    : [];
  return { text: [summary, ...evidence].filter(Boolean).join("\n"), buttons };
}

export function createDelivery({ store, access, paper, send }: Tools) {
  async function summarize(job: SignalJob) {
    const { rule, event } = job;
    const name = event ? padName[event.venue] + " · " + event.symbol : rule.scope.symbol;
    const reason = job.tick === 1 ? job.reason : "Scheduled follow-up";
    const outcome =
      rule.action.kind === "notify"
        ? null
        : Date.now() - job.dueAt > 30000
          ? {
              text: "Simulation skipped · missed scheduled time",
              skipped: true,
            }
          : await paper(job).catch(() => ({
              text: "Simulation skipped · quote unavailable",
              skipped: true,
            }));
    const retry = !!outcome?.skipped && !!event && job.tick === 1 && waitsForPrice(rule);
    const summary = [name, reason, outcome?.text, retry && "Waiting for another qualifying quote."]
      .filter(Boolean)
      .join("\n");
    return { summary, retry };
  }
  async function ready(job: SignalJob) {
    const state = await access.deliveryAccess(job.link);
    if (state === "ready") return true;
    if (state === "held") await store.defer(job);
    else await store.finish(job, "Skipped · access expired");
    return false;
  }
  async function deliver(job: SignalJob, signal?: AbortSignal) {
    const { link, rule, event } = job;
    if (signal?.aborted || !(await store.current(job)) || !(await ready(job))) return;
    const { summary, retry } = await summarize(job);
    // Obtaining a paper quote can take long enough for a new reservation.
    if (rule.action.kind !== "notify" && !(await ready(job))) return;
    // Record before sending. Telegram offers no idempotency key on sendMessage.
    if (signal?.aborted || !(await store.finish(job, summary, retry))) return;
    if (retry) return;
    if (event && rule.action.kind === "notify" && Date.now() - event.at > 300000) return;
    // The receipt is already committed. A hold that started afterward
    // must not suppress a delivery authorized before that hold.
    if ((await access.deliveryAccess(link)) === "denied" || signal?.aborted) return;
    const { text, buttons } = card(job, summary);
    await send(link.telegramId, text, buttons);
  }

  async function drain(signal?: AbortSignal) {
    const jobs = await store.claim(16);
    await Promise.all(
      jobs.map((job) =>
        deliver(job, signal).catch(() => console.error("telegram_signal_delivery_failed")),
      ),
    );
  }
  function start(signal: AbortSignal) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopping = false;
    let running: Promise<void>;
    function tick() {
      if (stopping || signal.aborted) return;
      running = drain(signal)
        .catch(() => console.error("telegram_signal_claim_failed"))
        .finally(() => {
          if (!stopping && !signal.aborted) timer = setTimeout(tick, 1000);
        });
    }
    tick();
    return async () => {
      stopping = true;
      clearTimeout(timer);
      await running;
    };
  }
  return { start, drain };
}
