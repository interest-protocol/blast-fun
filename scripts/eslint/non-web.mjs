import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig, globalIgnores } from "eslint/config";
import nextTs from "eslint-config-next/typescript";
import sonarjs from "eslint-plugin-sonarjs";
import { backendLayout } from "./backend-layout.mjs";
import { knownNetwork, olderSafari, watchedRef } from "./browser-waits.mjs";
import { editInTheMiddle, screenWait } from "./test-waits.mjs";
import { guardedReads } from "./guarded-reads.mjs";
import { loadingWords } from "./loading-words.mjs";
import { sharedControls } from "./shared-controls.mjs";
import { ownFigures } from "./own-figures.mjs";
import { sharedPatterns } from "./shared-patterns.mjs";
import { ssrStyle } from "./ssr-style.mjs";
import { uiLanguage } from "./ui-language.mjs";
import sleepsAllowed from "./fixed-sleeps-allowed.json" with { type: "json" };

// Shared rules are identical for full-repository and scoped worker/core lint.

// `eslint --cache` keys on each plugin's meta name and version. An inline plugin without them is keyed by
// its namespace alone, so editing a rule or its legacy allowlist would keep every cached pass. Hash their sources.
//
// Every file a plugin's rules READ belongs in its own list, ledgers included, and a plugin
// gets its own hash rather than borrowing another's: `blast-text` first shipped reusing
// `blastUiVersion`, which hashes none of its files, so dropping an entry from its ledger
// left every cached pass valid and the rule silently did not re-run — proved by warming the
// cache, removing an entry and watching the run stay green while the uncached run reported
// it. `scripts/eslint-cache.test.mjs` is what stops the next rule repeating it.
export const PLUGIN_SOURCES = {
  "blast-ui": ["browser-waits.mjs", "loading-words.mjs", "own-figures.mjs", "own-figures-legacy.json", "shared-controls.mjs", "shared-controls-legacy.json", "shared-patterns.mjs", "shared-patterns-legacy.json", "ssr-style.mjs", "ssr-style-legacy.json", "watched-ref-legacy.json"],
  "blast-tests": ["test-waits.mjs"],
  "blast-text": ["ui-language.mjs", "ui-language-legacy.json"],
  "blast-data": ["guarded-reads.mjs", "../../packages/core/src/modules/database/transaction.ts", "../../packages/core/src/modules/database/modules.ts"],
};
const pluginVersion = (plugin) => createHash("sha256")
  .update(PLUGIN_SOURCES[plugin].map((file) => readFileSync(new URL(file, import.meta.url))).join("\0"))
  .digest("hex");
const blastUiVersion = pluginVersion("blast-ui");
const blastTestsVersion = pluginVersion("blast-tests");
const blastTextVersion = pluginVersion("blast-text");
const blastDataVersion = pluginVersion("blast-data");

// Package boundaries. Flat config replaces a rule's options instead of merging
// them, so each package gets exactly one no-restricted-imports block.
// ponytail: relative escapes are matched as text ("../web/...", "../apps/..."),
// not resolved; a package folder named web, workers or apps would false-positive.
const importSyntax = (patterns) => patterns.map(({ regex, message }) => ({
  selector: [
    `ImportExpression[source.value=/${regex.replaceAll("/", "\\/")}/]`,
    `ImportExpression[source.quasis.0.value.raw=/${regex.replaceAll("/", "\\/")}/]`,
    `CallExpression[callee.name='require'][arguments.0.value=/${regex.replaceAll("/", "\\/")}/]`,
  ].join(", "),
  message,
}));
const runtimePatterns = [
  {
    regex: "^(hono|@hono/[^/]+)(/|$)",
    message: "Use Effect HttpApi for Blast backend contracts.",
  },
  {
    caseSensitive: true,
    regex: "^effect($|/[a-z][^/]*$)",
    message: "Import each Effect module directly, for example effect/Effect or effect/http-api/HttpApi.",
  },
];
const boundary = (files, patterns = [], syntax = []) => {
  const restrictions = [...runtimePatterns, ...patterns];
  return {
    files,
    rules: {
      "no-restricted-imports": ["error", { patterns: restrictions }],
      "no-restricted-syntax": ["error", ...importSyntax(restrictions), ...syntax],
    },
  };
};
const backendImplementation = [
  { regex: "^@blast/backend-api(/|$)", message: "Call the Render backend over HTTP." },
  { regex: "^(\\.\\.?/)*\\.\\./(apps/)?backend-api/src(/|$)", message: "Call the Render backend over HTTP." },
];
const webPatterns = [
  ...backendImplementation,
  { regex: "^#workers/", message: "apps/web must not import from apps/workers." },
  { regex: "^@blast/workers(/|$)", message: "apps/web must not import from apps/workers." },
  { regex: "^(\\.\\.?/)*\\.\\./(apps/)?workers(/|$)", message: "apps/web must not import from apps/workers." },
];
const webSourcePatterns = [
  ...webPatterns,
  { regex: "^zod(/|$)", message: "Import it from @blast/core/lib/zod.ts. The web app's own copy of Zod is a second download on every page that uses it." },
];
const activeWalletPatterns = [
  ...webSourcePatterns,
  {
    regex: "(^|/)(privy-embedded-wallet|privy-sui-wallet|bridge-signers)([.]tsx?)?$",
    message: "Use useActiveWallet for the wallet selected in the account menu. Embedded signing belongs in the wallet adapters.",
  },
];
const walletAdapterFiles = [
  "**/*.test.*",
  "apps/web/src/components/social/AccountSwitchItems.tsx",
  "apps/web/src/components/social/coins/signers.tsx",
  "apps/web/src/components/mission-control/privy-sui-wallet.ts",
  "apps/web/src/components/launchpad/transaction/{LaunchpadWalletBridge.tsx,bridge-signers.ts,signer.ts}",
  "apps/web/src/components/launchpad/transaction/ActiveSessionSignerProvider.tsx",
  "apps/web/src/components/launchpad/trade/CoinTradeSignerProvider.tsx",
  "apps/web/src/components/social/coins/load-privy-key.ts",
];
const activeWalletScreens = [
  ...activeWalletPatterns,
  {
    regex: "(^|/)auth/privy-session([.]tsx?)?$|^@privy-io/",
    message: "Use the menu-selected active wallet. Only signer adapters access the raw Privy session.",
  },
];
// These name a list `wallets` without choosing a signer from it: they check that an address belongs to the
// account, or hold a launch's own list of wallets.
const walletListReaders = [
  "apps/web/src/components/social/coins/WalletFundingSwitch.tsx",
  "apps/web/src/components/social/launch/FirstBuyBalance.tsx",
  "apps/web/src/components/social/launch/LaunchForm.tsx",
  "apps/web/src/components/social/launch/LaunchReviewForm.tsx",
];
const webAlias = { regex: "^(@/|#web/)", message: "Use your package's alias or @blast/core/<path>.ts; web imports stay in apps/web." };

const backendPatterns = [
  webAlias,
  { regex: "^@blast/backend-api(/|$)", message: "Use relative imports inside the backend so layer boundaries apply." },
  { regex: "^(next|react|react-dom|@blast/(web|workers)|#workers)(/|$)", message: "The Render backend cannot depend on a frontend or worker." },
  { regex: "^(\\.\\.?/)*\\.\\./(apps/)?(web|workers)(/|$)", message: "The Render backend cannot depend on another app." },
];

const workerPatterns = [
  ...backendImplementation,
  webAlias,
  { regex: "^@blast/web(/|$)", message: "apps/workers must not import from apps/web." },
  { regex: "^(\\.\\.?/)*\\.\\./(apps/)?web(/|$)", message: "apps/workers must not import from apps/web." },
];

const boundaries = [
  boundary(["{apps,packages}/**/*.{js,mjs,cjs,jsx,ts,tsx}"]),
  boundary(["packages/core/**"], [
    ...backendImplementation,
    { regex: "^(next|react|react-dom|server-only|client-only)(/|$)", message: "packages/core must not depend on Next or React." },
    webAlias,
    { regex: "^#workers/", message: "packages/core must not import from apps/*." },
    { regex: "^@blast/(web|workers)(/|$)", message: "packages/core must not import from apps/*." },
    { regex: "^(\\.\\.?/)*\\.\\./apps(/|$)", message: "packages/core must not import from apps/*." },
    { regex: "^(@blast|(\\.\\.?/)*\\.\\.)/server(/|$)", message: "packages/core must not import from packages/server." },
  ]),
  boundary(["apps/workers/**"], workerPatterns),
  {
    ...boundary(["apps/workers/{src,scripts}/**"], [
      ...workerPatterns,
      { regex: "^(@blast|(\\.\\.?/)*\\.\\./packages)/server(/|$)", message: "The workers' image has no packages/server. Shared code belongs in packages/core." },
    ]),
    ignores: ["**/*.test.*"],
  },
  boundary(["apps/web/**"], webPatterns),
  boundary(["apps/web/src/**"], webSourcePatterns),
  {
    ...boundary(["apps/web/src/{app,components}/**/*.{ts,tsx}"], activeWalletPatterns),
    ignores: walletAdapterFiles,
  },
  {
    ...boundary(["apps/web/src/components/{social/{trade,commit,create,launch,coins},vesting,launchpad/{trade,theses,migration}}/**/*.{ts,tsx}"], activeWalletScreens, [
      {
        selector: "MemberExpression[property.name='wallets'], ObjectPattern > Property[key.name='wallets']",
        message: "Linked wallets are account inventory. Use useActiveWallet for a transaction.",
      },
    ]),
    ignores: [...walletAdapterFiles, ...walletListReaders],
  },
  boundary(walletListReaders, activeWalletScreens),
  {
    ...boundary(["packages/server/src/**"], backendImplementation),
    // This integration test exercises the server use case through the backend HTTP handler.
    ignores: ["packages/server/src/modules/analytics/activity.integration.test.ts"],
  },
  boundary(["apps/backend-api/src/**"], backendPatterns),
  boundary(["apps/backend-api/src/data/api/**"], [
    ...backendPatterns,
    { regex: "^(\\./)*(\\.\\./|@blast/server(/|$))", message: "An HTTP contract uses its own files and shared core types. It cannot depend on backend handlers or services." },
  ]),
  boundary(["apps/backend-api/src/features/**"], [
    ...backendPatterns,
    { regex: "^(\\./)*\\.\\./", message: "Feature dependencies are composed in src/app. Keep imports within the feature." },
  ]),
  boundary(["apps/backend-api/src/features/market/**"], [
    ...backendPatterns,
    { regex: "^(\\./)*\\.\\./(?!\\.\\./data/api/(Api[.]ts|market/[^/]+)$)", message: "Market can import its HTTP contract and the root API. Compose dependencies across features in src/app." },
  ]),
  boundary(["apps/backend-api/src/features/health/**"], [
    ...backendPatterns,
    { regex: "^(\\./)*\\.\\./(?!\\.\\./data/api/(Api[.]ts|health/[^/]+)$)", message: "Health can import its HTTP contract and the root API. Compose dependencies across features in src/app." },
  ]),
  ...["cron", "hints", "operators", "private", "reads"].map((feature) =>
    boundary([`apps/backend-api/src/features/${feature}/**`], [
      ...backendPatterns,
      {
        regex: `^(\\./)*\\.\\./(?!\\.\\./data/api/${feature}/[^/]+$)`,
        message: "A feature can import its HTTP contract. Compose dependencies across features in src/app.",
      },
    ]),
  ),
];

// A fixed sleep then an assertion fails when the host is busy. Wait for the
// condition with `waitFor` (apps/web/test/fixtures/social/test-dom.ts). The
// files listed in fixed-sleeps-allowed.json predate this rule: remove a file
// from the list when it is converted, never add one. A test of real timers
// may disable the rule on its line, with the reason.
const sleepMessage = "Wait for a condition with waitFor from test/fixtures/social/test-dom.ts, not a fixed sleep: a busy host makes fixed sleeps flaky.";
export const fixedSleepSyntax = [
  { selector: "NewExpression[callee.name='Promise'] CallExpression[callee.name='setTimeout']", message: sleepMessage },
  { selector: "NewExpression[callee.name='Promise'] CallExpression[callee.property.name='setTimeout']", message: sleepMessage },
  { selector: "ImportExpression[source.value=/^(node:)?timers\\/promises$/]", message: sleepMessage },
  { selector: "ImportDeclaration[source.value=/^(node:)?timers\\/promises$/]", message: sleepMessage },
];
// Git takes its repository from the environment before it takes it from `cwd`, so every
// scan under `scripts/` asks Git through `eslint/git-env.mjs`, which strips those variables
// and requires a `cwd`. A scan pointed at another checkout does not fail: it returns a
// shorter list, which is how a check passes by reading the wrong tree.
//
// Asked of the parser rather than of the text, because the text version of this rule was
// written first and a review walked six everyday shapes past it: `execSync('git ls-files')`,
// a backtick `` `git` ``, `spawn('sh', ['-c', 'git ls-files'])`, a `const GIT = 'git'`, a
// comment between the paren and the argument, and `/usr/bin/git`. Naming Git as a command
// means writing its name as a string, so the string is what this matches, wherever it sits.
// Prose that opens with "git " is matched too — the two tests below this rule had to be
// retitled — and that is the trade: the alternative is deciding from the syntax around a
// string whether it is a command, which is the guessing this rule exists to replace.
// Reword the prose.
//
// What it misses, so nobody re-derives it: git when git is not the string's first word —
// `sh -c 'cd apps && git ls-files'`, `'GIT_DIR=x git status'`, a leading space,
// `'env git status'` — and a name built at run time, `` `${tool} ls-files` `` or
// `'g' + 'it'`. Each needs a shell string or an assembled command, and a scan here has no
// reason to write one. The four `.sh` files under `scripts/` are outside ESLint; none names
// git today. `scripts/git-env.test.mjs` pins the wiring, since flat config lets a later
// block replace a rule's options outright.
const gitMessage = "Ask Git through { git } from scripts/eslint/git-env.mjs, which strips GIT_DIR and its relatives and requires a cwd. A raw git reads whichever repository the environment points at, and a scan pointed elsewhere returns a shorter list instead of failing.";
const GIT_COMMAND = String.raw`/^(?:\S*\/)?git(?:\s|$)/`;
export const gitCommandSyntax = [
  { selector: `Literal[value=${GIT_COMMAND}]`, message: gitMessage },
  { selector: `TemplateElement[value.cooked=${GIT_COMMAND}]`, message: gitMessage },
];
const gitThroughHelper = {
  files: ["scripts/**/*.{js,mjs,cjs,ts}"],
  // The helper itself, and the one script that builds its environment from nothing rather
  // than inheriting one: PATH, LC_ALL and the GIT_CONFIG pins, so GIT_DIR cannot reach it.
  ignores: ["scripts/eslint/git-env.mjs", "scripts/export-public-snapshot.mjs"],
  rules: { "no-restricted-syntax": ["error", ...gitCommandSyntax] },
};

// Flat config replaces a rule's options, so web tests repeat the web boundary's syntax entries.
const fixedSleeps = {
  files: ["apps/web/**/*.test.tsx"],
  ignores: sleepsAllowed,
  rules: { "no-restricted-syntax": ["error", ...importSyntax([...runtimePatterns, ...webSourcePatterns]), ...fixedSleepSyntax] },
};

export default defineConfig([
  ...nextTs,
  {
    files: ["**/*.{js,mjs,cjs,jsx,ts,tsx}"],
    plugins: { sonarjs },
    rules: { "sonarjs/cognitive-complexity": ["error", 15] },
  },
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports", disallowTypeAnnotations: false }],
      "@typescript-eslint/no-import-type-side-effects": "error",
    },
  },
  {
    files: ["apps/backend-api/{src,test}/**/*.ts"],
    rules: {
      curly: ["error", "all"],
      "padding-line-between-statements": [
        "error",
        { blankLine: "always", prev: "import", next: "*" },
        { blankLine: "any", prev: "import", next: "import" },
        { blankLine: "always", prev: "*", next: "function" },
        { blankLine: "always", prev: "function", next: "*" },
        { blankLine: "always", prev: "*", next: "export" },
        { blankLine: "always", prev: "export", next: "*" },
      ],
    },
  },
  {
    files: ["apps/web/src/**/*.tsx"],
    ignores: ["**/*.test.tsx"],
    plugins: { "blast-ui": { meta: { name: "blast-ui", version: blastUiVersion }, rules: { "known-network": knownNetwork, "older-safari": olderSafari, "watched-ref": watchedRef, "loading-words": loadingWords, "own-figures": ownFigures, "shared-controls": sharedControls, "shared-patterns": sharedPatterns, "ssr-style": ssrStyle } } },
    rules: { "blast-ui/known-network": "error", "blast-ui/older-safari": "error", "blast-ui/watched-ref": "error", "blast-ui/loading-words": "error", "blast-ui/own-figures": "error", "blast-ui/shared-controls": "error", "blast-ui/shared-patterns": "error", "blast-ui/ssr-style": "error" },
  },
  {
    // A style written as an attribute or as cssText is dropped by the CSP, in a hook as much as in a component.
    files: ["apps/web/src/**/*.ts"],
    ignores: ["**/*.test.ts"],
    plugins: { "blast-ui": { meta: { name: "blast-ui", version: blastUiVersion }, rules: { "known-network": knownNetwork, "older-safari": olderSafari, "watched-ref": watchedRef, "loading-words": loadingWords, "own-figures": ownFigures, "ssr-style": ssrStyle } } },
    rules: { "blast-ui/known-network": "error", "blast-ui/older-safari": "error", "blast-ui/watched-ref": "error", "blast-ui/loading-words": "error", "blast-ui/own-figures": "error", "blast-ui/ssr-style": "error" },
  },
  {
    // Presale payments still use it. They move to anyAbort once #1947, which changes the same files, is in; then this block goes.
    files: ["apps/web/src/components/social/commit/{CommitHost.tsx,commit-payment.ts,use-commit-swap.ts}"],
    rules: { "blast-ui/older-safari": "off" },
  },
  {
    files: ["{apps,packages}/**/*.{test,spec}.{ts,tsx}"],
    plugins: { "blast-tests": { meta: { name: "blast-tests", version: blastTestsVersion }, rules: { "edit-in-the-middle": editInTheMiddle, "screen-wait": screenWait } } },
    rules: { "blast-tests/edit-in-the-middle": "error", "blast-tests/screen-wait": "error" },
  },
  {
    // These still write a wait, and open changes are rewriting them: presale payments (#1491) and the Bridge form.
    // Take a file off this list with the change that settles it.
    files: [
      "apps/web/src/components/social/bridge/BridgeOutForm.tsx",
      "apps/web/src/components/social/commit/CommitPanel.tsx",
      "apps/web/src/components/social/commit/payment-status.ts",
      "apps/web/src/components/social/commit/use-commit-swap.ts",
      "apps/web/src/components/social/sign-in-gate.ts",
    ],
    rules: { "blast-ui/loading-words": "off" },
  },
  {
    // Keep implementation detail out of the interface. An ESLint rule rather than a text
    // scan, because only the parser can tell JSX copy from the code beside it; four
    // rounds of a regex version each closed the shapes a review cited and opened others.
    // `.ts` as well as `.tsx`: the error maps that build a screen's copy are plain modules.
    files: ["apps/web/src/**/*.ts", "apps/web/src/**/*.tsx",
      "packages/core/src/lib/public-error-messages.ts",
      "packages/core/src/modules/social/contracts/errors.ts",
      "packages/core/src/modules/presale/contracts/errors.ts"],
    ignores: ["**/*.test.ts", "**/*.test.tsx", "**/test/**", "**/tests/**", "**/*fixture*"],
    plugins: { "blast-text": { meta: { name: "blast-text", version: blastTextVersion }, rules: { "ui-language": uiLanguage } } },
    rules: { "blast-text/ui-language": "error" },
  },
  {
    // Tests hand the guard statements it must refuse.
    files: ["{packages,apps}/*/src/**/*.ts"],
    ignores: ["**/*.test.ts"],
    plugins: { "blast-data": { meta: { name: "blast-data", version: blastDataVersion }, rules: { "guarded-reads": guardedReads } } },
    rules: { "blast-data/guarded-reads": "error" },
  },
  { settings: { next: { rootDir: "apps/web/" } } },
  {
    // Server code reads parsed settings, never the environment (U8, #779).
    files: [
      "packages/core/src/**/*.{ts,tsx}",
      "packages/server/src/**/*.{ts,tsx}",
      "apps/backend-api/src/**/*.ts",
      "apps/web/src/**/*.{ts,tsx}",
    ],
    ignores: [
      "**/*.test.{ts,tsx}",
      "**/test/**",
      // Entry and config modules: they parse the environment once at boot.
      "apps/backend-api/src/app/api/config.ts",
      "apps/backend-api/src/app/hints/config.ts",
      "packages/server/src/config/runtime-config.ts",
      "packages/server/src/private/relay-config.ts",
      "apps/web/src/lib/server-config.ts",
      // NEXT_PUBLIC_* reads stay literal so Next inlines them in browser bundles.
      "apps/web/src/lib/site.ts",
      "apps/web/src/components/analytics/activity-enabled.ts",
      "apps/web/src/components/launchpad/trade/orders/order-fee.ts",
      // Core defaults that web and the workers still pass through as `environment = process.env`.
      "packages/core/src/lib/redis.ts",
      "packages/core/src/lib/web-security/gate-cookie.ts",
      "packages/core/src/lib/web-security/rate-limits.ts",
      "packages/core/src/modules/database/pool-settings.ts",
      "packages/core/src/modules/database/topology.ts",
      "packages/core/src/modules/launchpad-coin/signing-chain.ts",
      "packages/core/src/modules/launchpad-contract/provenance.ts",
      "packages/core/src/modules/presale/deployment/service.ts",
      "packages/core/src/modules/presale/rewards/waiting.ts",
      "packages/core/src/modules/read-routing/blast-infra.ts",
      "apps/workers/src/modules/social/claims/launch.ts",
      "packages/core/src/modules/social/create/test-quote.ts",
      "packages/core/src/modules/web-security/route-limits.ts",
      "packages/core/src/modules/web-security/traffic-rate-limits.ts",
      // Flags: read live by web and the API alike.
      "packages/core/src/lib/launch-flags.ts",
      "packages/core/src/lib/social-flag.ts",
      "packages/core/src/lib/metrics.ts",
      "apps/web/src/lib/experience.ts",
      // Server files web or the hints process also loads: they must not import the API's runtime config.
      "packages/server/src/lib/site-origin.ts",
      "packages/server/src/modules/launch-assets/store.ts",
      "packages/server/src/modules/mission-control/maintenance/repository.ts",
      "packages/server/src/modules/partner-api-keys/recognition.ts",
    ],
    rules: {
      "no-restricted-properties": ["error", {
        object: "process",
        property: "env",
        message: "Read the parsed settings instead: runtimeConfig() or backendConfig in the API, webConfig() (apps/web/src/lib/server-config.ts) or relayConfig() in web; only boot parses the environment.",
      }],
    },
  },
  ...boundaries,
  ...backendLayout,
  fixedSleeps,
  gitThroughHelper,
  globalIgnores([
    "**/.next/**",
    "**/.next-catalog/**",
    "**/.vercel/**",
    "**/out/**",
    "**/tmp/**",
    // The design boards' own runtime (bundled React and the board engine), served only to view a board.
    "docs/design-system/boards/*/support.js",
  ]),
]);
