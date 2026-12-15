import { EXPLORER_NAMES, explorerAccountUrl } from "@blast/core/lib/explorer.ts";
import { shortAddress } from "@blast/core/lib/format.ts";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";

/** A wallet's page on the explorer the viewer chose in Settings, and the words for its link; null for no address. */
export function useWalletExplorer(address: string | null): Readonly<{ url: string; label: string }> | null {
  const { explorer } = useDevicePrefs();
  if (!address) return null;
  const url = explorerAccountUrl(explorer, address);
  return url ? { url, label: `View wallet ${shortAddress(address)} on ${EXPLORER_NAMES[explorer]}` } : null;
}
