"use client";

import { useEffect, useEffectEvent, useState, type DragEvent } from "react";

/**
 * A CSV dropped on the wallets, or a list pasted while no field has focus (a Cmd+V anywhere on
 * the page), fills the rows. React's onPaste only reaches focused fields, so the page listens on
 * the document for the rest.
 */
export function useListDrop(locked: boolean, paste: (id: number, text: string) => boolean, load: (text: string) => boolean) {
  const [dragging, setDragging] = useState(false);
  const onPagePaste = useEffectEvent((event: ClipboardEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    if (locked || target?.closest("input, textarea, select, [contenteditable]")) return;
    if (paste(-1, event.clipboardData?.getData("text") ?? "")) event.preventDefault();
  });
  useEffect(() => {
    document.addEventListener("paste", onPagePaste);
    return () => document.removeEventListener("paste", onPagePaste);
  }, []);
  const files = (event: DragEvent<HTMLElement>) => !locked && event.dataTransfer.types.includes("Files");
  return {
    "data-dragging": dragging || undefined,
    onDragOver(event: DragEvent<HTMLElement>) {
      if (!files(event)) return;
      event.preventDefault();
      setDragging(true);
    },
    onDragLeave(event: DragEvent<HTMLElement>) {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop(event: DragEvent<HTMLElement>) {
      setDragging(false);
      if (!files(event)) return;
      event.preventDefault();
      const file = event.dataTransfer.files[0];
      if (file) void file.text().then(load);
    },
  };
}
