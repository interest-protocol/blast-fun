"use client";

import { RetryButton } from "./RetryButton.tsx";

const read = () => new Promise(resolve => { setTimeout(resolve, 1500); });

/** The same press alone in an empty list, and beside rows. */
export function RetryButtonExample() {
  return <><RetryButton retry={read} /> <RetryButton line retry={read} /></>;
}
