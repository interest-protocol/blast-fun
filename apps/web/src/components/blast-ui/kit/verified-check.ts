/**
 * One check means verified everywhere: the kit's `VerifiedMark`, a coin's `CoinVerifiedMark` and an
 * account's `VerifiedBadge` all draw this path — a 24-unit circle with the check knocked out of it
 * (`fill-rule: evenodd`), so the check shows the surface behind rather than a painted colour.
 *
 * It lives in its own module, with no imports, because `Icons.tsx` draws it too and that file reaches
 * most of the app: importing it from a module that carries a stylesheet would put that stylesheet into
 * the import graph everywhere, and CSS order here follows the import graph (see `apps/web/AGENTS.md`).
 */
export const VERIFIED_CHECK_PATH = "M12 0a12 12 0 1 0 0 24a12 12 0 1 0 0-24ZM10.2 17.1 5.4 12.3l1.8-1.8 3 3 6.6-6.7 1.8 1.8z";
