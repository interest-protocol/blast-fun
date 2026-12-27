# Shared page copies

How they work is in the header of `apps/web/src/lib/web-security/page-cache.ts`.

**Never put a CDN in front of Vercel.** Our proxy must run before the cache. Stored answers
carry no `Vary: Cookie`, so an outer CDN could serve one visitor's page to another.

## Before a page family goes on, and after a risky deploy

Run the check before you add a family to `BLAST_PAGE_CACHE`. Run it again after every
production deploy that touches `apps/web/src/proxy.ts`, `apps/web/next.config.ts` or a route
under `apps/web/src/app/(app)/(social)/shared-page/`. Use the build's own `vercel.app` address:
the password page of dev.blast.fun answers `no-store`.

```sh
node scripts/check-page-cache.mjs --origin <build address> --family <name>
```

The script sends made-up cookies, so also sign in by hand in Chrome on a shared copy, trade
and navigate. The page must not remount, and the next full load must be your own page.

## Turn it off

- **Fastest:** Vercel Instant Rollback. It serves the older deployment's own copies, which can
  be old until they rebuild.
- **Cleanest:** remove the family from `BLAST_PAGE_CACHE` and redeploy. That drops the copies.
