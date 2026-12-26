"use client";

import { useState } from "react";
import { CoinEditForm } from "./CoinEditForm.tsx";

export function EditExample({ pending = false, waiting = "", failed = false }: Readonly<{ pending?: boolean; waiting?: string; failed?: boolean }>) {
  const [draft, setDraft] = useState({ name: "Joey", description: "The puppy on Sui.", iconUrl: "" });
  const [saved, save] = useState(false);
  const note = saved ? "Preview saved." : pending ? "Check the previous transaction before editing again." :
    failed ? "Couldn’t save changes." : "Preview only. No wallet required.";
  return <CoinEditForm draft={draft} setDraft={next => { save(false); setDraft(next); }} symbol="JOEY"
    coinType="0x1::joey::JOEY" iconUrl="" problem={draft.name.trim() ? null : { field: "name", action: "Enter a coin name" }} changed={!saved} pending={pending} status={waiting}
    note={note} onSave={() => save(true)} />;
}
