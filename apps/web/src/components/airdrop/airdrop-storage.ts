import { readBrowserStorage, writeBrowserStorage, browserStorage } from "#web/lib/browser-storage.ts";

import type { AirdropRun } from "./airdrop-run.ts";

/**
 * One airdrop per wallet is kept on this device until every batch is on chain and the trader
 * starts another. The wallets list (up to 10,000 rows) is written once under its own key; the
 * batch records, which change with every transaction, are written alone, so each write stays small.
 */
function key(sender: string): string {
  return `blast:airdrop:v1:${sender}`;
}
const walletsKey = (sender: string) => `${key(sender)}:wallets`;

/** The run whose wallets this tab already wrote, so a record change does not write them again. */
const written = new Map<string, string>();

export function readSavedRun(sender: string): AirdropRun | null {
  const raw = readBrowserStorage("local", key(sender));
  const wallets = readBrowserStorage("local", walletsKey(sender));
  if (!raw || !wallets) return null;
  try {
    const saved = JSON.parse(raw) as Omit<AirdropRun, "recipients">;
    const list = JSON.parse(wallets) as Readonly<{ id: string; recipients: AirdropRun["recipients"] }>;
    const run: AirdropRun = { ...saved, recipients: list.recipients };
    const valid = run.version === 1 && run.sender === sender && list.id === run.id && Array.isArray(run.recipients) && Array.isArray(run.batches) &&
      typeof run.coinType === "string" && typeof run.decimals === "number" && run.batchSize > 0;
    if (valid) written.set(sender, run.id);
    return valid ? run : null;
  } catch {
    return null;
  }
}

/** False when the browser refused: a reload could not pick the run up, so nothing more may be sent. */
export function saveRun(run: AirdropRun): boolean {
  if (written.get(run.sender) !== run.id) {
    if (!writeBrowserStorage("local", walletsKey(run.sender), JSON.stringify({ id: run.id, recipients: run.recipients }))) return false;
    written.set(run.sender, run.id);
  }
  // The wallets are kept once, above; JSON leaves the undefined field out.
  return writeBrowserStorage("local", key(run.sender), JSON.stringify({ ...run, recipients: undefined }));
}

export function forgetRun(sender: string): void {
  written.delete(sender);
  try {
    browserStorage("local")?.removeItem(key(sender));
    browserStorage("local")?.removeItem(walletsKey(sender));
  } catch {
    // Nothing to keep: a storage that refuses writes kept nothing either.
  }
}
