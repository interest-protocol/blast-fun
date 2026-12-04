import { fileURLToPath } from "node:url";
import { deploymentIdentity } from "@blast/core/lib/config/deployment-identity.ts";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

/**
 * The dev component catalog (`src/app/dev/ui`, Jose 2026-12-03) is named `page.dev.tsx`, so it is a
 * route only in `next dev` and on non-production Vercel builds (dev.blast.fun, behind its password).
 * Production builds, and every local production build, leave it out. Its pages also 404 themselves
 * wherever `catalogEnabled` says off.
 *
 * Which deployment this is comes from `deploymentIdentity`, because that module owns the Vercel
 * identity variables and nothing else may read them (`scripts/deployment-identity-readers.test.mjs`):
 * one place decides what production means, so a build cannot disagree with the running app about
 * it. It is asked only once `VERCEL` says this is a Vercel build, so a local build never reaches
 * it and `next build` here needs no deployment variables at all.
 */
function withDevPages(phase: string): readonly string[] {
  const devBuild = phase === PHASE_DEVELOPMENT_SERVER || (process.env.VERCEL === "1" && !deploymentIdentity(process.env).production);
  return devBuild ? ["tsx", "ts", "jsx", "js", "dev.tsx"] : ["tsx", "ts", "jsx", "js"];
}

const nextConfig = (phase: string): NextConfig => ({
  pageExtensions: [...withDevPages(phase)],
  reactCompiler: true,
  async redirects() {
    return [
      { source: "/mission", destination: "/", permanent: true },
      { source: "/closed", destination: "/", permanent: true },
      // The previous site's coin addresses: a coin type opens its coin page, a retired ID gets its not-found page.
      { source: "/token/:key", destination: "/coin/:key", permanent: true },
      { source: "/meme/:key", destination: "/coin/:key", permanent: true },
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
      "../../packages/server/assets/launchpad/coin-share-background.jpg",
      "./public/blast-ui/coins/{sui,usdc}.svg",
      "./public/blast-ui/coins/v1-*.jpg",
      "../../packages/server/assets/mission-control/fonts/Inter-{Bold,ExtraBold,Black}.ttf",
    ],
  },
  allowedDevOrigins: ["127.0.0.1"],
  devIndicators: false,
  experimental: {
    cpus: 1,
    // A page visited in the last 30 s opens from the router's cache instead of
    // waiting on the server again (Home and Portfolio back and forth). Live
    // reads on the pages keep their figures current.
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
