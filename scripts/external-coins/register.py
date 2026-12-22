"""Run from a reviewed checkout on the operations host. See README.md."""
import argparse
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from archive import Archive, history
from database import publish, rehearse
from registration import ROOT, catalog, changes, pools, preview, require
from verify import READER, get, orders, reader, verify

HERE = Path(__file__).parent.resolve()


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--infra", type=Path, required=True, help="Isolated blast-infra main worktree")
    parser.add_argument("--hints", type=Path, help="Separate dev Hints pin, when used")
    parser.add_argument("--coin", action="append", help="Exact coin type to replay. Default all registered coins.")
    parser.add_argument("--prepare", action="store_true", help="Write generated worktree files and exit for review")
    parser.add_argument("--publish", action="store_true", help="Publish after rehearsal during an approved writer handoff")
    parser.add_argument("--until", type=int, help="Exclusive checkpoint for a read-only replay")
    parser.add_argument("--snapshot", type=Path, help="Saved replay for rehearsal only")
    return parser.parse_args()


def run():
    args = arguments()
    # Keep database credentials out of the catalog, browser, rehearsal and order subprocesses.
    database_url = os.environ.pop("BLAST_HISTORY_DATABASE_URL", None)
    require(not args.publish or database_url, "No approved publication connection")
    require(not args.publish or (not args.prepare and args.snapshot is None and args.until is None),
            "Publication requires a fresh verified archive")
    require(not args.publish or args.coin, "Select each coin to publish explicitly")
    all_coins = catalog()
    coins = [c for c in all_coins if not args.coin or c["coinType"] in args.coin]
    require(not args.coin or len(coins) == len(args.coin), "Unknown or repeated coin")
    pending = changes(all_coins, args.infra, args.hints)
    output = ROOT / "tmp" / "external-coins"
    output.mkdir(parents=True, mode=0o700, exist_ok=True)
    require(len(all_coins) <= 64, "Rotate published registrations before exceeding the API input limit")
    (output / "BLAST_PREVIEW_MARKETS_JSON").write_text(json.dumps(preview(all_coins), separators=(",", ":"), ensure_ascii=False))
    if args.prepare:
        for path, content in pending.items():
            path.write_text(content)
            print("Updated", path)
        print("Prepared web, Hints, indexer and API inputs", output)
        return
    require(not pending, "Unprepared indexer or Hints. Run --prepare and review the generated changes first")
    orders(coins, "--metadata-only")
    if args.snapshot:
        require(args.until, "Supply the original exclusive checkpoint with --snapshot")
        batch = json.loads(args.snapshot.read_text())
        require([c for c, rows in batch if rows] == coins and len(batch) == len(coins), "Snapshot mismatch")
        stop = args.until
    else:
        api = reader()
        status = get(api, READER + "status")
        tip = int(status["checkpoint"])
        stop = args.until or tip + 1
        require(max(c["indexFromCheckpoint"] for c in coins) < stop <= tip + 1, "Indexer not caught up")
        for coin in coins:
            for key in pools(coin):
                get(api, READER + "pools/" + key.replace(":", "/") + "/trades", {"limit": 1})
        print("Archive through checkpoint", stop-1, flush=True)
        # A rehearsal may reuse checkpoint-pinned pages. A publication always uses fresh inputs.
        with tempfile.TemporaryDirectory(dir=output) as fresh:
            archive = Archive(Path(fresh) if args.publish else output / "archive")
            starts = [archive.start(c) for c in coins]
            require(not args.publish or not any(starts), "A coin listed without a backfill has no history to publish")
            batch = [(c, history(c, archive.fetch(c, stop, first), stop, first)) for c, first in zip(coins, starts)]
    with tempfile.TemporaryDirectory(dir=output) as directory:
        replay = Path(directory) / "batch.json"
        replay.write_text(json.dumps(batch))
        subprocess.run(["bash", "scripts/with-disposable-postgres.sh", sys.executable, "-B", HERE/"register.py",
                        "_rehearse", replay, str(stop)], cwd=ROOT, check=True,
                       env={k: v for k, v in os.environ.items() if k not in ("BLAST_HISTORY_DATABASE_URL", "DATABASE_URL")})
    if args.publish:
        publish(batch, stop, database_url)
    verify(batch, stop)
    print("Dev verification passed", flush=True)


if __name__ == "__main__":
    os.umask(0o077)
    if sys.argv[1:2] == ["_rehearse"]:
        rehearse(json.loads(Path(sys.argv[2]).read_text()), int(sys.argv[3]))
    else:
        run()
