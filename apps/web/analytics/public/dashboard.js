import { compact, decimal, chartRows } from "/format.js";
const byId = (id) => document.getElementById(id);
const text = (id, value) => {
  byId(id).textContent = value;
};
function valueInto(element, value, label, unit = "", exactValue = value) {
  element.replaceChildren();
  element.removeAttribute("aria-label");
  if (value === null || value === undefined) {
    element.textContent = "—";
    element.setAttribute("aria-label", `${label} unavailable`);
    return;
  }
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button";
  button.dataset.uiButton = "";
  button.dataset.uiSize = "lg";
  button.dataset.uiVariant = "ghost";
  button.textContent = unit ? value : compact(value);
  const spoken = unit
    ? `${value === "<1" ? "less than 1" : value} ${unit}`
    : decimal(value);
  button.setAttribute(
    "aria-label",
    `${label}: ${spoken}. ${unit ? "View amount" : "View full amount"}`,
  );
  button.addEventListener("click", () =>
    inspect(label, `${exactValue}${unit ? ` ${unit}` : ""}`),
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

function wholeCoins(amount, scale, days = 1) {
  const unit = 10n ** BigInt(scale) * BigInt(days);
  const rounded = (amount + unit / 2n) / unit;
  return rounded === 0n && amount > 0n ? "<1" : decimal(rounded);
}

function insertRevenueRow(body, asset, periods) {
  const row = body.insertRow();
  const heading = document.createElement("th");
  heading.scope = "row";
  heading.textContent = asset.label;
  row.append(heading);
  for (const {
    assets,
    asset_ranges,
    published_days,
    average = false,
  } of periods) {
    const cell = row.insertCell();
    const ids = [
      ...new Set([...Object.keys(assets), ...Object.keys(asset_ranges ?? {})]),
    ];
    const amounts = ids
      .filter((id) => nativeAssets.get(id.slice(4)) === asset)
      .map((id) => [id, assets[id] ?? null]);
    if (
      !published_days ||
      amounts.some(([id, amount]) => amount === null && !asset_ranges?.[id])
    ) {
      cell.textContent = "Pending";
      continue;
    }
    let lower = 0n;
    let upper = 0n;
    for (const [id, amount] of amounts) {
      lower += BigInt(amount ?? asset_ranges[id].lower);
      upper += BigInt(amount ?? asset_ranges[id].upper);
    }
    const estimated = lower !== upper;
    const value = wholeCoins(
      (lower + upper) / 2n,
      asset.scale,
      average ? published_days : 1,
    );
    cell.textContent = estimated ? `≈${value}` : value;
    if (estimated) cell.dataset.estimate = "true";
  }
}

function renderRevenueCoverage(weekly, monthly, lastReported, through) {
  if (weekly.published_days) {
    text("revenue-daily-label", "Daily average");
    text("revenue-coverage-1", "Last 7 days");
  } else {
    text("revenue-daily-label", "Latest daily");
    text(
      "revenue-coverage-1",
      lastReported
        ? chartDate.format(Date.parse(lastReported.date ?? through)) + " UTC"
        : "",
    );
  }
  for (const { days, published_days } of [weekly, monthly]) {
    text(
      `revenue-coverage-${days}`,
      days === published_days
        ? ""
        : `${published_days} of ${days} days reported`,
    );
  }
}

function renderRevenue({ through, revenue, latest_daily_revenue: lastDaily }) {
  const [daily, weekly, monthly] = revenue;
  const lastReported = daily.published_days ? daily : lastDaily;
  const firstColumn = weekly.published_days
    ? { ...weekly, average: true }
    : lastReported
      ? { ...lastReported, published_days: 1 }
      : daily;
  renderRevenueCoverage(weekly, monthly, lastReported, through);
  const body = byId("revenue-rows");
  body.replaceChildren();
  const periods = [firstColumn, weekly, monthly];
  const published = periods.some(({ published_days }) => published_days > 0);
  byId("revenue-scroll").hidden = !published;
  if (published) {
    for (const asset of currencies) insertRevenueRow(body, asset, periods);
  }
  const estimated = body.querySelector("[data-estimate]");
  text(
    "revenue-status",
    published
      ? estimated
        ? "≈ Estimated while partner payouts are pending."
        : ""
      : "The first revenue snapshot is pending.",
  );
  byId("revenue-status").hidden = !byId("revenue-status").textContent;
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
  return wholeCoins(totals.get(label) ?? 0n, scale);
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
  const atoms = volume.totals.get(label) ?? 0n;
  const amount = published_days ? wholeCoins(atoms, scale) : null;
  const digits = atoms.toString().padStart(scale + 1, "0");
  const exact = decimal(
    `${digits.slice(0, -scale)}.${digits.slice(-scale).replace(/0+$/, "")}`,
  );
  valueInto(
    byId("volume"),
    amount,
    `Total ${label} trading volume`,
    label,
    exact,
  );
  text("volume-label", amount !== null ? label : "");
  text(
    "coverage",
    first_published_date
      ? `${first_published_date} to ${snapshot.trade_volume.recent_days[0]?.date ?? snapshot.through} UTC · ${published_days} published days`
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
let chartInput;
const chartDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});
async function drawChart(asset) {
  const draw = ++chartDraw;
  chartInput?.abort();
  chart?.remove();
  chart = undefined;
  const chartElement = byId("chart");
  chartElement.removeAttribute("tabindex");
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
    const graph = chart;
    const series = graph.addSeries(HistogramSeries, {
      color: styles.getPropertyValue("--ink").trim(),
      priceLineVisible: false,
      lastValueVisible: false,
    });
    series.setData(rows);
    graph.timeScale().fitContent();
    const indexByTime = new Map(rows.map(({ time }, index) => [time, index]));
    const last = rows.length - 1;
    let selected = last;
    let touchPointer;
    chartElement.setAttribute("role", "slider");
    chartElement.setAttribute("aria-valuemin", "1");
    chartElement.setAttribute("aria-valuemax", String(rows.length));
    chartElement.tabIndex = 0;
    function showDay(index) {
      if (index === undefined) {
        tooltip.hidden = true;
        return;
      }
      selected = index;
      const { time } = rows[index];
      const date = chartDate.format(time * 1000);
      const amount = `${dailyVolume(points.get(time), asset)} ${asset.label}`;
      text("chart-date", date);
      text("chart-amount", amount);
      chartElement.setAttribute("aria-valuenow", String(index + 1));
      chartElement.setAttribute("aria-valuetext", `${date}, ${amount}`);
      tooltip.hidden = false;
    }
    function selectDay(index) {
      const day = rows[index];
      graph.setCrosshairPosition(day.value, day.time, series);
      showDay(index);
    }
    function selectTouchDay(event) {
      const x = event.clientX - chartElement.getBoundingClientRect().left;
      const logical = graph.timeScale().coordinateToLogical(x);
      if (logical !== null)
        selectDay(Math.max(0, Math.min(last, Math.round(logical))));
    }
    graph.subscribeCrosshairMove(({ time, sourceEvent }) => {
      if (sourceEvent && touchPointer === undefined)
        showDay(indexByTime.get(time));
    });
    chartInput = new AbortController();
    const listen = (event, handler) =>
      chartElement.addEventListener(event, handler, {
        signal: chartInput.signal,
      });
    listen("pointerleave", (event) => {
      if (
        event.pointerType === "mouse" &&
        !chartElement.matches(":focus-visible")
      ) {
        tooltip.hidden = true;
      }
    });
    listen("pointerdown", (event) => {
      if (event.pointerType !== "touch" || !event.isPrimary) return;
      touchPointer = event.pointerId;
      chartElement.setPointerCapture(event.pointerId);
      selectTouchDay(event);
    });
    listen("pointermove", (event) => {
      if (event.pointerId === touchPointer) selectTouchDay(event);
    });
    listen("pointerup", (event) => {
      if (event.pointerId !== touchPointer) return;
      selectTouchDay(event);
      touchPointer = undefined;
    });
    listen("pointercancel", (event) => {
      if (event.pointerId !== touchPointer) return;
      touchPointer = undefined;
      graph.clearCrosshairPosition();
      tooltip.hidden = true;
    });
    listen("focus", () => selectDay(selected));
    listen("blur", () => {
      graph.clearCrosshairPosition();
      tooltip.hidden = true;
    });
    listen("keydown", (event) => {
      const days = {
        ArrowLeft: selected - 1,
        ArrowDown: selected - 1,
        ArrowRight: selected + 1,
        ArrowUp: selected + 1,
        Home: 0,
        End: last,
      };
      if (!Object.hasOwn(days, event.key)) return;
      event.preventDefault();
      selectDay(Math.max(0, Math.min(last, days[event.key])));
    });
    showDay(last);
    tooltip.hidden = true;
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
  const recorded = data.recorded_accounts;
  const trading = data.trading_accounts;
  const metrics = {
    "account-dau": trading?.daily,
    "account-wau": trading?.weekly,
    "account-mau": trading?.monthly,
    "account-unique": recorded?.unique,
  };
  byId("account-unique-card").hidden = recorded?.unique == null;
  for (const [id, value] of Object.entries(metrics))
    valueInto(
      byId(id),
      value,
      byId(id).previousElementSibling?.textContent ?? id,
    );
  if (trading) {
    const repeat =
      trading.monthly > 0
        ? ` · ${Math.round((100 * trading.repeat_30d) / trading.monthly)}% traded on 2+ days in the last 30 days`
        : "";
    text(
      "account-status",
      `Confirmed Blast curve trades · Through ${data.through} UTC${repeat}`,
    );
  } else {
    text(
      "account-status",
      "Confirmed trading activity is temporarily unavailable.",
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
  text("status", "Sui mainnet · Daily snapshots");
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
    });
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
      text("copy-status", "Value copied.");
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
