"use client";

import { RetryButton } from "./RetryButton.tsx";

const read = () => new Promise(resolve => { setTimeout(resolve, 1500); });

export function RetryButtonExample() {
  return <RetryButton retry={read} />;
}
