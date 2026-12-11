/**
 * One check means verified everywhere: the kit's `VerifiedMark`, a coin's `CoinVerifiedMark` and an
 * account's `VerifiedBadge` all draw this path — a 24-unit circle with the check knocked out of it
 * (`fill-rule: evenodd`), so the check shows the surface behind rather than a painted colour.
 *
 * It lives in its own module, with no imports, because `Icons.tsx` draws it too. `icons-coin.tsx`
 * re-exports `coin-brand.ts`, which builds a module-level `Map` and pulls in `@mysten/sui/utils` and the
 * core coin tables, and it carries a stylesheet. `apps/web/package.json` declares no `sideEffects`, so
 * none of that tree-shakes away. Importing the constant from there would load it on the routes that
 * reach `Icons.tsx` but never `icons-coin.tsx`: the `(launchpad)` layout, both `not-found` pages,
 * `privacy` and `terms`.
 */
export const VERIFIED_CHECK_PATH = "M12 0a12 12 0 1 0 0 24a12 12 0 1 0 0-24ZM10.2 17.1 5.4 12.3l1.8-1.8 3 3 6.6-6.7 1.8 1.8z";
