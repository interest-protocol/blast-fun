# Production web release

**The timer is off, so a merge to `main` publishes nothing** (Jose, 2026-12-30). Each web release
is started by hand, on Jose's word. Do not turn the timer on without his word.

When it is on, the user timer `blast-web-release.timer` on our OVH server follows `main`. For each
new commit the runner has Vercel build that exact commit, checks the partner API on the staged site,
promotes it, checks the live site and reports **Production partner API (Render)** on GitHub.
A failed release is recorded on its commit and later merges still release.

A staged site has its own vercel.app address and none of our domains. The build itself searches its output for
credentials, so a hit fails the build and no site exists. If one is found later, delete that
deployment in Vercel, replace the credential at its owner, then release the fix.

Vercel's own Git builds are off, and **Auto-assign Custom Production Domains** must stay
off: the runner refuses to promote otherwise.

## Diagnose

- `journalctl --user -u blast-web-release.service` shows commits, steps and results.
- Each attempt's logs are in `~/.config/blast-web-release/runs/<sha>/<attempt>`.
- Fix a failed commit by merging the fix. An attempt interrupted before it saved a result
  runs again by itself; one interrupted after promotion is reported as failed and is not
  promoted twice.

## Promote or roll back by hand

1. Stop the timer and wait until `blast-web-release.service` is not running. Vercel has no
   guard against two promotions at once.
2. Promote. `runs/<sha>/promotion.json` names the deployment that was live before.
3. Set `main.cursor` to the newest commit the timer must not release, because it releases
   every commit after it. Do this with the timer off too, so the record matches the live site.

## Set up a new host

1. Install the unit files in `~/.config/systemd/user`, and `automatic.py` beside the provider
   and prepare scripts in the private `~/.config/blast-web-release`. Those scripts and
   their credentials are not in this repository.
2. Install the pinned CLI:

   ```sh
   npm install --prefix "$HOME/.config/blast-web-release/cli" \
     --save-exact --ignore-scripts --no-audit --no-fund vercel@68.6.0
   ```

3. Create `main.git` there as a bare clone, and write the live commit into `main.cursor`.
4. Only on Jose's word: `systemctl --user enable --now blast-web-release.timer`
