import clsx from "clsx";
import { useState } from "react";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import retryStyles from "./HomeRetry.module.css";
import styles from "./PhoneHome.module.css";

/** Keep the same focusable action while refetch puts an empty query back into loading. */
export function PhoneHomeRetry({ failed, fetching, name, onRetry }: Readonly<{
  failed: boolean;
  fetching: boolean;
  name: string;
  onRetry: () => Promise<unknown>;
}>) {
  const [hadError, setHadError] = useState(failed);
  const visible = failed || (fetching && hadError);
  if (visible !== hadError) setHadError(visible);
  if (!visible) return null;
  return <KitButton
    aria-label={fetching ? `Retry ${name} (loading)` : `Retry ${name}`}
    className={clsx(styles.retry, retryStyles.delayedSpinner)}
    onClick={() => void onRetry()}
    size="sm"
    status={fetching ? "busy" : "idle"}
  >Retry</KitButton>;
}
