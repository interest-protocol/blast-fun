import { compact, decimal, chartRows } from "/format.js";
const byId = (id) => document.getElementById(id);
const text = (id, value) => {
  byId(id).textContent = value;
};
function valueInto(element, value, label, unit = "") {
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
  button.textContent =
    unit && value.split(".")[0].length <= 9 ? decimal(value) : compact(value);
  button.setAttribute(
    "aria-label",
    `${label}: ${decimal(value)}${unit ? ` ${unit}` : ""}. Inspect exact value`,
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
let snapshot, chart;
const nativeAssets = new Map([
  ["sui:0x2::sui::SUI", ["SUI", 9]],
  [
    "sui:0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC",
    ["USDC", 6],
  ],
]);

function nativeAmount(atoms, scale) {
  if (!scale) return atoms;
  const padded = atoms.padStart(scale + 1, "0");
  const fraction = padded.slice(-scale).replace(/0+$/, "");
  return fraction
    ? `${padded.slice(0, -scale)}.${fraction}`
    : padded.slice(0, -scale);
}

function assetInfo(asset) {
  const [label, scale] = nativeAssets.get(asset) ?? [];
  const [, address, , ticker] = asset.split(":").filter(Boolean);
  return {
    label: label ?? `${ticker} · ${address.slice(0, 6)}…${address.slice(-4)}`,
    scale,
  };
}

function renderRevenue({ through, revenue: periods }) {
  const body = byId("revenue-rows");
  body.replaceChildren();
  const assets = [
    ...new Set(periods.flatMap(({ assets }) => Object.keys(assets))),
  ];
  assets.sort(
    (left, right) =>
      Number(nativeAssets.has(right)) - Number(nativeAssets.has(left)) ||
      left.localeCompare(right),
  );
  for (const asset of assets) {
    const row = body.insertRow();
    const name = document.createElement("th");
    name.scope = "row";
    const { label: assetLabel, scale } = assetInfo(asset);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button";
    button.dataset.uiButton = "";
    button.dataset.uiSize = "xs";
    button.dataset.uiVariant = "ghost";
    button.setAttribute("aria-label", `Inspect ${assetLabel} asset identifier`);
    button.textContent = assetLabel;
    button.addEventListener("click", () =>
      inspect(`${assetLabel} asset identifier`, asset),
    );
    name.append(button);
    row.append(name);
    for (const { assets: amounts, days, published_days } of periods) {
      const amount = Object.hasOwn(amounts, asset)
        ? amounts[asset]
        : days === published_days
          ? "0"
          : null;
      const cell = row.insertCell();
      if (amount === null) {
        cell.textContent = "—";
        cell.setAttribute("aria-label", "Unavailable");
      } else {
        cell.textContent = `${decimal(nativeAmount(amount, scale))}${scale === undefined ? " atoms" : ""}`;
      }
    }
  }
  for (const { days, published_days } of periods) {
    text(
      `revenue-coverage-${days}`,
      days === published_days
        ? ""
        : `${published_days} of ${days} days published`,
    );
  }
  const published = periods.some(({ published_days }) => published_days > 0);
  text(
    "revenue-status",
    published
      ? assets.length
        ? `Reported through ${through} UTC`
        : "Published days report zero retained revenue."
      : "Revenue is awaiting publication.",
  );
  byId("revenue-scroll").hidden = !published || !assets.length;
}

function renderVolume() {
  const { first_published_date, published_days, total } = snapshot.trade_volume;
  const choice = byId("quote-asset");
  const selected = choice.value;
  choice.replaceChildren();
  for (const { quote_coin_type } of total) {
    const { label } = assetInfo(`sui:${quote_coin_type}`);
    choice.add(new Option(label, quote_coin_type));
  }
  if (total.some(({ quote_coin_type }) => quote_coin_type === selected))
    choice.value = selected;
  else if (
    total.some(({ quote_coin_type }) => quote_coin_type === "0x2::sui::SUI")
  )
    choice.value = "0x2::sui::SUI";
  byId("quote-picker").hidden = total.length < 2;
  const asset = total.find(
    ({ quote_coin_type }) => quote_coin_type === choice.value,
  );
  const { label, scale } = asset
    ? assetInfo(`sui:${asset.quote_coin_type}`)
    : {};
  const unit = scale === undefined ? "atoms" : label;
  valueInto(
    byId("volume"),
    asset ? nativeAmount(asset.amount_atomic, scale) : null,
    label ? `Total ${label} trading volume` : "Total trading volume",
    asset ? unit : "",
  );
  text(
    "volume-label",
    asset ? (scale === undefined ? `${label} · atoms` : unit) : "",
  );
  text(
    "coverage",
    first_published_date
      ? `${first_published_date} to ${snapshot.through} UTC · ${published_days} published days`
      : "Awaiting publication",
  );
  text("daily-unit", asset ? `Volume (${unit})` : "Volume");
  const body = byId("daily");
  body.replaceChildren();
  const rows = snapshot.trade_volume.recent_days;
  byId("daily-scroll").hidden = !asset || !rows.length;
  byId("daily-empty").hidden = Boolean(asset && rows.length);
  if (asset)
    for (const row of rows) {
      const amount =
        row.volume.find(
          ({ quote_coin_type }) => quote_coin_type === asset.quote_coin_type,
        )?.amount_atomic ?? "0";
      const cells = body.insertRow();
      cells.insertCell().textContent = row.date;
      cells.insertCell().textContent = decimal(nativeAmount(amount, scale));
    }
  void drawChart(asset?.quote_coin_type);
}

let chartDraw = 0;
async function drawChart(quote = byId("quote-asset").value) {
  const draw = ++chartDraw;
  chart?.remove();
  chart = undefined;
  const rows = quote
    ? chartRows(
        snapshot.trade_volume.recent_days.map(({ date, volume }) => ({
          day_ms: String(Date.parse(date)),
          priced_usd:
            volume.find(({ quote_coin_type }) => quote_coin_type === quote)
              ?.amount_atomic ?? "0",
        })),
      )
    : [];
  if (!rows?.length) {
    byId("chart").parentElement.hidden = true;
    byId("chart-note").hidden = true;
    return;
  }
  byId("chart").parentElement.hidden = false;
  try {
    const { createChart, HistogramSeries } = await import(
      "/lightweight-charts.mjs"
    );
    if (draw !== chartDraw) return;
    const styles = getComputedStyle(document.documentElement);
    chart = createChart(byId("chart"), {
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
      crosshair: { vertLine: { visible: false }, horzLine: { visible: false } },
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
    byId("chart-note").hidden = false;
    text("chart-note", "Daily quote volume · Last 30 UTC days");
  } catch {
    if (draw !== chartDraw) return;
    byId("chart").parentElement.hidden = true;
    text("chart-note", "Chart unavailable. Use the exact daily table below.");
  }
}
function render(data) {
  snapshot = data;
  const metrics = {
    "account-dau": data.accountActivity?.dau24h,
    "account-wau": data.accountActivity?.wau7d,
    "account-mau": data.accountActivity?.mau30d,
    "account-unique": data.accountActivity?.uniqueSinceCollection,
  };
  for (const [id, value] of Object.entries(metrics))
    valueInto(
      byId(id),
      value,
      byId(id).previousElementSibling?.textContent ?? id,
    );
  const activity = data.accountActivity;
  text(
    "account-status",
    activity
      ? `Authenticated accounts · Since ${activity.collectionStartedAt.slice(0, 10)}${data.accountStale ? " · Stale" : ""}${activity.partial30d ? " · Partial coverage" : ""}${activity.wau7d === undefined ? " · Weekly count pending" : ""}`
      : "Authenticated account activity unavailable",
  );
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
  button.setAttribute("aria-label", "Refresh snapshot · Loading analytics");
  byId("error").hidden = true;
  const pending = setTimeout(() => {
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
    if (!snapshot)
      text("account-status", "Authenticated account activity unavailable");
  } finally {
    clearTimeout(pending);
    byId("pending").hidden = true;
    byId("content").hidden = !snapshot;
    button.disabled = false;
    button.removeAttribute("aria-busy");
    button.setAttribute("aria-label", "Refresh snapshot");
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
    if (snapshot) void drawChart();
  });
  void refresh();
}
