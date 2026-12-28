"use client";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { isLostCode } from "#web/lib/lost-code.ts";

export default function CoinError({ error, reset }: Readonly<{ error: Error; reset: () => void }>) {
  return <EmptyState framed role="alert" title="Coin couldn't load" action={<KitButton onClick={() => (isLostCode(error) ? location.reload() : reset())}>Try again</KitButton>}>Check your connection and try again.</EmptyState>;
}
