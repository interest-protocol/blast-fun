"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { useRef, useState } from "react";

import { FieldBox, FieldBoxInput } from "./Field.tsx";
import { SearchIcon } from "../Icons.tsx";
import { PasteChip } from "./PasteChip.tsx";

/** The Withdraw recipient: Paste while empty, gone once an address is in. */
export function AddressPasteExample({ initial = "" }: Readonly<{ initial?: string }>) {
  const [to, setTo] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  return (
    <FieldBox className={kitSlots.walletRecipient} element="div">
      <FieldBoxInput aria-label="To address or name.sui" autoComplete="off" onChange={(event) => setTo(event.currentTarget.value)}
        placeholder="To: 0x… or name.sui" ref={input} spellCheck={false} value={to} />
      <PasteChip target={input} value={to} />
    </FieldBox>
  );
}

/** The 40 px search field (desktop search, the swap picker): the smaller chip. */
export function SearchPasteExample() {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  return (
    <FieldBox element="div" size="md">
      <SearchIcon />
      <FieldBoxInput aria-label="Search coins" autoComplete="off" onChange={(event) => setQuery(event.currentTarget.value)}
        placeholder="Search coins, people and theses" ref={input} spellCheck={false} value={query} />
      <PasteChip size="xs" target={input} value={query} />
    </FieldBox>
  );
}
