import { ACCOUNT_HISTORY_PATH, accountHistorySchema, type HistoryEvent, type AccountHistory } from "@blast/core/web/contracts/account-history.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { callSocialApi, type SocialApiOptions } from "../social-api.ts";

export async function historyPage(options: SocialApiOptions, before: string | null): Promise<AccountHistory> {
  const path = before === null ? ACCOUNT_HISTORY_PATH : ACCOUNT_HISTORY_PATH + "?before=" + encodeURIComponent(before);
  return unwrapApiResult(await callSocialApi(options, path, { method: "GET" }, accountHistorySchema));
}

function csvCell(value: string | null) {
  const raw = value ?? "";
  const safe = /^[\s\uFEFF]*[=+@-]/u.test(raw) ? "'" + raw : raw;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function row(event: HistoryEvent, coverage: string) {
  return [
    new Date(Number(event.timestamp_ms)).toISOString(), event.kind, event.wallet, event.symbol,
    event.coin_type, event.coin_atoms, event.decimals?.toString() ?? null, event.quote_type, event.quote_atoms, event.quote_decimals?.toString() ?? null, event.quote_symbol ?? null,
    event.refund_atoms, event.usd_value, event.venue, event.digest, event.counterparty ?? null, event.settlement ?? null, event.transfers_from ?? "Unavailable", coverage, event.id,
  ].map(csvCell).join(",");
}

/** Build only complete exports. Discard all pages on a refusal, an account switch or a repeated cursor. */
export async function historyCsv(read: (before: string | null) => Promise<AccountHistory>, active: () => boolean) {
  const chunks = ["Time UTC,Event,Wallet,Symbol,Coin type,Coin atoms,Coin decimals,Quote type,Quote atoms,Quote decimals,Quote symbol,Refund atoms,Event USD,Venue,Transaction,Counterparty,Settlement,Coin transfers from checkpoint,Receipt index through checkpoint,Event ID\r\n"];
  let cursor: string | null = null;
  let coverage: string | undefined;
  const seen = new Set<string>();
  do {
    if (!active()) throw new Error("Account changed");
    const page = await read(cursor);
    if (!active()) throw new Error("Account changed");
    if (page.next && (!page.events.length || seen.has(page.next))) throw new Error("History page did not advance");
    if (page.next) seen.add(page.next);
    const through = page.transfers_through ?? "Unavailable";
    coverage ??= through;
    if (coverage !== through) throw new Error("Transfer coverage changed");
    chunks.push(...page.events.map((event) => row(event, through) + "\r\n"));
    cursor = page.next;
  } while (cursor !== null);
  return new Blob(chunks, { type: "text/csv;charset=utf-8" });
}
