import assert from "node:assert/strict";
import test from "node:test";
import { telegramBotToken, telegramConfig } from "./config.ts";

test("Telegram is opt-in. The API only receives public settings. The poller needs a matching token.", () => {
  const env = {
    BLAST_TELEGRAM_ENABLED: "true",
    BLAST_TELEGRAM_CLIENT_ID: "123456",
    BLAST_TELEGRAM_BOT_USERNAME: "ExampleBot",
    BLAST_TELEGRAM_BOT_TOKEN: "123456:" + "a".repeat(35),
  };
  assert.deepEqual(telegramConfig(env), { clientId: "123456", botUsername: "ExampleBot" });
  assert.equal(telegramBotToken(env), env.BLAST_TELEGRAM_BOT_TOKEN);
  assert.equal(telegramBotToken({ ...env, BLAST_TELEGRAM_CLIENT_ID: "999" }), null);
  assert.equal(telegramConfig({ ...env, BLAST_TELEGRAM_ENABLED: undefined }), null);
  assert.equal(telegramConfig({ ...env, BLAST_TELEGRAM_BOT_USERNAME: "x/y" }), null);
});
