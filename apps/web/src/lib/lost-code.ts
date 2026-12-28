/**
 * A file of the site that did not arrive, not code that arrived and broke. React and the router hold on to such a
 * failure, so drawing the page again cannot help: only a new request can, or a reload.
 */
export function isLostCode(error: unknown): boolean {
  return error instanceof Error && (error.name === "ChunkLoadError" || error.message.startsWith("Failed to load chunk"));
}

/** What brings a lost file, and the part or page that waits for it. */
export const reloadPage = () => window.location.reload();
