/**
 * Whether the network answers now, asked with a small static file.
 *
 * Next answers a `router.refresh()` it cannot send by leaving for the page's address, and without a network
 * that is the browser's error page. So a refresh nobody tapped for asks this first.
 * Next's own `experimental.useOffline` waits for the network, but retries without a pause when a read fails
 * for any other reason (16.4.6, `fetch-server-response.js`). Use it instead once those retries back off.
 */
export function networkAnswers(): Promise<boolean> {
  return fetch("/blast-helmet.svg", { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(5_000) })
    .then(({ status }) => status < 500, () => false);
}
