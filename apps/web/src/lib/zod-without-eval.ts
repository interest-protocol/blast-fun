import { config } from "@blast/core/lib/zod.ts";

/**
 * zod asks the browser once whether it may compile its schemas with `new Function`. The site's CSP refuses that, and the
 * console shows every refusal in red. This is zod's own setting for such sites (https://zod.dev, "Content Security Policy").
 * It counts only for schemas built after it, so `instrumentation-client.ts` imports it first. The server still compiles.
 */
config({ jitless: true });
