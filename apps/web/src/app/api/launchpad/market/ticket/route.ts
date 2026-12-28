import type { NextRequest } from "next/server";
import { webConfig } from "#web/lib/server-config.ts";

import { liveTicketAnswer } from "./answer.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: NextRequest): Response {
  return liveTicketAnswer(request, webConfig());
}
