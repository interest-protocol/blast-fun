import { EXPLORER_NAMES, explorerAccountUrl, explorerTransactionUrl, explorerUrl, type ExplorerPage } from "@blast/core/lib/explorer.ts";
import { shortAddress } from "@blast/core/lib/format.ts";
import { currentDevicePrefs, useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";

/** A wallet's page on the explorer the viewer chose in Settings, and the words for its link; null for no address. */
export function useWalletExplorer(address: string | null): Readonly<{ url: string; label: string; name: string }> | null {
  const { explorer } = useDevicePrefs();
  if (!address) return null;
  const url = explorerAccountUrl(explorer, address);
  const name = EXPLORER_NAMES[explorer];
  return url ? { url, name, label: `View wallet ${shortAddress(address)} on ${name}` } : null;
}

/** A transaction, account, object or coin page on the explorer the viewer chose in Settings; null for no or a malformed value. */
export function useExplorerUrl(page: ExplorerPage, value: string | null | undefined): string | null {
  const { explorer } = useDevicePrefs();
  return value ? explorerUrl(explorer, page, value) : null;
}

/** The same transaction page for code that runs on an event, such as a confirmation toast's `href`. */
export function currentTransactionUrl(digest: string | null | undefined): string | undefined {
  return (digest && explorerTransactionUrl(currentDevicePrefs().explorer, digest)) || undefined;
}
