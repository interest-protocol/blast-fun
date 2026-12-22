"""Read finalized Cetus swaps in chain order and join the preceding Pyth observation."""
import base64
import datetime
import gzip
import hashlib
import json
import re
import time
import urllib.request

from registration import pools, require

CETUS = "0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb::pool::"
PYTH = "0x55300367a2d40813727ccac4ecee977a39fb9cdb46f2e6b2c354b9798f5de2c0"
OBJECT = "0x89b2add829cb6fcd017153fff428bc9faec4d06d643ecfc435af5b55a9e987f0"
FEED = "23d7315113f5b1d3ba7a83604c44b94d79f4fd69af77f804fc7f920a6dc65744"
SUI = "0x" + "2".zfill(64) + "::sui::SUI"
PAGE = "pageInfo{hasNextPage endCursor}"
EVENT = "nodes{sequenceNumber contents{type{repr} json}}"


def cursor(t):
    return t["checkpoint"], t["tx_slot"], t["event_slot"], 0


def millis(t):
    return round(datetime.datetime.fromisoformat(t["timestamp"]).timestamp() * 1000)


def chunks(seq, size):
    for i in range(0, len(seq), size):
        yield seq[i:i+size]


def price(feed):
    require(base64.b64decode(feed["price_identifier"]["bytes"]).hex() == FEED, "Wrong Pyth feed")
    p = feed["price"]
    require(p["expo"] == {"negative": True, "magnitude": "8"} and p["price"]["negative"] is False,
            "Unexpected SUI/USD scale")
    return int(p["price"]["magnitude"]), int(p["timestamp"])


class Archive:
    def __init__(self, directory):
        self.cache = directory
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)

    def query(self, query):
        path = self.cache / (hashlib.sha256(query.encode()).hexdigest() + ".gz")
        if path.exists():
            with gzip.open(path) as f:
                return json.load(f)
        req = urllib.request.Request("https://graphql.mainnet.sui.io/graphql",
                                     json.dumps({"query": query}).encode(), {"Content-Type": "application/json"})
        for delay in (1, 3, 10):
            time.sleep(delay)
            try:
                with urllib.request.urlopen(req, timeout=30) as f:
                    result = json.load(f)
                require(not result.get("errors") and result.get("data"), str(result.get("errors"))[:240])
                with gzip.open(path.with_suffix(".tmp"), "wt") as f:
                    json.dump(result["data"], f)
                path.with_suffix(".tmp").replace(path)
                return result["data"]
            except (OSError, ValueError):
                if delay == 10:
                    raise

    def pages(self, items, template, fields, batch=10):
        result = {k: [] for k in items}
        pending = [(k, None) for k in result]
        while pending:
            group, pending = pending[:batch], pending[batch:]
            data = self.query("{" + "".join(f"q{i}:" + template(k, json.dumps(after))
                                            for i, (k, after) in enumerate(group)) + "}")
            for i, (k, after) in enumerate(group):
                edge = data[f"q{i}"]
                for field in fields:
                    edge = edge[field]
                result[k].extend(edge["nodes"])
                page = edge["pageInfo"]
                if page["hasNextPage"]:
                    require(page["endCursor"] and page["endCursor"] != after, "Stalled pagination")
                    pending.append((k, page["endCursor"]))
        return result

    def transactions(self, obj, start, stop):
        query = ('{transactions(first:30,after:%s,filter:{affectedObject:"%s",%sbeforeCheckpoint:%d}){'
                 + PAGE + ' nodes{digest sender{address} effects{timestamp checkpoint{sequenceNumber}'
                 ' events(first:10){' + PAGE + EVENT + '}}}}}')
        after = None
        seen = set()
        while True:
            page = self.query(query % (json.dumps(after), obj,
                              "" if not start else f"afterCheckpoint:{start-1},", stop))["transactions"]
            for tx in page["nodes"]:
                digest, effects = tx["digest"], tx["effects"]
                cp = effects["checkpoint"]["sequenceNumber"]
                require(start <= cp < stop and digest not in seen, "Unexpected transaction")
                seen.add(digest)
                events = effects["events"]["nodes"]
                if effects["events"]["pageInfo"]["hasNextPage"]:
                    events = self.pages([digest], lambda d, a: 'transaction(digest:' + json.dumps(d) +
                                        '){effects{events(first:50,after:' + a + '){' + PAGE + EVENT + '}}}',
                                        ["effects", "events"])[digest]
                for i, event in enumerate(events):
                    require(event["sequenceNumber"] == i, "Event sequence gap")
                    yield tx, cp, i, event["contents"]
            if not page["pageInfo"]["hasNextPage"]:
                break
            nxt = page["pageInfo"]["endCursor"]
            require(nxt and nxt != after, "Stalled transaction cursor")
            after = nxt

    def observations(self, checkpoints, positions):
        snapshots = {}
        for batch in chunks(sorted(set(checkpoints) | {c-1 for c in checkpoints}), 100):
            keys = ",".join('{address:"%s",atCheckpoint:%d}' % (OBJECT, cp) for cp in batch)
            objects = self.query("{multiGetObjects(keys:[" + keys +
                                 "]){version asMoveObject{contents{type{repr} json}}}}")["multiGetObjects"]
            for cp, obj in zip(batch, objects, strict=True):
                value = obj["asMoveObject"]["contents"]
                require(value["type"]["repr"] == PYTH + "::price_info::PriceInfoObject" and
                        value["json"]["id"] == OBJECT, "Wrong oracle")
                snapshots[cp] = (obj["version"], price(value["json"]["price_info"]["price_feed"]))
        for cp in checkpoints:
            updates = [((0, -1), snapshots[cp-1][1])]
            if snapshots[cp-1] != snapshots[cp]:
                for tx, _, index, event in self.transactions(OBJECT, cp, cp+1):
                    if event["type"]["repr"] == PYTH + "::event::PriceFeedUpdateEvent":
                        feed = event["json"]["price_feed"]
                        if base64.b64decode(feed["price_identifier"]["bytes"]).hex() == FEED:
                            updates.append(((positions[cp][tx["digest"]], index), price(feed)))
                updates.sort()
                require(updates[-1][1] == snapshots[cp][1], "Unresolved checkpoint price")
            yield cp, updates

    def start(self, coin):
        """Where the coin's history begins: its first swap, or its checkpoint when it was listed without a backfill."""
        first = coin["indexFromCheckpoint"]
        node = self.query("{checkpoint(sequenceNumber:%d){timestamp}}" % first)["checkpoint"]
        return first if node and millis(node) <= coin["trackingStartedAtMs"] else 0

    def fetch(self, coin, stop, start=0):
        trades = []
        for key in pools(coin):
            obj = key.split(":")[1]
            value = self.query('{object(address:"%s",atCheckpoint:%d){asMoveObject{contents{type{repr} json}}}}' %
                               (obj, stop-1))["object"]["asMoveObject"]["contents"]
            actual = value["type"]["repr"].replace(" ", "").replace(SUI, "0x2::sui::SUI")
            require(actual == CETUS + "Pool<" + coin["coinType"] + ",0x2::sui::SUI>", "Wrong coin or pool order")
            last_price = None
            for tx, cp, i, event in self.transactions(obj, start, stop):
                if event["type"]["repr"] == CETUS + "SwapEvent" and event["json"]["pool"] == obj:
                    last_price = event["json"]["after_sqrt_price"]
                    trades.append(dict(checkpoint=cp, digest=tx["digest"], event_slot=i, swap=event["json"],
                                       timestamp=tx["effects"]["timestamp"], sender=tx["sender"]["address"]))
            if not start or last_price is not None:
                require(last_price is not None and int(last_price) == int(value["json"]["current_sqrt_price"]),
                        "Archive does not reach the pinned pool price for " + key)
        cps = sorted({t["checkpoint"] for t in trades})
        slots = self.pages(cps, lambda cp, a: "checkpoint(sequenceNumber:%d){transactions(first:50,after:" % cp +
                           a + "){" + PAGE + "nodes{digest}}}", ["transactions"])
        positions = {cp: {tx["digest"]: i for i, tx in enumerate(rows, 1)} for cp, rows in slots.items()}
        fx = dict(self.observations(cps, positions))
        for t in trades:
            cp = t["checkpoint"]
            t["tx_slot"] = positions[cp][t["digest"]]
            t["fx"] = [p for pos, p in fx[cp] if pos < (t["tx_slot"], t["event_slot"])][-1]
        return sorted(trades, key=cursor)


def decimal(n, scale):
    return (str(n // 10**scale) + "." + str(n % 10**scale).zfill(scale)).rstrip("0").rstrip(".")


def history(coin, trades, stop, start=0):
    rows, seen, prior, starts = [], set(), {}, {}
    last = (0, 0, 0, 0)
    for t in trades:
        pos, ms, swap = cursor(t), millis(t), t["swap"]
        key = "cetus:" + swap["pool"]
        require(key in pools(coin) and last < pos and start <= pos[0] < stop and pos[1] > 0 and pos[2] >= 0,
                "Invalid pool or cursor")
        require((t["digest"], pos[2]) not in seen and re.fullmatch("0x[0-9a-f]{64}", t["sender"]),
                "Duplicate swap or invalid sender")
        seen.add((t["digest"], pos[2]))
        require(not rows or ms >= rows[-1]["timestamp_ms"], "Time went backwards")
        last = pos
        starts.setdefault(key, ms)
        before, after = int(swap["before_sqrt_price"]), int(swap["after_sqrt_price"])
        require(0 < before < 2**128 and 0 < after < 2**128 and prior.get(key, before) == before,
                "Price discontinuity")
        prior[key] = after
        sell, a, b, fee = (swap[k] for k in ("atob", "amount_in", "amount_out", "fee_amount"))
        require(type(sell) is bool and 0 <= int(fee) <= int(a) < 2**64 and 0 <= int(b) < 2**64, "Swap amounts")
        q, token = (b, a) if sell else (a, b)
        p, pub = t["fx"]
        require(0 < p and 0 < pub <= ms // 1000 + 1, "Missing or future USD price")
        venue = {k: swap[k] for k in ("amount_in", "amount_out", "ref_amount", "before_sqrt_price", "after_sqrt_price")}
        rows.append(dict(cursor=":".join(map(str, pos)), checkpoint=pos[0], timestamp_ms=ms, digest=t["digest"],
                         pool_key=key, venue="cetus", coin=coin["coinType"], quote=SUI, trader=t["sender"],
                         side="sell" if sell else "buy", kind="swap", quote_amount=q, meme_amount=token,
                         meme_fee=fee if sell else "0", quote_fee="0" if sell else fee, curve=None, opening_round=None,
                         venue_swap=dict(venue, a_to_b=sell), price=decimal(after**2 * 10**36 // 2**128, 36),
                         market_cap=None, inputs=None, labels=[], volume_usd=decimal(int(q)*p, 17),
                         usd=dict(price=str(p), expo=-8, publish_time=pub, age_ms=max(ms-pub*1000, 0))))
    first = starts.get(coin["poolKey"], 0)
    require((first >= coin["trackingStartedAtMs"] if start else first == coin["trackingStartedAtMs"])
            and set(starts) == set(pools(coin)),
            f"Missing history or unexpected first trade {starts}")
    return rows
