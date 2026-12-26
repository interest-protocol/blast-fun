/** The fields' ids, as the board names them: the host focuses them after a pick or an unready press. */
export const BRIDGE_FIELD = { query: "ws-br-q", amount: "ws-br-amt", line: "ws-br-line", action: "ws-br-go", details: "ws-br-det" } as const;

/** Focuses one of the Bridge fields once it is on screen. */
export function focusBridgeField(field: "query" | "amount") {
  requestAnimationFrame(() => document.getElementById(BRIDGE_FIELD[field])?.focus());
}
