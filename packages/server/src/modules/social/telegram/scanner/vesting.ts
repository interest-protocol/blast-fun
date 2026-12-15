import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import {
  formatVestingAmount,
  isContinuousLinear,
  nextUnlock,
  vestingAmounts,
  vestingPath,
} from "@blast/core/modules/vesting/model.ts";
import type { searchPage } from "../../../vesting/search.ts";
import { label } from "./card.ts";
import type { ScannerMarket } from "./market.ts";

type Page = Awaited<ReturnType<typeof searchPage>>;
const number = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 10 });
const date = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

type Schedule = Page["schedules"][number];
function nextStep(s: Schedule, now: bigint, vested: bigint) {
  const t = s.terms;
  let time = nextUnlock(t, now);
  if (t.kind === "linear") {
    const total = BigInt(s.total);
    const step = ((vested + 1n) * BigInt(t.periods) + total - 1n) / total;
    const boundary = BigInt(t.start_ms) + step * BigInt(t.period_ms);
    const cliff = BigInt(t.start_ms) + BigInt(t.cliff_ms);
    if (isContinuousLinear(t) && now >= cliff) return null;
    time = boundary > cliff ? boundary : cliff;
  }
  if (!time || time <= now || time > 8640000000000000n) return null;
  const at = vestingAmounts(s, time);
  return at && at.vested > vested ? { time, gain: at.vested - vested } : null;
}

function balancesFor(rows: Page["schedules"], now: bigint) {
  let locked = 0n,
    claimable = 0n,
    claimed = 0n,
    streaming = false;
  let first: bigint | null = null,
    gain = 0n;
  for (const s of rows) {
    const balances = vestingAmounts(s, now);
    if (!balances) return null;
    locked += balances.unvested;
    claimable += balances.releasable;
    claimed += balances.released;
    if (!balances.unvested) continue;
    if (isContinuousLinear(s.terms)) streaming = true;
    const next = nextStep(s, now, balances.vested);
    if (!next) continue;
    if (first === null || next.time < first) {
      first = next.time;
      gain = 0n;
    }
    if (next.time === first) gain += next.gain;
  }
  return { locked, claimable, claimed, streaming, first, gain };
}

function balanceLines(
  rows: Page["schedules"],
  now: bigint,
  amount: (v: bigint) => string,
) {
  const totals = balancesFor(rows, now);
  if (!totals) return ["Full unlock data unavailable."];
  const { locked, claimable, claimed, streaming, first, gain } = totals;
  const lines: string[] = [];
  lines.push(
    "Locked <b>" + amount(locked) + "</b>",
    "Claimable " + amount(claimable) + "  ·  Claimed " + amount(claimed),
  );
  if (streaming) lines.push("Includes continuous vesting.");
  if (first !== null)
    lines.push(
      "",
      (streaming ? "Next step" : "Next unlock") +
        " <b>+" +
        amount(gain) +
        "</b>",
      date.format(Number(first)) + " UTC",
    );
  return lines;
}
export function vestingCard(coin: ScannerMarket, page: Page, now: bigint) {
  const ticker =
    label(coin.symbol, 18) || coin.type.split("::")[2]!.slice(0, 18);
  const rows = page.schedules.filter(
    (s) => s.status === "active" && BigInt(s.released) < BigInt(s.total),
  );
  const amount = (v: bigint) => {
    const decimals = coin.market.decimals;
    const value = formatVestingAmount(v, decimals);
    if (decimals === null) return value;
    const formatted = number.format(Number(value));
    return formatted.replaceAll(",", "") === value
      ? formatted
      : "≈" + formatted;
  };
  const lines = ["<b>$" + ticker + " · Vesting</b>"];
  const escrow = BigInt(coin.presaleEscrow ?? "0");
  if (escrow > 0n)
    lines.push(
      "Presale escrow · " + amount(escrow) + " unclaimed",
      "",
      "<b>Separate vesting contracts</b>",
    );
  const buttons = [];
  if (page.next) {
    lines.push("Over 50 schedules · totals across active schedules");
    if (page.aggregate)
      lines.push("Unclaimed " + amount(BigInt(page.aggregate.remaining)));
  } else if (!rows.length) {
    lines.push(
      page.schedules.length
        ? "No active schedules with funds remaining."
        : "No standalone vesting schedules found.",
    );
  } else {
    lines.push(
      rows.length + " active schedule" + (rows.length === 1 ? "" : "s"),
    );
    lines.push(...balanceLines(rows, now, amount));
  }
  for (const s of rows.slice(0, 3)) {
    buttons.push([
      {
        text:
          rows.length === 1
            ? "View schedule"
            : "Schedule " + (buttons.length + 1),
        url: "https://blast.fun" + vestingPath(s.schedule_id),
      },
    ]);
  }
  buttons.push([
    { text: "View coin", url: "https://blast.fun" + coinPagePath(coin.type) },
  ]);
  return { text: lines.join("\n"), buttons };
}
