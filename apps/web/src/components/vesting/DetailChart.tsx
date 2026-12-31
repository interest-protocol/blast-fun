"use client";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { Disclosure } from "#web/components/blast-ui/Disclosure.tsx";
import { Pager } from "#web/components/blast-ui/Pager.tsx";
import { use, useState } from "react";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { ClientOnly } from "#web/components/ui-libraries/use-hydrated.tsx";
import type { PublicVesting } from "@blast/core/modules/vesting/model.ts";
import { MAX_DATE_MS, scheduleBounds, scheduleCadence } from "#web/lib/vesting/schedule-display.ts";
import {
  isContinuousSchedule,
  releaseAfter,
  releasePage,
} from "#web/lib/vesting/detail-schedule.ts";
import { compactAmount, readableDate } from "./detail-format";
import { AmountsMasked } from "./amounts-masked";
import { ExactDate, TokenAmount } from "./DetailValues";
import styles from "./VestingDetail.module.css";

import { duration } from "#web/lib/vesting/directory.ts";
import SchedulePlot from "./SchedulePlot";

const timeOptions = {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  timeZone: "UTC",
  hourCycle: "h23",
} as const;
const timeFormatter = new Intl.DateTimeFormat("en-GB", timeOptions);
const datedTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  ...timeOptions,
  day: "numeric",
  month: "short",
});

const DAY_MS = 86_400_000n;

function AxisDate({ value, bounds }: Readonly<{ value: bigint; bounds: readonly [bigint, bigint] }>) {
  if (value > MAX_DATE_MS) return <span>{readableDate(value)}</span>;
  if (bounds[1] - bounds[0] >= DAY_MS) return <DateStamp at={value} plain />;
  const formatter = bounds[0] / DAY_MS === bounds[1] / DAY_MS ? timeFormatter : datedTimeFormatter;
  const date = new Date(Number(value));
  return <time dateTime={date.toISOString()} title={readableDate(value)}>{formatter.format(date)} UTC</time>;
}

function ChartKey({ schedule, now, bounds }: Readonly<{
  schedule: PublicVesting;
  now: bigint;
  bounds: readonly [bigint, bigint];
}>) {
  const next = schedule.status === "active" && !isContinuousSchedule(schedule)
    ? releaseAfter(schedule, now)
    : null;
  const position = now < bounds[0] ? "Start" : now > bounds[1] ? "Final" : "Now";
  return (
    <div className={styles.legend}>
      {schedule.status === "active" ? (
        <span className={styles.nowKey}>{position}</span>
      ) : null}
      <span className={styles.planKey}>{schedule.status === "active" ? "Schedule" : "Original projection"}</span>
      {next ? (
        <span className={styles.nextKey}>
          Next release
          {next.time > MAX_DATE_MS ? readableDate(next.time) : (
            <DateStamp at={next.time} plain clock={next.time - now < DAY_MS} />
          )}
        </span>
      ) : null}
    </div>
  );
}

export function DetailChart({
  schedule,
  now,
}: Readonly<{ schedule: PublicVesting; now: bigint }>) {
  const [expanded, setExpanded] = useState(false);
  const masked = use(AmountsMasked);
  const bounds = scheduleBounds(schedule.terms);
  if (!bounds) return null;
  const total = BigInt(schedule.total);
  const continuous = isContinuousSchedule(schedule);
  const unit =
    schedule.coin_decimals === null
      ? "atomic units"
      : (schedule.coin_symbol ?? "tokens");
  return (
    <div className={styles.chartSection}>
      <div className={styles.chartHeading}>
        <div>
          <h3>Release schedule</h3>
          <p className={styles.chartContext}>{scheduleCadence(schedule)} · Total {unit} unlocked</p>
        </div>
        <ChartKey schedule={schedule} bounds={bounds} now={now} />
      </div>
      <div className={styles.chartGrid}>
        <div className={styles.scale} aria-hidden="true">
          <span>{masked ? HIDDEN_AMOUNT : compactAmount(total, schedule.coin_decimals)}</span>
          <span>
            {masked ? HIDDEN_AMOUNT : compactAmount(total / BigInt(2), schedule.coin_decimals)}
          </span>
          <span>0</span>
        </div>
        <div
          className={styles.chart}
          role="img"
          aria-label={`Cumulative ${continuous ? "continuous" : "stepped"} release projection in ${unit}. Line shows the original schedule. ${schedule.status === "active" ? "The dot shows current progress within the schedule." : "Schedule has ended. The projection does not represent future payouts."} ${continuous ? "Schedule dates are listed below." : "Exact data is available in View all releases below."}`}
        >
          <ClientOnly>
            <SchedulePlot schedule={schedule} now={now} />
          </ClientOnly>
        </div>
      </div>
      <div className={styles.axis}>
        <AxisDate value={bounds[0]} bounds={bounds} />
        <AxisDate value={bounds[1]} bounds={bounds} />
      </div>
      {!continuous ? (
        <>
          <Disclosure title={expanded ? "Show fewer releases" : "View all releases"} onOpenChange={setExpanded}>
            <Releases key={schedule.schedule_id} schedule={schedule} now={now} all />
          </Disclosure>
          {!expanded && schedule.status === "active" ? (
            <Releases schedule={schedule} now={now} />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function Releases({ schedule, now, all = false }: Readonly<{
  schedule: PublicVesting;
  now: bigint;
  all?: boolean;
}>) {
  const [cursors, setCursors] = useState<bigint[]>([-BigInt(1)]);
  const rows = releasePage(schedule, all ? cursors.at(-1)! : now, all ? 8 : 3);
  const last = rows.at(-1);
  if (!last) return null;
  const active = schedule.status === "active";
  const next = active ? releaseAfter(schedule, now)?.time : null;
  const symbol = schedule.coin_symbol ?? schedule.coin_type.split("::").at(-1) ?? "tokens";
  return (
    <>
      <dl className={styles.upcoming} aria-label={all ? "All releases" : "Upcoming releases"}>
        {rows.map((row) => (
          <div key={String(row.time)}>
            <dt>
              <strong>
                {!active ? "Projected" : row.time <= now ? "Unlocked" : (
                  <>{row.time === next ? "Next release " : ""}{duration(row.time - now, false)}</>
                )}
              </strong>
              <ExactDate value={row.time} clock={all || row.time - now < DAY_MS} />
            </dt>
            <dd>
              <TokenAmount value={row.amount} decimals={schedule.coin_decimals} symbol={symbol} label="release amount" compact="gain" />
              {all ? (
                <small className={styles.cumulative}>
                  Total <TokenAmount value={row.cumulative} decimals={schedule.coin_decimals} symbol={symbol} label="cumulative amount" />
                </small>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
      {all ? (
        <Pager
          className={styles.pagination}
          hasMore={releaseAfter(schedule, last.time) !== null}
          onPage={(page) => {
            if (page < cursors.length) setCursors((previous) => previous.slice(0, page));
            else setCursors((previous) => [...previous, last.time]);
          }}
          page={cursors.length}
          what="releases"
        />
      ) : null}
    </>
  );
}
