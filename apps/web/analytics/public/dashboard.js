import { compact, decimal, chartRows } from "/format.js";
const byId = (id) => document.getElementById(id);
const text = (id, value) => {
  byId(id).textContent = value;
};
function valueInto(element, value, label, unit = "") {
  element.replaceChildren();
  element.removeAttribute("aria-label");
  if (value === null || value === undefined) {
    element.textContent = "Unavailable";
    element.setAttribute("aria-label", `${label} unavailable`);
    return;
  }
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button";
  button.dataset.uiButton = "";
  button.dataset.uiSize = "lg";
  button.dataset.uiVariant = "ghost";
  button.textContent =
    unit && value.split(".")[0].length <= 9
      ? displayAmount(value)
      : compact(value);
  button.setAttribute(
    "aria-label",
    `${label}: ${decimal(value)}${unit ? ` ${unit}` : ""}. View full amount`,
  );
  button.addEventListener("click", () =>
    inspect(label, `${value}${unit ? ` ${unit}` : ""}`),
  );
  element.append(button);
}
function inspect(label, value) {
  text("inspection-title", label);
  text("exact-value", value);
  text("copy-status", "");
  text("copy", "Copy value");
  byId("inspection").showModal();
}
let snapshot, volume, chart;
const suiAsset = { label: "SUI", scale: 9 };
const nativeAssets = new Map([
  ["0x2::sui::SUI", suiAsset],
  [`0x${"0".repeat(63)}2::sui::SUI`, suiAsset],
  [
    "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC",
    { label: "USDC", scale: 6 },
  ],
  [
    "0x44f838219cf67b058f3b37907b655f226153c18e33dfcd0da559a844fea9b1c1::usdsui::USDSUI",
    { label: "USDSUI", scale: 6 },
  ],
]);
const currencies = [...new Set(nativeAssets.values())];

function nativeAmount(atoms, scale) {
  const padded = atoms.padStart(scale + 1, "0");
  const fraction = padded.slice(-scale).replace(/0+$/, "");
  return fraction
    ? `${padded.slice(0, -scale)}.${fraction}`
    : padded.slice(0, -scale);
}

function displayAmount(value) {
  const [whole, fraction = ""] = value.split(".");
  if (whole === "0" && fraction && fraction.startsWith("00")) return "<0.01";
  const cents = fraction.padEnd(2, "0").slice(0, 2);
  const nextDigit = fraction[2] ?? "0";
  const rounded = BigInt(whole + cents) + (nextDigit >= "5" ? 1n : 0n);
  return decimal(nativeAmount(String(rounded), 2));
}

function insertRevenueRow(body, asset, periods) {
  const row = body.insertRow();
  const heading = document.createElement("th");
  heading.scope = "row";
  heading.textContent = asset.label;
  row.append(heading);
  for (const { assets, asset_ranges, days, published_days } of periods) {
    const cell = row.insertCell();
    const amounts = Object.entries(assets).filter(
      ([id]) => nativeAssets.get(id.slice(4)) === asset,
    );
    if (
      (!amounts.length && days !== published_days) ||
      amounts.some(([id, amount]) => amount === null && !asset_ranges?.[id])
    ) {
      cell.textContent = "Unavailable";
      continue;
    }
    let lower = 0n;
    let upper = 0n;
    for (const [id, amount] of amounts) {
      lower += BigInt(amount ?? asset_ranges[id].lower);
      upper += BigInt(amount ?? asset_ranges[id].upper);
    }
    if (lower === upper) {
      cell.textContent = decimal(nativeAmount(String(lower), asset.scale));
      continue;
    }
    const cent = 10n ** BigInt(asset.scale - 2);
    const displayLower = decimal(nativeAmount(String(lower / cent), 2));
    const displayUpper = decimal(
      nativeAmount(String((upper + cent - 1n) / cent), 2),
    );
    cell.textContent = `${displayLower}–${displayUpper}`;
    cell.dataset.estimate = "true";
  }
}

function renderRevenue({ through, revenue: periods }) {
  const body = byId("revenue-rows");
  body.replaceChildren();
  for (const { days, published_days } of periods) {
    text(
      `revenue-coverage-${days}`,
      days === published_days
        ? ""
        : `${published_days} of ${days} days published`,
    );
  }
  const published = periods.some(({ published_days }) => published_days > 0);
  byId("revenue-scroll").hidden = !published;
  if (published) {
    for (const asset of currencies) insertRevenueRow(body, asset, periods);
  }
  const estimated = body.querySelector("[data-estimate]");
  text(
    "revenue-status",
    published
      ? `Through ${through} UTC${estimated ? " · Ranges reflect pending partner payouts" : ""}`
      : "Revenue is awaiting publication.",
  );
}

function groupVolume(entries) {
  const totals = new Map();
  for (const { quote_coin_type, amount_atomic } of entries) {
    const asset = nativeAssets.get(quote_coin_type);
    if (asset)
      totals.set(
        asset.label,
        (totals.get(asset.label) ?? 0n) + BigInt(amount_atomic),
      );
  }
  return totals;
}

function selectQuote(totals) {
  const choice = byId("quote-asset");
  const selected = choice.value;
  const available = currencies.filter(({ label }) => totals.has(label));
  choice.replaceChildren(
    ...available.map(({ label }) => new Option(label, label)),
  );
  const asset =
    available.find(({ label }) => label === selected) ?? available[0];
  if (asset) choice.value = asset.label;
  byId("quote-picker").hidden = available.length < 2;
  return asset;
}

function dailyVolume(totals, { label, scale }) {
  return decimal(nativeAmount(String(totals.get(label) ?? 0n), scale));
}

function renderDailyVolume(rows, asset) {
  text("daily-unit", `Volume (${asset.label})`);
  const body = byId("daily");
  body.replaceChildren();
  byId("daily-scroll").hidden = !rows.length;
  byId("daily-empty").hidden = !!rows.length;
  for (const { date, totals } of rows) {
    const cells = body.insertRow();
    cells.insertCell().textContent = date;
    cells.insertCell().textContent = dailyVolume(totals, asset);
  }
}

function renderVolume() {
  const { first_published_date, published_days } = snapshot.trade_volume;
  const asset = selectQuote(volume.totals);
  const { label, scale } = asset ?? suiAsset;
  const amount = published_days
    ? nativeAmount(String(volume.totals.get(label) ?? 0n), scale)
    : null;
  valueInto(byId("volume"), amount, `Total ${label} trading volume`, label);
  text("volume-label", amount !== null ? label : "");
  text(
    "coverage",
    first_published_date
      ? `${first_published_date} to ${snapshot.through} UTC · ${published_days} published days`
      : "Awaiting publication",
  );
  text(
    "daily-empty-title",
    published_days
      ? "No daily volume in these currencies"
      : "No daily volume available",
  );
  renderDailyVolume(volume.days, asset ?? suiAsset);
  void drawChart(asset);
}

let chartDraw = 0;
const chartDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});
async function drawChart(asset) {
  const draw = ++chartDraw;
  chart?.remove();
  chart = undefined;
  const chartElement = byId("chart");
  chartElement.onpointerup = null;
  const tooltip = byId("chart-tooltip");
  tooltip.hidden = true;
  const points = new Map(
    asset
      ? volume.days.map(({ date, totals }) => [Date.parse(date) / 1000, totals])
      : [],
  );
  const rows = chartRows(
    Array.from(points, ([time, totals]) => ({
      day_ms: String(time * 1000),
      priced_usd: String(totals.get(asset.label) ?? 0n),
    })),
  );
  if (!rows?.length) {
    chartElement.parentElement.hidden = true;
    byId("chart-note").hidden = true;
    return;
  }
  chartElement.parentElement.hidden = false;
  try {
    const { createChart, HistogramSeries } = await import(
      "/lightweight-charts.mjs"
    );
    if (draw !== chartDraw) return;
    const styles = getComputedStyle(document.documentElement);
    chart = createChart(chartElement, {
      autoSize: true,
      layout: {
        background: { color: "transparent" },
        textColor: styles.getPropertyValue("--muted").trim(),
        fontSize: 12,
        attributionLogo: true,
      },
      rightPriceScale: { visible: false },
      leftPriceScale: { visible: false },
      grid: { vertLines: { visible: false }, horzLines: { visible: false } },
      crosshair: {
        vertLine: {
          color: styles.getPropertyValue("--muted").trim(),
          labelVisible: false,
        },
        horzLine: { visible: false },
      },
      handleScroll: false,
      handleScale: false,
      timeScale: { borderVisible: false, lockVisibleTimeRangeOnResize: true },
    });
    const series = chart.addSeries(HistogramSeries, {
      color: styles.getPropertyValue("--ink").trim(),
      priceLineVisible: false,
      lastValueVisible: false,
    });
    series.setData(rows);
    chart.timeScale().fitContent();
    const showDay = (time) => {
      const totals = points.get(time);
      tooltip.hidden = !totals;
      if (!totals) return;
      text("chart-date", chartDate.format(time * 1000));
      text("chart-amount", `${dailyVolume(totals, asset)} ${asset.label}`);
    };
    chart.subscribeCrosshairMove(({ time }) => showDay(time));
    chartElement.onpointerup = (event) => {
      if (event.pointerType === "touch") {
        const x = event.clientX - chartElement.getBoundingClientRect().left;
        showDay(chart.timeScale().coordinateToTime(x));
      }
    };
    byId("chart-note").hidden = false;
    text("chart-note", "Daily volume · Last 30 days");
  } catch {
    if (draw !== chartDraw) return;
    chartElement.parentElement.hidden = true;
    byId("chart-note").hidden = false;
    text("chart-note", "Chart unavailable. Daily values are below.");
  }
}
function renderAccounts(data) {
  const activity = data.accountActivity;
  const recorded = data.recorded_accounts;
  const active = activity
    ? {
        daily: activity.dau24h,
        weekly: activity.wau7d,
        monthly: activity.mau30d,
      }
    : recorded;
  const metrics = {
    "account-dau": active?.daily,
    "account-wau": active?.weekly,
    "account-mau": active?.monthly,
    "account-unique": recorded?.unique ?? activity?.uniqueSinceCollection,
  };
  text(
    "account-unique-period",
    !recorded && activity
      ? "Since account collection began"
      : "All registered accounts",
  );
  text("account-daily-period", activity ? "Last 24 hours" : "Last full day");
  for (const [id, value] of Object.entries(metrics))
    valueInto(
      byId(id),
      value,
      byId(id).previousElementSibling?.textContent ?? id,
    );
  if (activity) {
    const details = [`Since ${activity.collectionStartedAt.slice(0, 10)}`];
    if (data.accountStale) details.push("Stale");
    if (activity.partial30d) details.push("Partial coverage");
    if (activity.wau7d === undefined) details.push("Weekly count pending");
    text("account-status", details.join(" · "));
  } else {
    text(
      "account-status",
      recorded
        ? `Based on sign-ups and recorded actions · Through ${data.through} UTC`
        : "Account counts are temporarily unavailable.",
    );
  }
}

function render(data) {
  snapshot = data;
  volume = {
    totals: groupVolume(data.trade_volume.total),
    days: data.trade_volume.recent_days.map(({ date, volume: day }) => ({
      date,
      totals: groupVolume(day),
    })),
  };
  renderAccounts(data);
  const yesterday = data.trade_volume.recent_days[0]?.date === data.through;
  const status =
    yesterday && data.revenue[0].published_days === 1
      ? `Mainnet snapshot · ${data.through} UTC`
      : `Mainnet snapshot · ${data.through} UTC · Publication incomplete`;
  text("status", status);
  renderRevenue(data);
  byId("chain-content").hidden = false;
  renderVolume();
}
async function refresh() {
  const button = byId("refresh");
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  byId("error").hidden = true;
  const pending = setTimeout(() => {
    text("refresh", "Loading…");
    if (!snapshot) byId("pending").hidden = false;
  }, 300);
  try {
    const response = await fetch("/api/overview", {
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (response.status === 401) {
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- This standalone Node app has no Next router.
      location.assign("/");
      return;
    }
    if (!response.ok) throw new Error();
    render(await response.json());
  } catch {
    byId("error").hidden = false;
    text(
      "status",
      snapshot
        ? "Refresh failed · Last successful snapshot below; it may be out of date."
        : "Snapshot unavailable",
    );
  } finally {
    clearTimeout(pending);
    byId("pending").hidden = true;
    byId("content").hidden = !snapshot;
    button.disabled = false;
    button.removeAttribute("aria-busy");
    button.textContent = "Refresh snapshot";
  }
}
if (byId("password")) {
  if (new URLSearchParams(location.search).get("access") === "invalid") {
    byId("login-error").hidden = false;
    byId("password").setAttribute("aria-invalid", "true");
    byId("password").focus();
  }
} else {
  byId("refresh").addEventListener("click", refresh);
  byId("quote-asset").addEventListener("change", renderVolume);
  byId("copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(byId("exact-value").textContent);
      text("copy-status", "Full value copied.");
    } catch {
      text("copy-status", "Copy failed. Select and copy the full value above.");
    }
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (snapshot)
      void drawChart(
        currencies.find(({ label }) => label === byId("quote-asset").value),
      );
  });
  void refresh();
}
