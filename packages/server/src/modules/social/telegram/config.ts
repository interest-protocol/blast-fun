type Environment = Readonly<Record<string, string | undefined>>;

export function telegramConfig(env: Environment) {
  const clientId = env.BLAST_TELEGRAM_CLIENT_ID;
  const botUsername = env.BLAST_TELEGRAM_BOT_USERNAME;
  if (env.BLAST_TELEGRAM_ENABLED !== "true" || !clientId || !botUsername ||
      !/^[1-9]\d{0,14}$/.test(clientId) || !/^[a-z][a-z0-9_]{1,28}bot$/i.test(botUsername)) return null;
  return { clientId, botUsername };
}

/** Bot-only. The API needs the public client ID and username, never the token. */
export function telegramBotToken(env: Environment) {
  const config = telegramConfig(env);
  const token = env.BLAST_TELEGRAM_BOT_TOKEN;
  if (!config || !token || !/^\d+:[\w-]{30,64}$/.test(token) || !token.startsWith(config.clientId + ":")) return null;
  return token;
}
