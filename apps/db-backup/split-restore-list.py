"""Split Postgres 18 restore lists using the archive's own dependency IDs."""

import json
import re
import sys
from pathlib import Path


def split_restore_list(manifest, selected, verbose):
    listed = manifest["crossSchemaViews"]
    names = set(listed.split(",")) if listed else set()
    if any(not re.fullmatch(r"[a-zA-Z_][a-zA-Z_0-9]*", name) for name in names):
        raise ValueError("Inspect quoted view names before splitting this archive")

    dependencies = {}
    deferred = set()
    for line in verbose.splitlines():
        if line.startswith(";\tdepends on:"):
            dependencies[entry].update(map(int, line.split(":", 1)[1].split()))
            continue
        if not re.match(r"^\d+;", line):
            continue
        entry = int(line.partition(";")[0])
        dependencies[entry] = set()
        view = re.match(r"^\d+; \d+ \d+ (?:MATERIALIZED )?VIEW public (.+)$", line)
        if names and view:
            # The legacy manifest separates names with commas. Reject ambiguous
            # TOC names before interpreting any of them as independent roots.
            fields = view[1].split()
            if len(fields) != 2 or not re.fullmatch(r"[a-zA-Z_][a-zA-Z_0-9]*", fields[0]):
                raise ValueError("Inspect quoted view names and owners in the archive")
            if fields[0] in names:
                deferred.add(entry)

    while True:
        dependents = {entry for entry, parents in dependencies.items() if parents & deferred}
        if dependents <= deferred:
            break
        deferred.update(dependents)

    first, later = [], []
    for line in selected.splitlines():
        if not line or line.startswith(";") or re.match(r"^\d+; \d+ \d+ SCHEMA - public ", line):
            continue
        entry = int(line.partition(";")[0])
        if entry not in dependencies:
            raise ValueError("Restore listings differ. Generate both from the same archive.")
        (later if entry in deferred else first).append(line)
    return first, later


if __name__ == "__main__":
    manifest, selected, verbose = (Path(arg).read_text() for arg in sys.argv[1:])
    first, later = split_restore_list(json.loads(manifest), selected, verbose)
    Path("toc.txt").write_text("\n".join(first) + "\n")
    Path("views.txt").write_text("\n".join(later) + "\n")
