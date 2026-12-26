import { useState } from "react";

/** A window on its way out keeps what it showed: what is read behind it is for the next opening. */
export function useWhileActive<T>(value: T, active: boolean): T {
  const [held, setHeld] = useState(value);
  if (active && held !== value) setHeld(value);
  return active ? value : held;
}
