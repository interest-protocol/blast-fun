"use client";

import { createContext, useContext, useEffect, useId } from "react";

// Each mounted data source owns its notice. Recovering one leaves the others intact.
export const Notices = createContext<readonly string[]>([]);
export const Publish = createContext<((id: string, message: string | null) => void) | null>(null);

export function useServiceNotice(message: string | null) {
  const publish = useContext(Publish);
  const id = useId();
  useEffect(() => {
    if (!publish || !message) return;
    publish(id, message);
    return () => publish(id, null);
  }, [publish, id, message]);
}

export function useServiceNotices() {
  return useContext(Notices);
}
