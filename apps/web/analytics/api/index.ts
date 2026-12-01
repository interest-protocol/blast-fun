import type { IncomingMessage, ServerResponse } from "node:http";
import { createDashboard } from "../src/app.ts";

let app: ReturnType<typeof createDashboard> | undefined;

export default async function dashboard(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  try {
    app ??= createDashboard(process.env);
    await app.handler(request, response);
  } catch {
    if (response.destroyed || response.writableEnded) return;
    response.writeHead(503, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    });
    response.end("Analytics is temporarily unavailable. Please retry shortly.");
  }
}
