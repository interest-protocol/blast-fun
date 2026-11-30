import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

const DEV_HOST = "dev.blast.fun";
const ACCESS_COOKIE = "__Host-blast-dev-access";

export function isDevSite(request: NextRequest): boolean {
  const host = request.headers.get("host")?.split(":", 1)[0]?.toLowerCase();
  return host?.replace(/\.$/, "") === DEV_HOST;
}

export function protectDevSite(
  request: NextRequest,
  password: string | null,
  next: (request: NextRequest) => NextResponse,
): NextResponse {
  if (!password) {
    return preventCaching(new NextResponse(null, { status: 503 }));
  }

  const session = createHmac("sha256", password).update("blast-dev-access:v1").digest("base64url");
  const hasSession = matches(request.cookies.get(ACCESS_COOKIE)?.value, session);
  const basic = /^Basic (\S+)$/i.exec(request.headers.get("authorization") ?? "");

  if (!hasSession && !matches(basic?.[1], Buffer.from(`dev:${password}`).toString("base64"))) {
    return preventCaching(new NextResponse(null, {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="Blast Dev", charset="UTF-8"' },
    }));
  }

  // The dev credential must not take the place of a wallet or service token.
  if (basic) {
    request.headers.delete("authorization");
  }
  if (request.cookies.has(ACCESS_COOKIE)) {
    request.cookies.delete(ACCESS_COOKIE);
  }

  const response = preventCaching(next(request));
  if (!hasSession) {
    response.headers.append("Set-Cookie", `${ACCESS_COOKIE}=${session}; Path=/; Secure; HttpOnly; SameSite=Lax`);
  }
  return response;
}

function matches(presented: string | undefined, expected: string): boolean {
  if (presented === undefined) return false;
  const candidate = Buffer.from(presented);
  const target = Buffer.from(expected);
  return candidate.length === target.length && timingSafeEqual(candidate, target);
}

function preventCaching(response: NextResponse): NextResponse {
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("CDN-Cache-Control", "no-store");
  response.headers.set("Vercel-CDN-Cache-Control", "no-store");
  return response;
}
