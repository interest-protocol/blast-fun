/**
 * Zod for the web app. npm keeps Zod 3 at the root for the wallet SDKs, so each workspace gets its own
 * copy of Zod 4, and a page whose code imports two of them downloads both. The web app takes core's copy.
 */
export { config, z, ZodError } from "zod";
