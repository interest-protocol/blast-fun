"""A disposable rehearsal and a fenced, insert-only trade publication."""
import json
import os
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit, unquote, parse_qs

from archive import SUI
from registration import pools, require

HERE = Path(__file__).parent


def postgres(url, sql, *, disposable=False):
    parsed = urlsplit(url)
    require(parsed.scheme in ("postgresql", "postgres") and not parsed.fragment, "PostgreSQL URL required")
    if disposable:
        require(parsed.hostname == "127.0.0.1" and parsed.path in ("/mission_control_test", "/external_history_test")
                and parsed.username == "postgres" and parsed.port, "Isolated loopback test database required")
    else:
        require(parsed.hostname and parsed.hostname == os.environ.get("BLAST_APPROVED_HISTORY_HOST") and
                parse_qs(parsed.query).get("sslmode") == ["verify-full"], "Check the approved TLS target")
    env = dict(PATH=os.environ["PATH"], HOME=os.environ["HOME"], PGHOST=parsed.hostname,
               PGPORT=str(parsed.port or 5432), PGDATABASE=unquote(parsed.path[1:]),
               PGUSER=unquote(parsed.username), PGPASSWORD=unquote(parsed.password),
               PGSSLMODE="disable" if disposable else "verify-full",
               PGSSLROOTCERT="/etc/ssl/certs/ca-certificates.crt", PGCONNECT_TIMEOUT="8",
               PGAPPNAME="external-coin-history", PGOPTIONS="-c statement_timeout=30000")
    result = subprocess.run(["psql", "-XqAt", "-v", "ON_ERROR_STOP=1"],
                            env=env, input=sql, text=True, timeout=220, capture_output=True)
    if result.returncode:
        if 'archive differs' not in result.stderr:
            print(result.stderr.splitlines()[-1][:300] if result.stderr else "PostgreSQL failed", file=sys.stderr)
        result.check_returncode()
    if result.stderr:
        print(result.stderr.strip(), flush=True)
    return result.stdout


def stage(batch, stop):
    # JSON stays inside COPY data. No archive or registration text is executed as SQL.
    sql = """CREATE TEMP TABLE listing(pool_key text PRIMARY KEY,coin text,primary_key text,decimals int,stop bigint);
CREATE TEMP TABLE incoming (LIKE blast_infra.tracked_pool_trades INCLUDING ALL);
COPY listing FROM STDIN;
"""
    data = []
    for coin, rows in batch:
        for key in pools(coin):
            sql += "\t".join(map(str, (key, coin["coinType"], coin["poolKey"], coin["decimals"], stop))) + "\n"
        for row in rows:
            require(row["coin"] == coin["coinType"] and row["pool_key"] in pools(coin)
                    and row["checkpoint"] < stop and row["usd"], "Invalid archive scope")
            encoded = json.dumps(row, separators=(",", ":")).replace("\\", "\\\\")
            data.append(row["pool_key"] + "\t" + "\t".join(map(str, map(int, row["cursor"].split(":")))) + "\t" + encoded)
    return sql + "\\.\nCOPY incoming FROM STDIN;\n" + "\n".join(data) + "\n\\.\n"


def publish(batch, stop, url):
    postgres(url, stage(batch, stop) + (HERE / "publish.sql").read_text())


def rehearse(batch, stop):
    url = os.environ["MISSION_CONTROL_TEST_DATABASE_URL"]
    # New database inside the disposable container. Never touch the application fixture.
    postgres(url, "CREATE DATABASE external_history_test", disposable=True)
    sandbox = url.replace("/mission_control_test", "/external_history_test")
    clock = max(row["timestamp_ms"] for _, rows in batch for row in rows) + 60000
    setup = """CREATE SCHEMA blast_infra;
SET search_path=blast_infra,pg_catalog;
""" + (HERE / "fixture.sql").read_text() + f"""
CREATE SCHEMA chain_read_v1;
CREATE VIEW chain_read_v1.projection_coverage AS SELECT 'market' pipeline,'mainnet' network,
NULL::bigint fault_checkpoint,{stop}::bigint checkpoint,{clock}::bigint timestamp_ms;
CREATE TABLE configured_priced_coins(coin_type text,pool_id text,venue text,coin_decimals int,quote_type text);
CREATE TABLE checkpoint_journal(timestamp_ms bigint PRIMARY KEY,checkpoint bigint);
""" + stage(batch, stop) + f"""
INSERT INTO configured_priced_coins SELECT DISTINCT coin,substr(primary_key,7),'cetus',decimals,'{SUI}' FROM listing;
INSERT INTO checkpoint_journal SELECT DISTINCT (payload->>'timestamp_ms')::bigint/w*w+w,{stop}::bigint
FROM incoming CROSS JOIN (VALUES(60000),(86400000)) widths(w);
"""
    apply = (HERE / "publish.sql").read_text()
    # Seed a single existing suffix, then fill the missing prefix and rerun.
    verify = """
DO $$ BEGIN
 IF EXISTS (SELECT FROM incoming i FULL JOIN tracked_pool_trades t USING(pool_key,checkpoint,tx_slot,event_slot,part)
            WHERE t.payload IS DISTINCT FROM i.payload) THEN RAISE EXCEPTION 'incomplete replay'; END IF;
END $$;
SELECT count(*),count(payload->>'usd'),(SELECT count(*) FROM candles_1m),
       (SELECT count(*) FROM candles_1d) FROM tracked_pool_trades;
"""
    seed = """CREATE TEMP TABLE all_swaps AS TABLE incoming;
DELETE FROM incoming WHERE (pool_key,checkpoint,tx_slot,event_slot,part) NOT IN (
 SELECT DISTINCT ON(pool_key) pool_key,checkpoint,tx_slot,event_slot,part FROM all_swaps
 ORDER BY pool_key,checkpoint DESC,tx_slot DESC,event_slot DESC,part DESC);
"""
    restore = "TRUNCATE incoming; INSERT INTO incoming TABLE all_swaps;\n"
    check = setup + seed + apply + restore + apply + verify + apply + verify
    print(postgres(sandbox, check, disposable=True).strip(), flush=True)
    conflicts = [("UPDATE incoming SET payload=payload-'usd';", "archive differs from indexed history"),
                 ("""UPDATE blast_infra.candles_1m SET volume_usd=volume_usd+1;
                     UPDATE blast_infra.pool_candle_state SET state=jsonb_set(state,'{minute}', 'null');""",
                  "candle archive differs")]
    for edit, reason in conflicts:
        # A forced failure rolls the deliberate damage back in the same disposable transaction.
        conflict = stage(batch, stop) + apply.replace("BEGIN;", "BEGIN;\n" + edit, 1)
        try:
            postgres(sandbox, conflict, disposable=True)
        except subprocess.CalledProcessError as error:
            require(reason in error.stderr, "Unexpected rejection")
        else:
            raise ValueError("Mismatch accepted")
    postgres(sandbox, "SET search_path=blast_infra,pg_catalog;\n" + stage(batch, stop) + verify, disposable=True)
    print("Trade and same-count candle conflicts rejected, original rows intact", flush=True)
