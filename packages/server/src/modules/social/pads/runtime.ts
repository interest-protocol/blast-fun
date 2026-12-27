import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { marketUpstream } from "@blast/server/modules/launchpad-market/shared-runtime.ts";
import { createPadReader, type PadReader } from "./read.ts";

export function padReader(): PadReader {
  return processSingleton("social.pad-reader", () => createPadReader(marketUpstream));
}
