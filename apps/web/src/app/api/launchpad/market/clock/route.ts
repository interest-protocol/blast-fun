export const dynamic = "force-dynamic";

/** The server's time in milliseconds, for a device whose own clock may be wrong (`order-price.ts`). */
export function GET(): Response {
  return new Response(String(Date.now()), { headers: { "Cache-Control": "no-store" } });
}
