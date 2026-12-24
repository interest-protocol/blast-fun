import type { Access, TrialStore } from "../trial-store.ts";
import type { AgentClient } from "../agent-client.ts";
import type { TelegramLink as Link } from "../store.ts";
import type { ManualStore } from "../manual-store.ts";
import type { BotReply } from "../bot.ts";
import { button, home, intro, menu, unavailable } from "./cards.ts";

function paused(access: Access) {
  return access.plan === "trial" ? access.remaining < 4096 : access.remaining < 0.001;
}

export function membership(access: Access, ready: boolean): BotReply {
  if (access.plan === "invite")
    return {
      text: "Blast AI is invite-only. Share your Telegram ID with the person who invited you, then try /status.",
    };
  if (access.plan === "budget")
    return {
      text: "Your trial budget is fully used or reserved. Check /status later for pending requests. No automatic charge.",
    };
  if (access.plan === "eligible")
    return ready
      ? {
          text: "Blast AI · 3 days free\nHaiku 5.5 · Up to 100,000 input and output tokens over 72 hours. Up to $10 per person including funding fees. No automatic charge.\n\nYour messages may be processed by an external model. Never send keys or seed phrases.",
          buttons: [[button("Start 3-day trial", "trial")]],
        }
      : unavailable;
  if (paused(access)) {
    const balance =
      access.plan === "paid"
        ? "$" +
          access.remaining.toFixed(6) +
          " available · $" +
          (access.heldUsd ?? 0).toFixed(2) +
          " held. A request requires $0.001 available.\n"
        : "";
    const tokens =
      access.plan === "trial"
        ? access.remaining + " tokens left. A request requires 4,096 available.\n"
        : "";
    return {
      text:
        "AI access paused. " +
        balance +
        tokens +
        "No automatic charge. Paid checkout isn’t available in this pilot.\n/alerts off · Stop alerts\n/disconnect · Remove access",
    };
  }
  const paid = access.plan === "paid";
  const model = access.model === "deepseek" ? "DeepSeek V4.1 Flash 1017" : "Haiku 5.5";
  const spend = paid
    ? "$" +
      access.remaining.toFixed(6) +
      " available · $" +
      (access.heldUsd ?? 0).toFixed(2) +
      " held\nBilled at OpenRouter cost."
    : access.remaining.toLocaleString("en-US") + " tokens left";
  return {
    text:
      "Blast AI · " +
      (paid ? "Prepaid" : "Trial") +
      " · " +
      model +
      "\n" +
      spend +
      (access.untilMs
        ? "\nEnds " + new Date(access.untilMs).toISOString().slice(0, 16).replace("T", " ") + " UTC"
        : "") +
      "\n\n" +
      intro,
    buttons: paid
      ? [[button("Use Haiku", "model:haiku"), button("Use DeepSeek", "model:deepseek")], ...menu]
      : menu,
  };
}

type Settings = {
  access: TrialStore;
  agent?: Pick<AgentClient, "ready">;
  alerts: ManualStore["alerts"];
  assistant: boolean;
  remember(grant: string, launch: string | null): Promise<boolean>;
};

export function createSettings({ access, agent, alerts, assistant, remember }: Settings) {
  async function startTrial(link: Link): Promise<BotReply> {
    const current = await access.status(link);
    if (current.plan !== "eligible") return membership(current, !!assistant);
    if (!assistant || (agent && !(await agent.ready().catch(() => false)))) return unavailable;
    return membership(await access.activate(link), true);
  }

  async function controls(link: Link, text: string, callback: boolean): Promise<BotReply | null> {
    if ((callback && text === "mute") || (!callback && text === "/alerts off")) {
      const enabled = await alerts(link, false);
      return { text: enabled ? "Couldn’t stop alerts. Try again." : "Launch alerts off." };
    }
    if (callback && text === "trial") return startTrial(link);
    if (!callback && text === "/forget") {
      const cleared = await remember(link.grantId, null);
      return {
        text: cleared
          ? "Conversation and last coin cleared."
          : "Couldn’t clear your last coin. Try again.",
      };
    }
    return null;
  }

  return async function settings(
    link: Link,
    text: string,
    callback: boolean,
  ): Promise<BotReply | null> {
    const control = await controls(link, text, callback);
    if (control) return control;
    const plan = await access.status(link);
    if (callback && plan.plan === "paid" && (text === "model:haiku" || text === "model:deepseek")) {
      return membership(
        await access.choose(link, text === "model:haiku" ? "haiku" : "deepseek"),
        !!assistant,
      );
    }
    if (
      text === "/start" ||
      text === "/status" ||
      (callback && text === "status") ||
      paused(plan)
    ) {
      const card = membership(plan, !!assistant);
      return { ...card, text: card.text + "\nTelegram ID " + link.telegramId };
    }
    if (callback && text === "notify") {
      const enabled = await alerts(link, true);
      return {
        text: enabled
          ? "Launch alerts on. I’ll flag new live Blast launches paired with SUI."
          : "Couldn’t start alerts.",
        buttons: [[button("Stop alerts", "mute")], home],
      };
    }
    return null;
  };
}
