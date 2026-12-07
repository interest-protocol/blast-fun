# Automatic production web release

The OVH user timer `blast-web-release.timer` follows the first-parent history of
`interest-protocol/blast-fun:main`. On each new commit it reports **Production
partner API (Render)** on GitHub. Commits from a batch are processed in order.
The cursor advances after GitHub accepts the final status. A failed release is
recorded on its own commit so subsequent merges can still release.
The result is saved before GitHub publication so a status retry can reuse the
finished release.

OVH uses the existing private `~/.config/blast-web-release` operator
configuration and the restricted Render fixture verifier. It builds in a fresh
detached worktree, checks the compiled app and fixture cleanup, and scans the
prebuilt output for credentials before staging it. Vercel Git builds are disabled
in `apps/web/vercel.json`. Keep **Auto-assign Custom Production Domains** off in
the Vercel production environment. The runner refuses to promote if that setting
is enabled or a domain has moved during the build.

Only the staged deployment of the checked artifact is promoted. The runner
checks both domain mappings and the exact commit before and after the
`www.blast.fun` partner test. GitHub success requires both reports to pass
with fixture cleanup confirmed. A failed hosted check leaves the deployment
visible as a failed release for operator investigation.

## OVH setup and diagnosis

Install the unit files under `~/.config/systemd/user` and `automatic.py` in the
private release directory. Keep the existing provider, preparation and
publishing scripts there. The publisher must honor `BLAST_RELEASE_BUILD_LOG`
as the input build log and `BLAST_RELEASE_VERCEL_CLI` as the executable.
It stages using `--prod --prebuilt --skip-domain`. Install the pinned Vercel
CLI in the private directory before enabling the timer.

```sh
npm install --prefix "$HOME/.config/blast-web-release/cli" \
  --save-exact --ignore-scripts --no-audit --no-fund vercel@68.6.0
```

Initialize `main.git` in the private directory as a bare repo with the HTTPS
GitHub origin. Seed `main.cursor` once with the already verified live commit
on main. Enable the timer with
`systemctl --user enable --now blast-web-release.timer`.

Use `journalctl --user -u blast-web-release.service` for the detected commits,
steps and GitHub status IDs. Per-attempt logs are private under
`~/.config/blast-web-release/runs/<sha>/<attempt>`. If a failed commit needs
another release, fix the cause and merge through the normal queue. An
interrupted attempt without a saved result is eligible to run again.

The timer is the production promoter. Before an emergency manual promotion or
rollback, stop the timer and wait for any active release service to finish.
Reconcile the current production deployment and the cursor before restarting
the timer. The Vercel promotion API has no compare-and-swap for the current
deployment, so manual promotions must use this procedure.

The existing production build and verifier run only for reviewed commits on
protected main. Changes to the build command and verifier are production release
changes and require review with that authority in mind. The production database
continues to use the restricted Render fixture login.

The private `promotion.json` records the checked candidate and its predecessor
before promotion. If a release is interrupted after the candidate takes traffic
and before hosted verification is recorded, the timer reports a failure for that
commit without promoting it again.
