"use client";

import type { ComponentProps } from "react";
import { FeeDestinations } from "./FeeDestinations.tsx";

type Props = Omit<ComponentProps<typeof FeeDestinations>, "retry"> & { canRetry?: boolean };

export function FeeExample({ canRetry, ...props }: Props) {
  return <FeeDestinations {...props} retry={canRetry ? () => {} : undefined} />;
}
