"use client";

import { useState } from "react";
import { CoinFollow, CoinFollowIcon } from "./CoinMetadataRow.tsx";

export function FollowExample() {
  const [following, setFollowing] = useState(false);
  return <CoinFollow following={following} callsign="nova" onToggle={() => setFollowing(!following)} />;
}

export function FollowIconExample({ initial = false }: Readonly<{ initial?: boolean }>) {
  const [following, setFollowing] = useState(initial);
  return <CoinFollowIcon symbol="NOVA" following={following} onToggle={() => setFollowing(!following)} />;
}

/** The same button among a coin row's own controls. */
export function RowFollowExample() {
  const [following, setFollowing] = useState(false);
  return <span style={{ display: "inline-flex", gap: ".5rem" }}>
    <CoinFollowIcon row symbol="NOVA" following={following} onToggle={() => setFollowing(!following)} />
    <CoinFollowIcon row symbol="NOVA" following onToggle={() => {}} />
    <CoinFollowIcon row symbol="NOVA" following={false} waiting onToggle={() => {}} />
  </span>;
}

/** The followed coins failed to load; a press retries and settles on the plus. */
export function FollowRetryExample() {
  const [retry, setRetry] = useState(true);
  const [following, setFollowing] = useState(false);
  return <CoinFollowIcon symbol="NOVA" following={following} retry={retry} onToggle={() => retry ? setRetry(false) : setFollowing(!following)} />;
}
