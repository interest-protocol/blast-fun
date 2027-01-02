import { toast as sonner } from "sonner";

import { T4 } from "./motion-tokens.ts";
import type { ShowToast } from "./Toasts.tsx";

/**
 * Loads the code a press is waiting for, and says so when that is slow or fails: "Opening swap…", "Swap couldn’t open.
 * Try again." Resolves to whether the code is here.
 */
export async function loadForPress(show: ShowToast, name: string, load: () => Promise<boolean>): Promise<boolean> {
  const id = `opening-${name}`;
  const slow = setTimeout(() => show(`Opening ${name.toLowerCase()}…`, { id, tone: "pending" }), T4);
  const here = await load();
  clearTimeout(slow);
  if (here) sonner.dismiss(id);
  else show(`${name} couldn’t open. Try again.`, { id, tone: "error" });
  return here;
}
