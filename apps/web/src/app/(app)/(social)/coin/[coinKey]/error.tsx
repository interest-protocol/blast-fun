"use client";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";

export default function CoinError({ reset }: Readonly<{ reset: () => void }>) {
  return <EmptyState framed role="alert" title="Coin couldn’t load" action={<KitButton size="sm" onClick={reset}>Try again</KitButton>}>Check your connection and try again.</EmptyState>;
}
