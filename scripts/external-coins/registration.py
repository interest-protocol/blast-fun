"""Project the reviewed web catalog into the pinned Hints and indexer worktrees."""
import json
import re
import subprocess
import tomllib
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[2]
PORTFOLIO = Path("packages/core/src/modules/social/portfolio")
API = ("coinType", "poolKey", "decimals", "name", "symbol", "logoUrl", "additionalTapePool", "trackingStartedAtMs")
SUI = "0x2::sui::SUI"


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def pools(coin):
    return [coin[key] for key in ("poolKey", "additionalTapePool") if key in coin]


def catalog():
    script = """
import { CORE_COINS } from './packages/core/src/modules/social/portfolio/core-coins.ts';
import { EXTERNAL_COINS } from './packages/core/src/modules/social/portfolio/external-coins.ts';
console.log(JSON.stringify([CORE_COINS, EXTERNAL_COINS]));
"""
    rows, external = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", script], cwd=ROOT))
    require(all(c in rows for c in external), "Missing external listing in CORE_COINS")
    validate(external, rows)
    return external


def validate(coins, rows):
    require(coins, "No registrations")
    for c in coins:
        require((set(API) - {"additionalTapePool"}) | {"category", "holderCoverage", "indexFromCheckpoint"}
                <= c.keys(), "Incomplete listing")
        require(set(c) <= set(API) | {"category", "verifiedCommunity", "postQuantum", "holderCoverage",
                                      "indexFromCheckpoint"}, "Unexpected external field")
        require(c["category"] == "Sui ecosystem" and c["holderCoverage"] == "untracked", "Unsupported policy")
        require(re.fullmatch(r"0x[a-f0-9]{64}::[a-zA-Z_]\w*::[a-zA-Z_]\w*", c["coinType"], re.ASCII), "Coin type")
        require(re.fullmatch(r"[a-zA-Z0-9_]{1,24}", c["symbol"]), "Symbol")
        require(type(c["decimals"]) is int and 0 <= c["decimals"] <= 18, "Decimals")
        require(0 < len(c["name"].strip()) <= 64 and len(c["logoUrl"]) <= 512 and
                c["logoUrl"].startswith("https://") and urlparse(c["logoUrl"]).hostname, "Metadata")
        require(c.get("verifiedCommunity", True) is True, "Invalid community flag")
        if "postQuantum" in c:
            require(c.get("verifiedCommunity") and re.fullmatch("[1-9A-HJ-NP-Za-km-z]{43,44}", c["postQuantum"]),
                    "Publication proof")
        for field in ("trackingStartedAtMs", "indexFromCheckpoint"):
            require(type(c[field]) is int and 0 < c[field] < 2**53, field)
        for field in ("coinType", "symbol"):
            require(sum(r[field] == c[field] for r in rows) == 1, "Duplicate " + field)
        require(c["poolKey"] != c.get("additionalTapePool"), "Duplicate tape")
        for key in pools(c):
            require(re.fullmatch("cetus:0x[0-9a-f]{64}", key), "Only Cetus Pool<Coin,SUI> is supported")
            require(sum(key in pools(r) for r in rows) == 1, "Pool collision")


def preview(coins):
    return [{k: c[k] for k in API if k in c} for c in coins]


def index_changes(root, coins):
    legacy = root / "src/candles/legacy.rs"
    prices = root / "deploy/priced-coins.mainnet.toml"
    tests = root / "src/priced_coins.rs"
    rust, config, checks = (f.read_text() for f in (legacy, prices, tests))
    priced = tomllib.loads(config)["priced_coins"]
    old_count = len(priced)
    for c in coins:
        tag, start = c["coinType"], c["indexFromCheckpoint"]
        primary = c["poolKey"].split(":")[1]
        entry = dict(coin_type=tag, symbol=c["symbol"], pool=dict(
            venue="cetus", pool_id=primary, quote=SUI, coin_decimals=c["decimals"]))
        found = [p for p in priced if p["coin_type"] == tag or p["symbol"] == c["symbol"]
                 or "cetus:" + p.get("pool", {}).get("pool_id", "") in pools(c)]
        if found:
            require(found == [entry], "Price registration drift for " + tag)
        else:
            require(tag not in rust, "Already tracked outside this registration")
            config += ('\n[[priced_coins]]\ncoin_type = "' + tag + '"\nsymbol = "' + c["symbol"] +
                       '"\npool = { venue = "cetus", pool_id = "' + primary +
                       '", quote = "0x2::sui::SUI", coin_decimals = ' + str(c["decimals"]) + ' }\n')
            priced.append(entry)
        for key, group in zip(pools(c), ("ECOSYSTEM", "SECONDARY")):
            head = "const " + group + ": [Entry; "
            left, body = rust.split(head)
            count, body = body.split("] = [", 1)
            block, tail = body.split("\n];", 1)
            if found:
                # Earlier registrations use named Rust constants for type and checkpoint.
                expanded = block
                for name, value in re.findall(r'const (\w+): (?:&str|Start) =\s*("[^"]+"|Start::Checkpoint\([\d_]+\));', rust):
                    expanded = re.sub(r"\b" + name + r"\b", lambda _: value, expanded)
                compact = re.sub(r"\s+", "", expanded)
                expected = f'("{key}","{tag}",SUI,true,Start::Checkpoint({start}),)'
                require(expected in compact.replace(f"Checkpoint({start:_})", f"Checkpoint({start})"),
                        "Tracking drift for " + key)
                continue
            require(key not in rust, "Conflicting pool " + key)
            block += f'\n    (\n        "{key}",\n        "{tag}",\n        SUI,\n        true,\n        Start::Checkpoint({start:_}),\n    ),'
            rust = left + head + str(int(count) + 1) + "] = [" + block + "\n];" + tail
    previous = f"assert_eq!(priced.iter().count(), {old_count});"
    require(checks.count(previous) == 1 and tomllib.loads(config)["priced_coins"] == priced, "Index format changed")
    return {legacy: rust, prices: config, tests: checks.replace(previous, f"assert_eq!(priced.iter().count(), {len(priced)});")}


def changes(coins, infra, hints):
    result = index_changes(infra, coins)
    if hints and hints.resolve() != ROOT:
        file = hints / PORTFOLIO / "core-coins.ts"
        source = file.read_text()
        # A pin may still embed a row for the coin, with these pools or with no market yet. It would win
        # over the shared catalog, so it goes.
        for c in coins:
            lines = [line for line in source.splitlines(True) if c["coinType"] in line]
            for line in lines:
                require(line.startswith("  { symbol: ") and
                        ("poolKey" not in line or all(key in line for key in pools(c))), "Hints conflict")
                source = source.replace(line, "")
            require(all(key not in source for key in pools(c)), "Hints pool already in use")
        # Older pins were made before the shared catalog existed.
        if "...EXTERNAL_COINS," not in source:
            marker = "export const CORE_COINS = ["
            require(source.count(marker) == 1, "Unknown Hints catalog")
            source = 'import { EXTERNAL_COINS } from "./external-coins.ts";\n' + source.replace(
                marker, marker + "\n  ...EXTERNAL_COINS,")
        result[file] = source
        registration = PORTFOLIO / "external-coins.ts"
        result[hints / registration] = (ROOT / registration).read_text()
    return {p: text for p, text in result.items() if not p.exists() or p.read_text() != text}
