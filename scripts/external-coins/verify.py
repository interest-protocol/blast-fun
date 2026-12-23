"""Read the same protected routes as the dev page. Never sign or broadcast."""
from pathlib import Path
from decimal import Decimal
from urllib.parse import quote
import json
import time
import subprocess
import requests

from registration import pools, require

HERE = Path(__file__).parent
ORIGIN = "https://dev.blast.fun"
READER = "https://blast-dev-activity-reader.onrender.com/v1/"


def get(session, url, params=None):
    response = session.get(url, params=params, timeout=25, allow_redirects=False)
    require(response.status_code == 200, f"Dev HTTP {response.status_code}")
    return response.json()


def reader():
    session = requests.Session()
    session.headers["x-blast-infra-key"] = (Path.home()/".config/blast-dev-activity/reader-api-key").read_text().strip()
    return session


def dev():
    session = requests.Session()
    password = (Path.home()/".config/blast-dev-site/password").read_text().strip()
    response = session.post(ORIGIN + "/_blast-dev-access", headers={"Origin": ORIGIN},
                            data={"password": password}, allow_redirects=False, timeout=15)
    require(response.status_code == 303, "Dev sign-in failed")
    return session


def check_market(session, coin):
    page = session.get(ORIGIN + "/coin/" + coin["coinType"], timeout=20)
    require(page.status_code == 200, "Dev coin page unavailable")
    for recent in (True, False):
        flags = dict(presale=coin["coinType"], mobile_market=1, live_inputs=1, dex_volume=1, rolling_change=1, curve=1)
        if recent:
            flags.update(holder_limit=1, by_coin=1, visibility=1)
        else:
            flags.update(dex_swaps=1, dex_sides=1, dex_hour=1, live_metrics=1, trader_stats=1, top25=1, recorded_high=1)
        result = get(session, ORIGIN + "/api/social/home/coins", flags)
        row, = [c for c in result["coins"] if c["coin_type"] == coin["coinType"]]
        mark = Decimal(row["price_usd"])
        baseline = Decimal(row["live_inputs"]["open_24h_usd"])
        since = row.get("change_24h_from_ms")
        now = time.time_ns() // 1_000_000
        if since is not None:
            require(now - 86_460_000 < coin["trackingStartedAtMs"] <= since <= now + 60_000,
                    "Unexpected partial 24h history")
        require(row["symbol"] == coin["symbol"] and mark > 0 and baseline > 0 and
                abs((mark / baseline - 1)*10000 - row["change_24h_bps"]) <= 1, "Invalid 24h change")
        cap = Decimal(row["mobile_market"]["market_cap_usd"])
        supply = Decimal(row["live_inputs"]["circulating_supply"]) / 10**coin["decimals"]
        require(cap > 0 and abs(cap - mark * supply) <= Decimal("0.01"), "Market cap mismatch")
        print(coin["symbol"], "recent" if recent else "current", round(cap, 2), row["change_24h_bps"], "bps", flush=True)
    return "24h change" if since is None else "Since first price"


def check_reader(session, coin, rows, stop):
    base = READER + "coins/" + quote(coin["coinType"], safe="")
    trades = get(session, base + "/trades", {"limit": 20})["trades"]
    require(trades and all(t["coin"] == coin["coinType"] and t["pool_key"] in pools(coin)
                           for t in trades), "Missing or misrouted coin trades")
    for interval in ("1m", "1d"):
        bars = get(session, base + "/candles", {"interval": interval, "limit": 5})["candles"]
        require(bars and all(b["trades"] > 0 and Decimal(b["close"]) > 0 for b in bars),
                "Missing coin candles")
    for key in pools(coin):
        url = READER + "pools/" + key.replace(":", "/")
        expected = [r for r in rows if r["pool_key"] == key]
        before = f"{stop}:0:0:0"
        remaining = list(reversed(expected))
        while remaining:
            page = get(session, url + "/trades", {"before": before, "limit": min(200, len(remaining))})["trades"]
            require(page and len(page) <= len(remaining), "Incomplete dev tape")
            for actual, ref in zip(page, remaining):
                require(all(actual[k] == ref[k] for k in ("pool_key", "coin", "cursor", "digest", "side",
                                                         "quote_amount", "meme_amount", "usd"))
                        and Decimal(actual["volume_usd"]) == Decimal(ref["volume_usd"]),
                        f"Trade mismatch at {ref['cursor']}")
            before = page[-1]["cursor"]
            del remaining[:len(page)]
        require(not get(session, url + "/trades", {"before": before, "limit": 1})["trades"], "Unexpected earlier swaps")
        for interval in ("1m", "1d"):
            bars = get(session, url + "/candles", {"interval": interval, "limit": 200})["candles"]
            require(bars and all(b["trades"] == b["buys"] + b["sells"] and
                                0 < Decimal(b["low"]) <= Decimal(b["close"]) <= Decimal(b["high"]) and
                                Decimal(b["low"]) <= Decimal(b["open"]) <= Decimal(b["high"]) for b in bars),
                    "Invalid candle series")
        if len(bars) < 200:
            require(bars[0]["bucket_start"] == expected[0]["timestamp_ms"] // 86400000 * 86400000,
                    "Chart starts after the first trade")
        print(coin["symbol"], key[:14], len(expected), "verified swaps and 1m/1d candles", flush=True)


def orders(data, *flags):
    subprocess.run(["node", "--import", (HERE.parent/"test-tsx-hooks.mjs").resolve().as_uri(), HERE/"orders.mjs", *flags],
                   input=json.dumps(data), text=True, check=True, timeout=300)


def verify(batch, stop):
    api, site = reader(), dev()
    listings = []
    for coin, rows in batch:
        listings.append(dict(coin, period=check_market(site, coin)))
        check_reader(api, coin, rows, stop)
    subprocess.run(["node", HERE/"verify-dev.mjs"], input=json.dumps(listings), text=True, check=True)
    orders(batch)
