/** Runs once as the server starts, before it answers. Route handlers have no layout that brings the coins. */
export async function register(): Promise<void> {
  await import("./lib/listed-coins-from-code.ts");
}
