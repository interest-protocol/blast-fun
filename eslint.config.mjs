import parser from "@typescript-eslint/parser";
import { defineConfig } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import outtrue from "outtrue";
import shared from "./scripts/eslint/non-web.mjs";

// Next/React rules apply only to the web app. Keep their parser out of
// scoped backend installs, which intentionally do not install Next.
const web = nextVitals.map((config) => ({ ...config, basePath: "apps/web" }));
// Shared browser adapters and feedback providers sit below the UI components.
const layers = ["src/components/ui-libraries", "src/components/blast-feel", "src/components/blast-ui", "src/components", "src/app"];
export default defineConfig([
  ...web,
  ...shared,
  {
    files: ["apps/web/{src,test}/**/*.{js,jsx,ts,tsx}"],
    languageOptions: {
      parser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { outtrue },
    settings: {
      outtrue: {
        alias: { "#web/": "src/" },
        primitives: "src/components/blast-ui",
      },
    },
    rules: {
      ...outtrue.configs.recommended.rules,
      "outtrue/one-way-imports": ["error", { layers }],
    },
  },
  // These catalog demos compose feature adapters, just like the app routes.
  {
    files: ["apps/web/src/components/blast-ui/{WalletMenuFrame.example.client,kit/catalog/BridgeLiveFrame}.tsx"],
    rules: {
      "outtrue/one-way-imports": ["error", { layers: ["src/components", "src/app"] }],
    },
  },
]);
