import { DEVELOPER, DEVELOPER_JOINS } from "./developer.ts";
import { COVERED, VESTING_READY, walletScheduleWhere } from "./coverage.ts";
import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { ObjectError } from "@mysten/sui/client";
import type { SuiGrpcClient } from "@mysten/sui/grpc";
import { isValidSuiAddress, normalizeSuiAddress } from "@mysten/sui/utils";
import { VestingClient } from "@interest-protocol/blast-util-sdk/vesting";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { VestingReadError } from "@blast/core/modules/vesting/errors.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { socialMainnetClient } from "../social/route-kit/shared-runtime.ts";
import {
  VESTING_DEPLOYMENT,
  scheduleOf,
  type PublicVesting,
  type VestingActivity,
  type VestingDetail,
  type VestingHistoryEvent,
  VESTING_HISTORY_PAGE,
} from "@blast/core/modules/vesting/model.ts";

/** The mainnet node (`socialMainnetClient`), one per process, created on first use. */
export function vestingChain(): SuiGrpcClient {
  return socialMainnetClient("vesting.fullnode");
}
export function vestingClient(): VestingClient {
  return processSingleton("vesting.client", () => new VestingClient(vestingChain(), VESTING_DEPLOYMENT));
}
export function normalizeScheduleId(id: string): string {
  if (!isValidSuiAddress(id)) throw new VestingReadError("not_found");
  return normalizeSuiAddress(id);
}
export const COLUMNS = `s.schedule_id,s.coin_type,s.beneficiary,s.creator,s.total::text,s.released::text,s.refunded::text,
 s.refund_recipient,s.cancel_cap_id,s.terms || jsonb_build_object('kind',s.kind) AS terms,s.status,
 s.created_timestamp_ms::text,s.created_digest,s.coin_name,s.coin_symbol,s.coin_decimals,s.coin_icon_url,true AS indexed`;
type Dependencies = Readonly<{
  database: () => ReadableDatabase;
  client: Pick<VestingClient, "getVesting">;
  metadata: (
    coinType: string,
  ) => ReturnType<SuiGrpcClient["core"]["getCoinMetadata"]>;
  now: () => number;
}>;

/** Construction-only ports keep SQL and actual chain reads in the canonical backend. */
export function createVestingReads(dependencies: Dependencies) {
  async function readVesting(id: string): Promise<VestingDetail> {
    const normalized = normalizeScheduleId(id);
    let indexed: (PublicVesting & { applied_checkpoint: string }) | null = null;
    let coverage = false;
    try {
      const database = dependencies.database();
      indexed =
        (
          await database.read<PublicVesting & { applied_checkpoint: string }>(
            `SELECT s.applied_checkpoint::text, ${COLUMNS} FROM chain_read_v1.utility_vesting_schedules s WHERE s.schedule_id=$1 AND ${COVERED}`,
            [normalized],
          )
        ).rows[0] ?? null;
      coverage =
        (
          await database.read<{ ready: boolean }>(
            `SELECT EXISTS(SELECT FROM chain_read_v1.projection_coverage WHERE pipeline='vesting' AND network='mainnet' AND fault_checkpoint IS NULL) AS ready`,
          )
        ).rows[0]?.ready === true;
      if (indexed) {
        const events = await database.read<VestingActivity>(
          `SELECT checkpoint::text || ':' || tx_slot::text || ':' || event_slot::text AS event_id,kind,timestamp_ms::text,digest,payload FROM chain_read_v1.utility_vesting_events WHERE schedule_id=$1 AND checkpoint <= $2 ORDER BY checkpoint DESC,tx_slot DESC,event_slot DESC LIMIT 100`,
          [normalized, indexed.applied_checkpoint],
        );
        return {
          schedule: indexed,
          events: events.rows,
          now_ms: dependencies.now(),
        };
      }
    } catch {
      /* A live object still has an authoritative public link while backfill catches up. */
    }
    try {
      const state = await dependencies.client.getVesting(normalized);
      const metadata = await dependencies
        .metadata(state.coinType)
        .then((result) => result.coinMetadata)
        .catch(() => null);
      return {
        schedule: {
          schedule_id: normalized,
          coin_type: state.coinType,
          beneficiary: state.beneficiary,
          creator: null,
          total: String(state.totalAmount),
          released: String(state.released),
          refunded: "0",
          refund_recipient: state.refundRecipient,
          cancel_cap_id: null,
          terms: scheduleOf(state),
          status: "active",
          created_timestamp_ms: null,
          created_digest: null,
          coin_name: metadata?.name ?? null,
          coin_symbol: metadata?.symbol ?? null,
          coin_decimals: metadata?.decimals ?? null,
          coin_icon_url: metadata?.iconUrl ?? null,
          indexed: false,
        },
        events: [],
        now_ms: dependencies.now(),
      };
    } catch (error) {
      if (
        error instanceof ObjectError &&
        ["notFound", "deleted"].includes(error.reason)
      )
        throw new VestingReadError(
          error.reason === "notFound" && coverage ? "not_found" : "unavailable",
        );
      if (error instanceof TypeError) throw new VestingReadError("unsupported");
      throw new VestingReadError("unavailable");
    }
  }
  async function walletVestings(
    wallet: string,
    options?: { includeDeveloper: boolean },
  ): Promise<readonly (PublicVesting & { developer?: string | null })[]> {
    const database = dependencies.database();
    const ready = (
      await database.read<{ ready: boolean }>(
        `SELECT ${VESTING_READY} AS ready`,
      )
    ).rows[0]?.ready;
    if (!ready) throw new VestingReadError("index_unavailable");
    // Keep the portfolio read independent of the coin index.
    const developer = options?.includeDeveloper ? `, ${DEVELOPER} AS developer` : "";
    const join = options?.includeDeveloper ? DEVELOPER_JOINS : "";
    return (
      await database.read<PublicVesting & { developer?: string | null }>(
        `SELECT ${COLUMNS}${developer} FROM chain_read_v1.utility_vesting_schedules s ${join} WHERE ${walletScheduleWhere("$1")} ORDER BY s.created_checkpoint DESC,s.schedule_id LIMIT 200`,
        [wallet],
      )
    ).rows;
  }

  /**
   * Lifecycle events on the wallet's latest 200 schedules (the lists' scope), newest first.
   * Each schedule is read through its own event index (at most a page each), so a page
   * costs at most 200 index probes and a sort of 200 × 26 rows, whatever the wallet holds.
   */
  async function walletVestingHistory(
    wallet: string,
    cursor: readonly [string, string, string] | null,
  ): Promise<{ events: readonly VestingHistoryEvent[]; next: string | null }> {
    const database = dependencies.database();
    const ready = (
      await database.read<{ ready: boolean }>(
        `SELECT ${VESTING_READY} AS ready`,
      )
    ).rows[0]?.ready;
    if (!ready) throw new VestingReadError("index_unavailable");
    const before = cursor
      ? "AND (e.checkpoint,e.tx_slot,e.event_slot) < ($2::bigint,$3::bigint,$4::bigint)"
      : "";
    const rows = (
      await database.read<VestingHistoryEvent>(
        `SELECT v.checkpoint::text || ':' || v.tx_slot::text || ':' || v.event_slot::text AS event_id,v.kind,v.timestamp_ms::text,v.digest,
 s.schedule_id,s.presale_id,s.coin_type,s.coin_symbol,s.coin_decimals,s.coin_icon_url,s.beneficiary,s.creator,s.refund_recipient,s.total::text,
 CASE WHEN v.kind IN ('claimed','canceled') THEN v.payload->>'amount' END AS amount,
 CASE WHEN v.kind='canceled' THEN v.payload->>'refunded' END AS refunded,
 CASE WHEN v.kind IN ('claimed','canceled') THEN v.payload->>'released' WHEN v.kind='closed' THEN s.released::text END AS released
 FROM (SELECT * FROM chain_read_v1.utility_vesting_schedules s WHERE ${walletScheduleWhere("$1")}
   ORDER BY s.created_checkpoint DESC,s.schedule_id LIMIT 200) s
 CROSS JOIN LATERAL (SELECT e.checkpoint,e.tx_slot,e.event_slot,e.kind,e.timestamp_ms,e.digest,e.payload
   FROM chain_read_v1.utility_vesting_events e
   WHERE e.schedule_id=s.schedule_id AND e.checkpoint <= s.applied_checkpoint ${before}
   ORDER BY e.checkpoint DESC,e.tx_slot DESC,e.event_slot DESC LIMIT ${VESTING_HISTORY_PAGE + 1}) v
 ORDER BY v.checkpoint DESC,v.tx_slot DESC,v.event_slot DESC LIMIT ${VESTING_HISTORY_PAGE + 1}`,
        cursor ? [wallet, ...cursor] : [wallet],
      )
    ).rows;
    const events = rows.slice(0, VESTING_HISTORY_PAGE);
    return {
      events,
      next: rows.length > VESTING_HISTORY_PAGE ? events.at(-1)!.event_id : null,
    };
  }

  return Object.freeze({ readVesting, walletVestings, walletVestingHistory });
}

const reads = createVestingReads({
  database: () => autocommitReader(primaryPool(), "social"),
  client: { getVesting: (id) => vestingClient().getVesting(id) },
  metadata: (coinType) => vestingChain().core.getCoinMetadata({ coinType }),
  now: Date.now,
});

export const readVesting = reads.readVesting;
export const walletVestings = reads.walletVestings;
export const walletVestingHistory = reads.walletVestingHistory;
