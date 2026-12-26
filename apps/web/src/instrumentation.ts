/** Runs once as a server instance starts, before it answers. No route here runs on the edge, so there is one runtime. */
export async function register(): Promise<void> {
  const { startListedCoins } = await import("./lib/listed-coins.server.ts");
  await startListedCoins();
}
