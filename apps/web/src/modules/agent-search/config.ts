type Environment = Readonly<Record<string, string | undefined>>;

export const AGENT_SEARCH_PATH = "/.well-known/search";
export const DOCS_ORIGIN = "https://docs.blast.fun";

export function cloudflareSearchConfig(environment: Environment) {
  const account = environment.BLAST_AGENT_SEARCH_ACCOUNT_ID?.trim();
  const instance = environment.BLAST_AGENT_SEARCH_INSTANCE?.trim();
  const token = environment.BLAST_AGENT_SEARCH_TOKEN?.trim();

  if (
    !account || !/^[a-f0-9]{32}$/.test(account) ||
    !instance || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(instance) ||
    !token
  ) {
    return null;
  }

  return {
    instanceUrl: `https://api.cloudflare.com/client/v4/accounts/${account}/ai-search/namespaces/default/instances/${instance}`,
    authorization: `Bearer ${token}`,
  };
}

export type AgentSearchConfig = ReturnType<typeof parseAgentSearchConfig>;

export function parseAgentSearchConfig(environment: Environment) {
  const cloudflare = cloudflareSearchConfig(environment);
  const cap = (environment.BLAST_AGENT_SEARCH_DAILY_CAP ?? "30").trim();
  const dailyCap = /^[1-9][0-9]?$/.test(cap) ? Number(cap) : 0;
  const subjectPepper = environment.RATE_LIMIT_SUBJECT_PEPPER;

  if (
    !cloudflare || !environment.BLAST_QUOTA_REDIS_URL || !environment.BLAST_REDIS_NAMESPACE ||
    !subjectPepper || subjectPepper.length < 32 ||
    dailyCap < 1 || dailyCap > 30
  ) {
    return null;
  }

  return { ...cloudflare, dailyCap, subjectPepper };
}
