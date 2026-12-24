import "server-only";

import { LAUNCH_CATALOG_QUOTES_CAPABILITY, LAUNCH_FEE_CAPABILITY, SOCIAL_LAUNCH_CONTEXT_PATH, type LaunchPageContext } from "@blast/core/modules/social/contracts/launch.ts";
import { pausedCetusRules } from "#web/lib/cetus-paused.ts";
import { readPrivateBackendPage } from "./private-page-read.ts";

const UNAVAILABLE: LaunchPageContext = { rules: null, publish: { available: false, reasons: ["launch_config"] } };

/** A failed backend read disables launching so the page can still render. */
export async function readLaunchContextFromBackend(): Promise<LaunchPageContext> {
  try {
    const response = await readPrivateBackendPage(`${SOCIAL_LAUNCH_CONTEXT_PATH}?${LAUNCH_CATALOG_QUOTES_CAPABILITY}=1&${LAUNCH_FEE_CAPABILITY}=1`);
    if (!response.ok) {
      await response.body?.cancel();
      return UNAVAILABLE;
    }
    const context = (await response.json()) as LaunchPageContext;
    return context.rules ? { ...context, rules: pausedCetusRules(context.rules) } : context;
  } catch {
    return UNAVAILABLE;
  }
}
