import { LRUCache } from "lru-cache";
import { match, P } from "ts-pattern";

import type { AgentClient } from "./agent-client.ts";
import type { createAssistant } from "./assistant.ts";
import type { TelegramBalance } from "./balance.ts";
import { balanceText, type BotReply, type ManualRequest } from "./bot.ts";
import type { createLaunchCatalog } from "./catalog.ts";
import { button, choices, home, intro, menu } from "./chat/cards.ts";
import { shortcut } from "./chat/commands.ts";
import { isDiscussion, publicEvidence } from "./chat/evidence.ts";
import { comparison, createMarketCards } from "./chat/market.ts";
import { spotRequest, spotCard } from "./chat/spot.ts";
import { createSettings, membership } from "./chat/membership.ts";
import type { ManualStore } from "./manual-store.ts";
import type { createBlastMarket } from "./market.ts";
import type { TelegramLink } from "./store.ts";
import type { TrialStore } from "./trial-store.ts";
import { createVenues } from "./venues/index.ts";

type Request = ManualRequest & { link: TelegramLink };
type Assistant = NonNullable<ReturnType<typeof createAssistant>>;
type Intent = Awaited<ReturnType<Assistant>>;

type Tools = {
  access: TrialStore;
  agent?: AgentClient;
  alerts: ManualStore["alerts"];
  catalog: ReturnType<typeof createLaunchCatalog>;
  market: ReturnType<typeof createBlastMarket>;
  assistant: Assistant | null;
  balance(address: string): Promise<TelegramBalance>;
  routines?: (request: ManualRequest) => Promise<BotReply | null>;
  wallet?: (link: TelegramLink) => Promise<BotReply>;
  env?: Readonly<Record<string, string | undefined>>;
};

export function createDesk(tools: Tools) {
  const { access, assistant, agent, alerts } = tools;
  const venues = createVenues(tools);
  const focus = conversationFocus(agent);
  const settings = createSettings({
    access,
    alerts,
    agent,
    assistant: !!assistant,
    remember: focus.save,
  });
  const marketCard = createMarketCards(venues, focus.save);

  return async function receive(request: ManualRequest): Promise<BotReply> {
    const { link, sender } = request;
    if (!link || link.telegramId !== sender) {
      return {
        text: "Sign in on Blast and connect Telegram first.\nYour Telegram ID is " + sender + ".",
      };
    }
    const turn = { ...request, link, text: request.text.trim() };
    return (await controls(turn)) ?? (await respond(turn));
  };

  async function controls(turn: Request) {
    const { link, callback, text } = turn;
    if (text === (callback ? "balance" : "/balance")) return balance(link);
    if (tools.wallet && (callback ? text === "wallet" : /^\/(?:wallet|deposit)$/.test(text)))
      return tools.wallet(link);
    // Routine cancellation and inspection stay accessible after expiry. Writes verify access again.
    const routine = await tools.routines?.(turn);
    return routine ?? settings(link, text, callback);
  }

  async function respond(turn: Request): Promise<BotReply> {
    const spot = !turn.callback && spotRequest(turn.text);
    if (spot) {
      // Never resolve "buy it" against a different, previously selected launch.
      if (!(await focus.save(turn.link.grantId, null)))
        return { text: "Couldn’t reset the previous selection. Try /forget." };
      return spotCard(venues, spot);
    }
    const compare = comparison(turn);
    if (compare) return marketCard(compare, turn.link.grantId);
    const intent = shortcut(turn.text, turn.callback) ?? (await interpret(turn));
    return render(intent, turn.link);
  }

  async function interpret({ link, text, messageId, draft }: Request): Promise<Intent> {
    if (!assistant)
      return {
        kind: "clarify",
        question: "AI unavailable. Your balance and disconnect controls still work.",
      };
    return assistant(text, {
      grantId: link.grantId,
      messageId,
      draft,
      lastCoin: focus.get(link.grantId),
      explain:
        agent && isDiscussion(text)
          ? () => publicEvidence(venues, text, focus.get(link.grantId))
          : undefined,
      meter: {
        reserve: () => access.reserve(link),
        settle: access.settle,
        release: access.release,
      },
    });
  }

  async function render(intent: Intent, link: TelegramLink): Promise<BotReply> {
    return match(intent)
      .with({ kind: "answer" }, ({ text }) => ({ text }))
      .with({ kind: "clarify" }, ({ question }) => ({ text: question, buttons: [home] }))
      .with({ kind: "help" }, () => ({
        text:
          intro +
          "\n/coin CAT\n/quote WAL 1\n/compare CAT 1\n/alerts\n/watch CAT\n/watchlist\n/history\n/stopbuys\n/routines\n/forget",
        buttons: menu,
      }))
      .with({ kind: "status" }, async () => membership(await access.status(link), !!assistant))
      .with({ kind: "orders" }, () => ({
        text: "Preview only. This chat cannot place orders.",
        buttons: [home],
      }))
      .with({ kind: "balance" }, () => balance(link))
      .with({ kind: "alerts" }, async () => alertCard(await alerts(link)))
      .with({ kind: "launches" }, async () =>
        choices("Latest on Blast · Live SUI pairs\nChoose a launch.", await venues.latest()),
      )
      .with({ kind: P.union("coin", "buy", "sell") }, (action) => marketCard(action, link.grantId))
      .exhaustive();
  }

  async function balance(link: TelegramLink) {
    return { text: balanceText(await tools.balance(link.address)), buttons: [home] };
  }
}

function alertCard(on: boolean): BotReply {
  return {
    text:
      "New live Blast launches · " +
      (on ? "On" : "Off") +
      "\nSUI pairs only. Best effort while your plan is active.",
    buttons: [
      [button("Custom launchpad signals", "g:launch")],
      [on ? button("Stop alerts", "mute") : button("Notify me", "notify")],
      home,
    ],
  };
}

function conversationFocus(agent?: AgentClient) {
  const memory = new LRUCache<string, string>({ max: 2000, ttl: 300000 });
  return {
    get: (grant: string) => memory.get(grant) ?? null,
    async save(grant: string, id: string | null) {
      if (agent && !(await agent.focus(grant, id).catch(() => false))) {
        memory.delete(grant);
        return false;
      }
      if (id) memory.set(grant, id);
      else memory.delete(grant);
      return true;
    },
  };
}
