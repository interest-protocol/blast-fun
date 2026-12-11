import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { walletVestingSchedulesSchema } from "@blast/core/modules/vesting/responses.ts";
import type { PublicVesting } from "@blast/core/modules/vesting/model.ts";

import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { displayVestingAmount } from "#web/components/vesting/amount-display.ts";
import { scheduleState } from "#web/components/vesting/detail-schedule.ts";
import { callSocialApi } from "#web/components/social/social-api.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useSocialViewer } from "../SignInGate.tsx";
import { RowSkeletons } from "./HoldingsSkeleton.tsx";
import styles from "./Portfolio.module.css";

/**
 * Schedules that pay this trader and came from the standalone vesting tool,
 * which V1 still runs. They are not presale allocations, so the presale lists
 * never carried them: without this section the money would be reachable only
 * by someone sending the trader the schedule's link. Claiming stays on the
 * schedule's own page -- Blast is a trading terminal, so the list is a list.
 *
 * The read only runs when the portfolio has already said there is a schedule,
 * so a trader with none adds no request. The amounts need no polling: the
 * unlock curve is a function of time, and the rows draw it from the schedule's
 * own start, cliff and end.
 */
export function ReceivedSchedules({ nowMs, hasSchedule }: Readonly<{ nowMs: number; hasSchedule: boolean }>) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const read = useQuery({
    queryKey: ["blast", "me", "vesting"],
    enabled: hasSchedule && viewer.signedIn && !viewer.sessionPending,
    queryFn: async () => {
      const result = await callSocialApi(
        { getAccessToken: viewer.getAccessToken ?? (async () => null) },
        "/api/social/me/vesting",
        { method: "GET" },
        walletVestingSchedulesSchema,
      );
      if (result.status !== "ok") throw new Error("Your schedules are temporarily unavailable.");
      return result.body;
    },
    staleTime: 30_000,
  }, client);

  if (!hasSchedule) return null;
  const schedules = read.data?.schedules;
  return <section aria-labelledby="pf-received" className={styles.claimsPart}>
    <h3 className={styles.claimsH} id="pf-received">Schedules paying you</h3>
    {schedules === undefined
      ? read.isError
        ? <EmptyState compact heading={3} role="alert" title="Your schedules could not load" />
        : <RowSkeletons kind="vestings" label="Loading your schedules" />
      : schedules.length === 0
        ? <EmptyState compact heading={3} title="Nothing vesting to you" />
        : <ul className={styles.pfList}>
          {schedules.map((schedule) => <ScheduleRow key={schedule.schedule_id} nowMs={nowMs} schedule={schedule} />)}
        </ul>}
  </section>;
}

function ScheduleRow({ schedule, nowMs }: Readonly<{ schedule: PublicVesting; nowMs: number }>) {
  const symbol = schedule.coin_symbol ?? "Coin";
  return <li className={styles.posRow}>
    <Link href={`/vesting/${schedule.schedule_id}`}>
      <CoinMark coin={{ key: schedule.coin_type, coinType: schedule.coin_type, iconUrl: schedule.coin_icon_url }} size={28} />
      <span>
        <b>{symbol}</b>
        <span>{scheduleState(schedule, BigInt(nowMs))}</span>
      </span>
      <span className={styles.num}>{displayVestingAmount(schedule.total, schedule.coin_decimals)}</span>
    </Link>
  </li>;
}
