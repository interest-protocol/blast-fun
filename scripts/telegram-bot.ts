// Run from the repository root with node scripts/telegram-bot.ts. Use a dedicated
// bot and the same database and client ID as the API. Never take over a webhook.
import { concurrencyFromEnvironment } from "@blast/server/lib/concurrency.ts";
import { createSignals } from "@blast/server/modules/social/telegram/signals/index.ts";
import { createSignalStore } from "@blast/server/modules/social/telegram/signals/storage.ts";
import { createRoutines } from "@blast/server/modules/social/telegram/routines/index.ts";
import {
  createBotWalletReader,
  walletReply,
} from "@blast/server/modules/social/telegram/wallet/index.ts";
import { createWalletProjectionReader } from "@blast/server/modules/social/telegram/wallet/projection.ts";
import {
  createWalletRefresh,
  paperWallet,
} from "@blast/server/modules/social/telegram/wallet/refresh.ts";
import { createTradeGuide } from "@blast/server/modules/social/telegram/trades/guide.ts";
import { startSettlement } from "@blast/server/modules/social/telegram/trades/settlement.ts";
import { createReceipts } from "@blast/server/modules/social/telegram/trades/receipts.ts";
import { withScanner } from "@blast/server/modules/social/telegram/scanner/index.ts";
import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { mainnetNodeUrl } from "@blast/core/modules/presale/deployment/node.ts";
import { createListedCoins, startListedCoins } from "@blast/core/modules/social/coins/listed-coins.ts";
import { createTelegramBalanceReader } from "@blast/server/modules/social/telegram/balance.ts";
import {
  createTelegramHandler,
  telegramTransport,
} from "@blast/server/modules/social/telegram/bot.ts";
import { telegramBotToken, telegramConfig } from "@blast/server/modules/social/telegram/config.ts";
import { createTelegramStore } from "@blast/server/modules/social/telegram/store.ts";

import { runWorkerProcess } from "../apps/workers/src/lib/worker-process.ts";
import { createAgentClient } from "@blast/server/modules/social/telegram/agent-client.ts";
import { startLaunchAlerts } from "@blast/server/modules/social/telegram/alerts.ts";
import { createAssistant } from "@blast/server/modules/social/telegram/assistant.ts";
import { createLaunchCatalog } from "@blast/server/modules/social/telegram/catalog.ts";
import { createDesk } from "@blast/server/modules/social/telegram/desk.ts";
import { createManualStore } from "@blast/server/modules/social/telegram/manual-store.ts";
import { createBlastMarket } from "@blast/server/modules/social/telegram/market.ts";
import {
  createTrialStore,
  trialInvites,
} from "@blast/server/modules/social/telegram/trial-store.ts";

export async function runTelegram(signal: AbortSignal, agent = createAgentClient(process.env)) {
  const config = telegramConfig(process.env);
  const token = telegramBotToken(process.env);
  const baseUrl = mainnetNodeUrl(process.env);
  if (!config || !token || !baseUrl) {
    console.error("telegram_bot_not_configured");
    process.exitCode = 1;
    return;
  }
  const concurrency = concurrencyFromEnvironment(process.env, "BLAST_TELEGRAM_CONCURRENCY", 20, 50);
  const bot = telegramTransport(token, signal);
  await bot.check(config);
  const pool = primaryPool();
  // Private messages do not wait for the list; a quote answers once it is here.
  const coins = startListedCoins(
    createListedCoins({
      database: () => autocommitReader(pool, "social", { label: "telegram.listed_coins" }),
    }),
  );
  try {
    const store = createTelegramStore(pool, config.clientId, agent);
    const balance = createTelegramBalanceReader(baseUrl);
    const access = createTrialStore(
      pool,
      config.clientId,
      trialInvites(process.env.BLAST_TELEGRAM_TRIAL_IDS),
    );
    const subscriptions = createManualStore(pool, config.clientId);
    const receipts =
      process.env.BLAST_TELEGRAM_RECEIPTS === "true"
        ? createReceipts(pool, config.clientId, bot.send)
        : undefined;
    const catalog = createLaunchCatalog("https://graphql.mainnet.sui.io/graphql");
    const assistant = agent ? createAssistant(process.env, fetch, agent) : null;
    const market = createBlastMarket(baseUrl);
    const projection =
      process.env.BLAST_TELEGRAM_AI_WALLET === "true"
        ? createWalletProjectionReader(pool, config.clientId)
        : undefined;
    const wallet = projection && createBotWalletReader(projection, balance);
    const refresh =
      projection && process.env.BLAST_TELEGRAM_WALLET_REFRESH === "true"
        ? createWalletRefresh(pool, config.clientId).request
        : undefined;
    const trade = createTradeGuide({
      store: subscriptions,
      market,
      access,
      wallet: projection && paperWallet(projection, refresh),
    });
    const routines = createRoutines(pool, config.clientId, {
      access,
      catalog,
      market,
      send: bot.send,
    });
    const signals = createSignals({
      env: process.env,
      store: createSignalStore(pool, config.clientId),
      access,
      catalog,
      market,
      send: bot.send,
    });
    const desk = createDesk({
      env: process.env,
      routines: async (turn) =>
        (await trade(turn)) ?? (await signals.handle(turn)) ?? routines.handle(turn),
      wallet: (link) => walletReply(wallet, link),
      access,
      agent,
      alerts: subscriptions.alerts,
      balance,
      catalog,
      assistant,
      market,
    });
    const handle = createTelegramHandler({
      store,
      balance,
      manual: desk,
      receipts: receipts?.history,
      botId: config.clientId,
      answerCallbackQuery: bot.answerCallbackQuery,
      send: bot.send,
      sendMessageDraft: bot.sendMessageDraft,
      onDeliveryError: () => console.error("telegram_reply_failed"),
    });
    if (process.env.BLAST_TELEGRAM_CONFIGURE_COMMANDS === "true") await bot.configureCommands();
    const stopSignals = await signals.start(signal, baseUrl);
    const stopAlerts = startLaunchAlerts({
      catalog,
      signal,
      send: bot.send,
      claimLaunch: agent?.launch,
      access: { deliveryAccess: access.deliveryAccess },
      store: { subscribers: subscriptions.subscribers, alerts: subscriptions.alerts },
    });
    const stopRoutines = routines.start(signal);
    let revocations: Promise<void> | undefined;
    async function maintain() {
      await store.cleanup();
      // Slow Worker responses must not stall getUpdates. Drain one bounded
      // batch per maintenance pass and wait for it on graceful shutdown.
      revocations ??= store
        .retryRevocations(Math.min(4, concurrency))
        .catch(() => console.error("telegram_agent_cleanup_claim_failed"))
        .finally(() => {
          revocations = undefined;
        });
    }
    let stopSettlement: ReturnType<typeof startSettlement>;
    try {
      stopSettlement = startSettlement(process.env, baseUrl, subscriptions, market, signal, receipts);
      console.info("telegram_polling");
      await bot.poll(handle, maintain, concurrency);
    } finally {
      stopRoutines();
      stopAlerts();
      await Promise.all([stopSignals(), revocations, stopSettlement?.()]);
    }
  } finally {
    coins.stop();
    await pool.end();
  }
}

const secrets = [
  process.env.BLAST_TELEGRAM_BOT_TOKEN,
  process.env.BLAST_SCANNER_BOT_TOKEN,
  process.env.BLAST_AGENT_SECRET,
  process.env.BLAST_AGENT_ACCESS_CLIENT_ID,
  process.env.BLAST_AGENT_ACCESS_CLIENT_SECRET,
  process.env.PRIVY_APP_SECRET,
  process.env.BLAST_TELEGRAM_MARKET_TOKEN,
  process.env.BLAST_TELEGRAM_MARKET_SIGNING_KEY,
  process.env.OPENROUTER_API_KEY,
].filter((value): value is string => !!value);
if (import.meta.main)
  await runWorkerProcess("social.worker", secrets, async (signal) => {
    try {
      await withScanner(signal, process.env, () => runTelegram(signal));
    } catch {
      if (!signal.aborted) throw new Error("telegram_polling_failed");
    }
  });
