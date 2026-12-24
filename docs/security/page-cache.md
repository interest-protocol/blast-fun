# Shared page copies: operator steps

Why shared copies work the way they do, and their rules, are in the header of
`apps/web/src/lib/web-security/page-cache.ts`. Tests pin the rules:
`apps/web/src/lib/web-security/page-cache.test.ts` and
`apps/web/src/proxy-page-cache.test.ts`.

## Switch

`BLAST_PAGE_CACHE` is a comma-separated list of families (`PAGE_CACHE_FAMILIES`
in `page-cache.ts`). Empty turns every family off. An unknown name fails the
build. Only a family with a twin route changes anything (today `home` and
`bonding`). A change is live only after a redeploy started after the variable
is saved.

## Before a family goes on

1. Run the check against the dev build's own `vercel.app` address
   (dev.blast.fun's password page answers `no-store`), and paste the output in
   the PR. U2, U3, U5 and U8 must pass.

   ```
   node scripts/check-page-cache.mjs --origin <dev build address> --family <name>
   ```

2. By hand in Chrome on the dev build: on a shared copy, sign in, trade and
   navigate. The page does not remount, the header keeps its size, and the
   next full load is strict (`blast_member` set). The script sends made-up
   cookies only, so it cannot cover this.
3. Check the first paint's numbers on the live build: they refetch at once.

`coin` and `presale` have no twin yet. Before adding one, make these live after
load: a curve's raised amount and progress, the opening round's pot, a trading
sale's "Since launch", and the trade panel's "Try again" without
`router.refresh()`. Also decide what a browser that refuses cookies sees on a
kind flip.

## After a deploy

Run the check again after every production deploy that touches
`apps/web/src/proxy.ts`, `apps/web/next.config.ts` or a twin route under
`apps/web/src/app/(app)/(social)/shared-page/`.

## Hosting

The proxy must run before Vercel's cache. Never put a CDN in front of Vercel:
stored answers carry no `Vary: Cookie`.

## Rollback

- Fastest: Vercel Instant Rollback. It serves the older deployment's own
  copies, which can be old until their first rebuild.
- Switch: remove the family from `BLAST_PAGE_CACHE` and redeploy. A redeploy
  drops the stored copies.
