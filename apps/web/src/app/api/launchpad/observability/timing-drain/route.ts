import { createHmac, timingSafeEqual } from "node:crypto";

import { boundedText } from "@blast/server/modules/launchpad-telemetry/http.ts";
import { timingLogStreams } from "#web/lib/live-stream/timing-drain.ts";
import { webConfig } from "#web/lib/server-config.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BATCH_BYTES = 4_000_000;

export async function POST(request: Request): Promise<Response> {
  const signature = request.headers.get("x-vercel-signature");
  if (!signature || !/^[a-f\d]{40}$/i.test(signature)) return new Response(null, { status: 403 });
  const config = webConfig().timingDrain;
  if (!config) return new Response(null, { status: 503 });
  const { secret, project, endpoint, user, token } = config;
  if (Number(request.headers.get("content-length")) > MAX_BATCH_BYTES) return new Response(null, { status: 413 });
  const body = await boundedText(request, MAX_BATCH_BYTES, 5_000);
  if ("refused" in body) return new Response(null, { status: body.refused });
  const expected = createHmac("sha1", secret).update(body.text).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex"))) return new Response(null, { status: 403 });

  let logs: unknown;
  try {
    logs = JSON.parse(body.text);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!Array.isArray(logs)) return new Response(null, { status: 400 });
  const streams = timingLogStreams(logs, project);
  if (streams.length === 0) return new Response(null, { status: 200 });
  try {
    const pushed = await fetch(endpoint, {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${user}:${token}`).toString("base64")}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ streams }),
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });
    if (pushed.ok) return new Response(null, { status: 200 });
  } catch { /* Vercel receives a failure without logging the body or credentials. */ }
  return new Response(null, { status: 502 });
}
