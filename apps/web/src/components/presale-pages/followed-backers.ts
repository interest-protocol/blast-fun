import type { SocialPresaleBacker, SocialPresaleDetail, SocialPresaleViewerEntry } from "@blast/core/web/contracts/presales.ts";

/**
 * The followed backers as table rows: their share of the raise from the
 * atoms, exactly (one sale, one unit), as the read's own `share_bps`.
 */
export function followedBackerRows(sale: SocialPresaleDetail["presale"], entry: SocialPresaleViewerEntry | null): SocialPresaleBacker[] {
  const raised = /^(0|[1-9][0-9]*)$/.test(sale.raised_atoms) ? BigInt(sale.raised_atoms) : 0n;
  return (entry?.following ?? []).map((row) => ({
    wallet: row.account.callsign,
    account: row.account,
    commitment_usd: row.commitment_usd,
    commitment_atoms: row.commitment_atoms,
    share_bps: raised > 0n ? Number((BigInt(row.commitment_atoms) * 10_000n) / raised) : 0,
    last_commit_ms: row.last_commit_ms,
    why: row.why,
  }));
}
