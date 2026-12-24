#!/usr/bin/env python3
"""Release first-parent main commits from the trusted OVH operator account."""

import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import time

CONFIG = Path.home() / ".config/blast-web-release"
MIRROR = CONFIG / "main.git"
CURSOR = CONFIG / "main.cursor"
WORKTREE = CONFIG / "candidate"
REPO = "interest-protocol/blast-fun"
REF = "refs/remotes/origin/main"
CONTEXT = "Production partner API (Render)"
SCOPE = "interest-protocol"
PROJECT_ID = "prj_frlZoERr2mIHMvaRv65hQCTNhtcW"
CLI = str(CONFIG / "cli/node_modules/.bin/vercel")
DOMAINS = ("www.blast.fun", "blast.fun")
WORKSPACE = Path.home() / "blast-home"


def capture(*args):
    return subprocess.check_output(args, text=True, timeout=120).strip()


def git(*args):
    return capture("git", "-C", str(MIRROR), *args)


def provider(method, path):
    from provider import api
    return api(method, path)


def deployment(host_or_id):
    return provider("GET", f"/v13/deployments/{host_or_id}")


def commit_of(record):
    return record.get("meta", {}).get("githubCommitSha")


class ReleaseGateError(RuntimeError):
    pass


def require(condition, message):
    if not condition:
        raise ReleaseGateError(message)


def verify_project():
    project = provider("GET", f"/v9/projects/{PROJECT_ID}")
    require(
        project["name"] == "blast-v2"
        and project["link"]["repoId"] == 1469519870
        and project["link"]["productionBranch"] == "main"
        and project["autoAssignCustomDomains"] is False,
        "Expected the Blast production project with domain auto-assignment disabled",
    )


def live_deployment():
    www, apex = (deployment(domain) for domain in DOMAINS)
    require(
        www["id"] == apex["id"]
        and www["projectId"] == PROJECT_ID
        and www["target"] == "production"
        and www["readyState"] == "READY",
        "Production domains do not agree on the ready Blast deployment",
    )
    return www


def verify_live(deployment_id, sha):
    live = live_deployment()
    require(live["id"] == deployment_id and commit_of(live) == sha, "Live deployment or commit does not match")


def deployment_link(deployment_id):
    return f"https://vercel.com/{SCOPE}/blast-v2/{deployment_id.removeprefix('dpl_')}"


def status(sha, state, description, target=None):
    command = [
        "gh", "api", "--method", "POST", f"repos/{REPO}/statuses/{sha}",
        "-f", f"context={CONTEXT}", "-f", f"state={state}",
        "-f", f"description={description}", "--jq", ".id",
    ]
    if target:
        command.extend(["-f", f"target_url={target}"])
    print(f"{sha} GitHub {state} ({capture(*command)}) {description}", flush=True)


def run_step(run_dir, worktree, label, *command):
    print(f"{run_dir.name} {label}", flush=True)
    with (run_dir / f"{label}.log").open("w") as log:
        subprocess.run(
            command, cwd=worktree, stdout=log, stderr=subprocess.STDOUT,
            timeout=30 * 60 if label == "build" else 5 * 60, check=True,
        )


def report(path, sha, ingress):
    records = [
        json.loads(line) for line in path.read_text().splitlines()
        if line.startswith('{"gate":"partner-api-live"')
    ]
    require(len(records) == 1, "Expected exactly one partner API report")
    result = records[0]
    require(
        result["commit"] == sha
        and result["candidateIngress"] == ingress
        and result["passed"] is True
        and result["cleanupConfirmed"] is True
        and result["checks"],
        "Partner API report failed commit, ingress, fixture cleanup, or pass verification",
    )
    return len(result["checks"])


def release(run_dir, worktree, sha):
    verify_project()
    previous = live_deployment()
    require(commit_of(previous), "Live deployment has no recorded commit")
    # Stop an older queued commit from replacing a newer or unrelated live build.
    git("merge-base", "--is-ancestor", commit_of(previous), sha)

    link = {"projectId": PROJECT_ID, "orgId": previous["ownerId"], "projectName": "blast-v2"}
    (worktree / ".vercel").mkdir()
    (worktree / ".vercel/project.json").write_text(json.dumps(link))
    run_step(run_dir, worktree, "pull", CLI, "pull", "--environment=production", "--scope", SCOPE, "--yes")
    run_step(run_dir, worktree, "prepare", "python3", str(CONFIG / "prepare.py"))
    run_step(run_dir, worktree, "build", CLI, "build", "--prod", "--scope", SCOPE)
    compiled_checks = report(run_dir / "build.log", sha, "verifier-local-platform-simulation")

    run_step(
        run_dir, worktree, "stage", "env",
        f"BLAST_RELEASE_BUILD_LOG={run_dir / 'build.log'}", f"BLAST_RELEASE_VERCEL_CLI={CLI}",
        "python3", str(CONFIG / "publish.py"), previous["id"],
    )
    stage_log = (run_dir / "stage.log").read_text()
    urls = set(re.findall(r"https://(blast-v2-[a-z0-9]+-interest-protocol\.vercel\.app)\b", stage_log))
    require(len(urls) == 1, "Expected one staged deployment URL")
    candidate = deployment(urls.pop())
    require(
        candidate["id"] != previous["id"]
        and candidate["projectId"] == PROJECT_ID
        and candidate["target"] == "production"
        and candidate["readyState"] == "READY"
        and candidate["source"] == "cli"
        and commit_of(candidate) == sha
        and candidate["meta"]["githubCommitRef"] == "main",
        "Staged deployment does not match the tested artifact and commit",
    )

    verify_project()
    require(live_deployment()["id"] == previous["id"], "Production changed before promotion")
    write_atomically(run_dir.parent / "promotion.json", json.dumps({
        "previous": previous["id"], "candidate": candidate["id"],
    }))
    run_step(run_dir, worktree, "promote", CLI, "promote", candidate["id"], "--scope", SCOPE, "--yes")
    print(f"{sha} promoted {candidate['id']} (previous {previous['id']})", flush=True)

    verify_live(candidate["id"], sha)
    run_step(
        run_dir, worktree, "hosted", "node", "--env-file=.vercel/.env.production.local",
        "apps/web/scripts/partner-api-live/run.mjs", "--origin", "https://www.blast.fun",
    )
    hosted_checks = report(run_dir / "hosted.log", sha, "actual-hosted-ingress")
    verify_project()
    verify_live(candidate["id"], sha)
    print(f"{sha} {candidate['id']} compiled={compiled_checks} hosted={hosted_checks} cleanup=true", flush=True)
    return candidate["id"]


def write_atomically(path, content):
    temporary = path.with_suffix(".next")
    temporary.write_text(content)
    temporary.replace(path)


def attempt(sha, runs):
    subprocess.run(
        ["python3", str(WORKSPACE / ".agents/check-disk-headroom.py"), "4", str(Path.home())], check=True,
    )
    mem_kib = int(re.search(r"^MemAvailable:\s+(\d+)", Path("/proc/meminfo").read_text(), re.M)[1])
    pressure = re.search(r"^full avg10=(\S+)", Path("/proc/pressure/memory").read_text(), re.M)[1]
    require(mem_kib >= 4194304 and float(pressure) < 1, "Waiting for OVH memory headroom")

    run_dir = runs / str(time.time_ns())
    run_dir.mkdir(parents=True)
    status(sha, "pending", "OVH detected main; checking the production release")
    try:
        git("worktree", "add", "--detach", str(WORKTREE), sha)
        return release(run_dir, WORKTREE, sha)
    except (OSError, RuntimeError, subprocess.SubprocessError, ValueError, KeyError) as error:
        print(f"{sha} failed ({type(error).__name__}); see {run_dir}", flush=True)
        return None


def release_main():
    require(git("remote", "get-url", "origin") == f"https://github.com/{REPO}.git", "Unexpected Git origin")
    sha_cursor = CURSOR.read_text().strip()
    require(re.fullmatch(r"[a-f0-9]{40}", sha_cursor), "Invalid main cursor")
    git("fetch", "--no-tags", "origin", f"refs/heads/main:{REF}")
    head = git("rev-parse", REF)
    pending = git("rev-list", "--first-parent", "--reverse", f"{sha_cursor}..{head}").splitlines()
    if pending:
        require(git("rev-parse", f"{pending[0]}^1") == sha_cursor, "Main history changed past the release cursor")
    else:
        require(sha_cursor == head, "Main moved behind the release cursor")

    if WORKTREE.exists():
        git("worktree", "remove", "--force", str(WORKTREE))

    if not pending:
        return

    # Process one commit per service activation so each build gets its own timeout.
    sha = pending[0]
    runs = CONFIG / "runs" / sha
    result = runs / "result.json"
    promotion = runs / "promotion.json"
    if not result.exists():
        # Retry an interrupted promotion only while its original predecessor is live.
        unchanged = True
        if promotion.exists():
            previous = json.loads(promotion.read_text())["previous"]
            try:
                unchanged = live_deployment()["id"] == previous
            except ReleaseGateError:
                unchanged = False
        deployment_id = attempt(sha, runs) if unchanged else None
        write_atomically(result, json.dumps({"deployment": deployment_id}))
    deployment_id = json.loads(result.read_text())["deployment"]

    if WORKTREE.exists():
        git("worktree", "remove", "--force", str(WORKTREE))

    if deployment_id:
        target = deployment_link(deployment_id)
        try:
            verify_project()
            verify_live(deployment_id, sha)
        except ReleaseGateError:
            status(sha, "failure", "Production changed before GitHub status publication", target)
        else:
            status(sha, "success", "Compiled and www checks passed; fixtures cleaned; live SHA verified", target)
    elif promotion.exists():
        candidate = json.loads(promotion.read_text())["candidate"]
        status(sha, "failure", "Promotion or hosted verification failed; see OVH logs", deployment_link(candidate))
    else:
        status(sha, "failure", "Production release failed before promotion; see OVH logs")
    write_atomically(CURSOR, sha + "\n")


if __name__ == "__main__":
    os.umask(0o077)
    with (CONFIG / "release.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        release_main()
