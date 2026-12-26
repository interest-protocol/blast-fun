/** The fields' ids, as the board names them: the host focuses them after a pick or an unready press. */
export const BRIDGE_FIELD = { query: "ws-br-q", amount: "ws-br-amt", line: "ws-br-line", action: "ws-br-go", details: "ws-br-det" } as const;

/** One of the Bridge fields, when it is on screen. */
export const bridgeField = (field: "query" | "amount") => document.getElementById(BRIDGE_FIELD[field]);

/** Focuses it. From a press that brings it there, use `changeStep`. */
export function focusBridgeField(field: "query" | "amount") {
  bridgeField(field)?.focus();
}
