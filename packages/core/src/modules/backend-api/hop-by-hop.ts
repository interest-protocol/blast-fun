/**
 * Connection-specific fields (RFC 9110 §7.6.1): a relay forwards none of them in either direction.
 * `expect` is answered per hop (its `100-continue` handshake ends at our edge), and Node's fetch
 * refuses to send it at all ("expect header not supported"), so a forwarded one fails the call.
 */
export const HOP_BY_HOP_HEADERS: readonly string[] = [
  "connection",
  "expect",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];
