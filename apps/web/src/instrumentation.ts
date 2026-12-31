/** Runs once as a server instance starts, before it answers. No route here runs on the edge, so there is one runtime. */
export async function register(): Promise<void> {
  const [{ startCoveredPictures }, { startListedCoins }] = await Promise.all([import("./lib/covered-pictures.server.ts"), import("./lib/listed-coins.server.ts")]);
  await Promise.all([startCoveredPictures(), startListedCoins()]);
}
