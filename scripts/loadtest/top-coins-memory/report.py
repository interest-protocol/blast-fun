#!/usr/bin/env python3
"""Reads the fetched `out` directory and prints the tables. Usage: python3 -I report.py <out directory>"""
import collections, glob, gzip, os, re, statistics, sys
out = sys.argv[1]
order = ["count-plain", "count-services", "price", "nojit", "explain", "count-x4", "cold-alone", "home", "home-wide", "count-home", "cold-home", "cold-home-nojit", "cold-home-wide"]
means = """count-plain, count-services, price: one session right after a restart, so its 1st run has Postgres's buffers cold and the next five have them warm.
nojit: the same three in one phase with jit=off; only the first count has cold buffers. count-x4: the count from four sessions at once, no waiting between runs.
cold = the APP's caches cold: four counts and four price reads start together, as four API processes that all miss at once.
cold-alone: no Home; the burst at 0 s has Postgres's buffers cold too, the one at 20 s has them warm, the one at 40 s has the service wallets.
count-home: Home's rounds with the four counts. cold-home: with the four counts and four price reads at 15, 45 and 75 s, and the price reads every 10 s.
-nojit: the counts and price reads with jit=off, Home unchanged. -wide: Home on 9 connections instead of 5."""
if os.path.exists(f"{out}/source.txt"): print(open(f"{out}/source.txt").read())
print(means)
mb = lambda b: f"{b / 1048576:,.0f}"
duration = re.compile(r"^(\d+)\|([^|]*)\|LOG:  duration: ([\d.]+) ms  (parse|bind|execute|statement)[^/]*(?:/\*([\w-]+)\*/)?")
temp = re.compile(r"^(\d+)\|([^|]*)\|LOG:  temporary file: .*size (\d+)")

def samples(path):
    ticks, tick = [], None
    for line in open(path, errors="replace"):
        line = line.rstrip()
        if line.startswith("T "):
            _, up, current, peak = (line.split() + ["0"] * 4)[:4]
            tick = {"t": float(up), "pss": {}, "cmd": {}}; ticks.append(tick)
        elif tick is None: continue
        elif m := re.match(r"/proc/(\d+)/smaps_rollup:Pss_Anon:\s+(\d+) kB", line): tick["pss"][m[1]] = int(m[2]) * 1024
        elif m := re.match(r"/proc/(\d+)/cmdline:(.*)", line): tick["cmd"][m[1]] = m[2]
        elif m := re.match(r"(anon|shmem|file|oom|oom_kill) (\d+)$", line): tick[m[1]] = int(m[2])
    return [t for t in ticks if "anon" in t and "shmem" in t]

for settings in sorted(glob.glob(f"{out}/*-settings.txt")):
    size = os.path.basename(settings)[:-len("-settings.txt")]
    print(f"\n######## {size}\n" + open(settings).read())
    print("MEMORY, MB. anon + shmem leaves out the page cache; memory.peak has it. Backend: Pss_Anon, the largest one of each kind.")
    print(f"{'phase':16}{'samples/s':>10}{'idle':>8}{'peak a+s':>10}{'anon':>8}{'shmem':>8}{'memory.peak':>13}{'count be':>10}{'price be':>10}{'home be':>9}{'worker':>8}{'all be':>8}{'oom_kill':>9}{'temp MB':>9}{'errors':>8}")
    times, notes = {}, []
    for phase in order:
        base = f"{out}/{size}-{phase}"
        if not os.path.exists(base + ".samples"): continue
        if not os.path.exists(base + ".log.gz"): print(f"{phase:16} did not finish"); continue
        apps, temps, errors = {}, 0, 0
        rows = collections.defaultdict(list)
        with gzip.open(base + ".log.gz", "rt", errors="replace") as log:
            for line in log:
                if m := duration.match(line):
                    apps[m[1]] = m[2]; rows[(m[2], m[5] or "-", m[4])].append((m[1], float(m[3])))
                elif m := temp.match(line): temps += int(m[3])
                elif re.search(r"ERROR:|FATAL:|PANIC:|signal 9|terminated by", line): errors += 1; notes.append(f"{phase}: {line.strip()[:200]}")
        times[phase] = rows
        ticks = samples(base + ".samples")
        cgroup = open(base + ".cgroup").read()
        peak = re.match(r"(\d+)", cgroup); oom = re.search(r"oom_kill (\d+)", cgroup)
        if "running=false" in cgroup or "oom_killed=true" in cgroup: notes.append(f"{phase}: POSTGRES DIED OR WAS OOM-KILLED: {cgroup.strip().splitlines()[-1]}")
        if not ticks: print(f"{phase:16} no samples"); continue
        best = collections.Counter(); total = 0
        for t in ticks:
            for pid, size_b in t["pss"].items():
                kind = "worker" if "parallel worker" in t["cmd"].get(pid, "") else apps.get(pid) if pid in t["cmd"] else None
                if kind: best[kind] = max(best[kind], size_b)
            total = max(total, sum(t["pss"].values()))
        top = max(ticks, key=lambda t: t["anon"] + t["shmem"])
        idle = ticks[min(3, len(ticks) - 1)]
        rate = (len(ticks) - 1) / max(ticks[-1]["t"] - ticks[0]["t"], 0.001)
        print(f"{phase:16}{rate:10.1f}{mb(idle['anon'] + idle['shmem']):>8}{mb(top['anon'] + top['shmem']):>10}{mb(max(t['anon'] for t in ticks)):>8}{mb(max(t['shmem'] for t in ticks)):>8}"
              f"{mb(int(peak[1])) if peak else '-':>13}{mb(best['count']):>10}{mb(best['price']):>10}{mb(best['home']):>9}{mb(best['worker']):>8}{mb(total):>8}{oom[1] if oom else '-':>9}{mb(temps):>9}{errors:>8}")
    for note in notes[:20]: print("  !", note)

    print("\nCOUNT AND PRICE READS, ms. 1st: the slowest of each session's first runs; med and max: the later runs. Bind is where Postgres plans.")
    print(f"{'phase':16}{'read':16}{'runs':>5}{'parse':>8}{'bind 1st':>10}{'bind med':>10}{'bind max':>10}{'exec 1st':>10}{'exec med':>10}{'exec max':>10}{'total max':>11}{'over 8 s':>9}")
    for phase, rows in times.items():
        if phase == "explain": continue
        for label in ("count-plain", "count-services", "price"):
            by = {k: rows.get((label.split("-")[0], label, k), []) for k in ("parse", "bind", "execute")}
            if not by["execute"]: continue
            def split(kind):
                seen, first, rest = set(), [], []
                for pid, ms in by[kind]: (rest if pid in seen else first).append(ms); seen.add(pid)
                return first, rest or first
            (bf, br), (ef, er) = split("bind"), split("execute")
            totals = [p[1] + b[1] + e[1] for p, b, e in zip(by["parse"], by["bind"], by["execute"])] if len(set(p for p, _ in by["bind"])) == 1 else \
                [sum(x) for pid in {p for p, _ in by["bind"]} for x in zip(*[[ms for p, ms in by[k] if p == pid] for k in ("parse", "bind", "execute")])]
            print(f"{phase:16}{label:16}{len(by['execute']):5}{statistics.median(ms for _, ms in by['parse']):8.1f}{max(bf):10.0f}{statistics.median(br):10.0f}{max(br):10.0f}{max(ef):10.0f}{statistics.median(er):10.0f}{max(er):10.0f}{max(totals):11.0f}{sum(t > 8000 for t in totals):9}")

    print("\nHOME, ms summed over every statement of the phase, and the slowest single statements")
    print(f"{'phase':16}{'sent':>6}{'parse':>9}{'bind':>10}{'execute':>10}{'bind share':>12}{'over 8 s':>9}   slowest (bind + execute)")
    for phase, rows in times.items():
        if phase == "explain": continue
        sums, each, sent = collections.Counter(), collections.Counter(), 0
        for (app, label, kind), values in rows.items():
            if app != "home" or not label.startswith("h"): continue
            sums[kind] += sum(ms for _, ms in values)
            if kind in ("bind", "execute"): each[label] = each[label] + max(ms for _, ms in values)
            if kind in ("execute", "statement"): sent += len(values)
        if not sent: continue
        work = sums["execute"] + sums["statement"]
        slow = ", ".join(f"{k} {v:.0f}" for k, v in each.most_common(4))
        print(f"{phase:16}{sent:6}{sums['parse']:9.0f}{sums['bind']:10.0f}{work:10.0f}{sums['bind'] / max(sums['bind'] + sums['parse'] + work, 1):12.0%}{sum(v > 8000 for v in each.values()):9}   {slow}")

    path = f"{out}/{size}-explain.out"
    if os.path.exists(path):
        print("\nEXPLAIN (ANALYZE, MEMORY, BUFFERS). Planner memory is what planning one statement used, beside the execution's own.")
        head, block, blocks = "", [], []
        for line in open(path, errors="replace"):
            if line.startswith("=== "): group = line[4:].strip()
            if line.startswith("=== ") or line.startswith("== "): head = (group + " " + line[3:].strip()) if line.startswith("== ") else group; continue
            block.append(line)
            if line.startswith("Execution Time"): blocks.append((head, "".join(block))); block = []
        grab = lambda pattern, text: float(m[1]) if (m := re.search(pattern, text)) else 0.0
        facts = [(h, grab(r"Planning Time: ([\d.]+)", b), grab(r"Memory: used=(\d+)kB", b) / 1024, grab(r"Memory: used=\d+kB  allocated=(\d+)kB", b) / 1024,
                  grab(r"Execution Time: ([\d.]+)", b), grab(r"Timing:.*Total ([\d.]+) ms", b), sum(int(x) for x in re.findall(r"temp read=\d+ written=(\d+)", b)[:1]) / 128) for h, b in blocks]
        line = lambda f: print(f"{f[0][-62:]:64}{f[1]:9.0f}{f[2]:9.1f}{f[3]:9.1f}{f[4]:10.0f}{f[5]:9.0f}{f[6]:9.0f}")
        print(f"{'statement':64}{'plan ms':>9}{'used MB':>9}{'alloc MB':>9}{'exec ms':>10}{'JIT ms':>9}{'temp MB':>9}")
        for f in facts:
            if "== " not in f[0] and " h" not in f[0]: line(f)
        home = [f for f in facts if " h" in f[0]]
        if home:
            print(f"Home, {len(home)} statements: planning {sum(f[1] for f in home):.0f} ms, execution {sum(f[4] for f in home):.0f} ms, JIT {sum(f[5] for f in home):.0f} ms in {sum(f[5] > 0 for f in home)} of them. Most planner memory:")
            for f in sorted(home, key=lambda f: -f[3])[:6]: line(f)
