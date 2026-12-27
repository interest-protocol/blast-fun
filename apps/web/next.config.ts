import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

import { deploymentIdentity } from "@blast/core/lib/config/deployment-identity.ts";

/**
 * The dev component catalog (`src/app/dev/ui`, Jose 2026-12-03) is named `page.dev.tsx`, so it is a
 * route only in `next dev`, on non-production Vercel builds (dev.blast.fun, behind its password) and
 * in the catalog check's own build (`BLAST_CATALOG_BUILD=1`, written to `.next-catalog`). Production
 * builds, and every other local production build, leave it out. Its pages also 404 themselves
 * wherever `catalogEnabled` says off.
 */
const CATALOG_BUILD = process.env.BLAST_CATALOG_BUILD === "1";

function isDevBuild(phase: string): boolean {
  return phase === PHASE_DEVELOPMENT_SERVER || CATALOG_BUILD || (process.env.VERCEL === "1" && !deploymentIdentity(process.env).production);
}

function withDevPages(phase: string): readonly string[] {
  return isDevBuild(phase) ? ["tsx", "ts", "jsx", "js", "dev.tsx"] : ["tsx", "ts", "jsx", "js"];
}

const nextConfig = (phase: string): NextConfig => ({
  pageExtensions: [...withDevPages(phase)],
  // The menus link to `/portfolio` only in a build that has the page. Drop this once production has it too.
  env: { NEXT_PUBLIC_TRADE_PAGE: isDevBuild(phase) ? "1" : "" },
  ...(CATALOG_BUILD ? { distDir: ".next-catalog" } : {}),
  reactCompiler: true,
  turbopack: {
    rules: {
      "**/zod/v4/locales/index.js": { condition: "browser", loaders: [fileURLToPath(new URL("./scripts/english-only-zod.cjs", import.meta.url))] },
    },
    ...(phase === PHASE_DEVELOPMENT_SERVER && process.env.E2E_HEADER_SIGN_IN === "1" ? {
      resolveAlias: { "#web/components/presale/providers/PrivySessionRuntime.tsx": "./e2e/stub/header-privy.tsx" },
    } : {}),
  },
  async redirects() {
    return [
      { source: "/mission", destination: "/", permanent: true },
      { source: "/closed", destination: "/", permanent: true },
      // Presales have no list page: each is a row on Home until it trades (Jose, 2026-12-22).
      { source: "/presale", destination: "/", permanent: false },
      // Competitions are off the site for now (Jose, 2026-12-25); the pages are kept on the branch keep/competitions.
      { source: "/competitions/:path*", destination: "/", permanent: false },
      // The previous site's coin addresses: a coin type opens its coin page, a retired ID gets its not-found page.
      { source: "/token/:key", destination: "/coin/:key", permanent: true },
      { source: "/meme/:key", destination: "/coin/:key", permanent: true },
      // Pages of the site before the 2026-12-24 release, still in bookmarks and shared links.
      { source: "/bonding", destination: "/", permanent: false },
      { source: "/portfolio/:page(claims|rewards|vestings)", destination: "/claims", permanent: false },
      { source: "/portfolio/:path+", destination: "/", permanent: false },
      // The Portfolio page takes that address over in a build that has it. There it first stood at `/trade`.
      isDevBuild(phase) ? { source: "/trade", destination: "/portfolio", permanent: false } : { source: "/portfolio", destination: "/", permanent: false },
    ];
  },
  async rewrites() {
    return {
      // Serve the image before Next considers the API catch-all.
      beforeFiles: [{ source: "/api/og", destination: "/social-card.png" }],
    };
  },
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
  outputFileTracingIncludes: {
    "/coin/*/share-image": [
      "./public/blast-ui/coins/*.{svg,jpg,png,webp}",
      "../../packages/server/assets/mission-control/fonts/Inter-{Bold,ExtraBold,Black,BlackItalic}.ttf",
    ],
  },
  allowedDevOrigins: ["127.0.0.1"],
  devIndicators: false,
  experimental: {
    cpus: 1,
    // A cold next start otherwise evaluates every page and image route alongside
    // the first request. Minimal-mode servers already skip that eager pass.
    // Drop this override when an isolated Home visit no longer loads unrelated routes.
    preloadEntriesOnStart: false,
    // A page visited in the last 30 s opens from the router's cache instead of
    // waiting on the server again. Live reads on the pages keep their figures
    // current. A page that reads all its data in the browser says 5 minutes
    // itself (`unstable_dynamicStaleTime`: Home, Leaderboard, Notifications, Settings).
    staleTimes: { dynamic: 30 },
  },
  // The Blast SDK's Meme template reads its WASM beside its Node entry, so
  // that package must load from node_modules rather than the server bundle.
  serverExternalPackages: ["@resvg/resvg-js", "@mysten/move-bytecode-template"],
  images: {
    unoptimized: true,
    remotePatterns: [
      { protocol: "https", hostname: "pbs.twimg.com" },
    ],
  },
});

export default nextConfig;
