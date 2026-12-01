import { z } from "zod";

const DAY_MS = 86_400_000;
const PERIODS = [1, 7, 30] as const;
const feePublication = z.object({
  date: z.iso.date(),
  dailyRevenue: z.record(
    z.string(),
    z.record(
      z.string().regex(/^sui:0x[0-9a-f]{1,64}::[A-Za-z0-9_]+::[A-Za-z0-9_]+$/),
      z
        .string()
        .regex(/^(0|[1-9][0-9]{0,77})$/)
        .nullable(),
    ),
  ),
});

type AssetAmounts = Record<string, string | null>;
type DayRevenue = AssetAmounts[] | "unpublished" | "unavailable";

export function createRevenueReader({
  fetcher = fetch,
  now = Date.now,
  concurrency = 6,
} = {}) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 6)
    throw new Error("Invalid revenue concurrency");
  let cached:
    | { day: number; expires: number; report: Awaited<ReturnType<typeof read>> }
    | undefined;
  let lastDelivered: { day: number; dates: DayRevenue[] } | undefined;
  let pending: { day: number; report: ReturnType<typeof read> } | undefined;

  async function readDay(
    date: string,
    signal: AbortSignal,
  ): Promise<DayRevenue> {
    try {
      const response = await fetcher(
        `https://www.blast.fun/api/v1/defillama/fees?date=${date}`,
        {
          redirect: "error",
          signal,
        },
      );
      if (!response.ok || !response.body) {
        void response.body?.cancel().catch(() => undefined);
        return response.status === 404 ? "unpublished" : "unavailable";
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          size += chunk.value.byteLength;
          if (size > 262_144) return "unavailable";
          chunks.push(chunk.value);
        }
      } finally {
        void reader.cancel().catch(() => undefined);
      }
      const publication = feePublication.parse(
        JSON.parse(Buffer.concat(chunks).toString("utf8")),
      );
      return publication.date === date
        ? Object.values(publication.dailyRevenue)
        : "unavailable";
    } catch {
      return "unavailable";
    }
  }

  async function read(day: number) {
    const dates = Array.from({ length: 30 }, (_, index) =>
      new Date(day - index * DAY_MS).toISOString().slice(0, 10),
    );
    const signal = AbortSignal.timeout(6000);
    const received: DayRevenue[] = [];
    for (let start = 0; start < dates.length; start += concurrency) {
      const batch = dates.slice(start, start + concurrency);
      received.push(
        ...(await Promise.all(batch.map((date) => readDay(date, signal)))),
      );
    }
    const previous = lastDelivered?.day === day ? lastDelivered.dates : [];
    const days = received.map((publication, index) =>
      publication === "unavailable"
        ? (previous[index] ?? publication)
        : publication,
    );
    lastDelivered = { day, dates: days };
    return {
      through: dates[0],
      failedDays: received.filter((result) => result === "unavailable").length,
      periods: PERIODS.map((daysInPeriod) => {
        const publications = days
          .slice(0, daysInPeriod)
          .filter((publication) => Array.isArray(publication));
        const assets: AssetAmounts = {};
        for (const publication of publications.flat()) {
          for (const [asset, amount] of Object.entries(publication)) {
            const previous = assets[asset];
            assets[asset] =
              previous === null || amount === null
                ? null
                : String(BigInt(previous ?? "0") + BigInt(amount));
          }
        }
        return {
          days: daysInPeriod,
          publishedDays: publications.length,
          assets,
        };
      }),
    };
  }

  return async function loadRevenue(): ReturnType<typeof read> {
    const started = now();
    const day = Math.floor(started / DAY_MS) * DAY_MS - DAY_MS;
    if (cached?.day === day && started < cached.expires) return cached.report;
    if (pending) {
      return pending.day === day
        ? pending.report
        : pending.report.then(loadRevenue);
    }
    const report = read(day)
      .then((report) => {
        const minutes = report.failedDays
          ? 1
          : report.periods.every(
                ({ days, publishedDays }) => days === publishedDays,
              )
            ? 15
            : 5;
        cached = { day, expires: started + minutes * 60_000, report };
        return report;
      })
      .finally(() => {
        pending = undefined;
      });
    pending = { day, report };
    return report;
  };
}
