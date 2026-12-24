import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

const DEV_HOST = "dev.blast.fun";
const DEV_ORIGIN = `https://${DEV_HOST}`;
const LOGIN_PATH = "/_blast-dev-access";
const ACCESS_COOKIE = "__Host-blast-dev-access";
const ACCESS_SECONDS = 24 * 60 * 60;
const MAX_FORM_BYTES = 1024;
/**
 * A PnL card its owner published to share (POST /api/social/me/pnl/card) and its image. X's crawler must read
 * them for the post to show the card; they hold nothing the owner did not choose to make public.
 */
const PUBLISHED_CARD = /^\/card\/pnl\/[a-f0-9]{64}(?:\/image)?\/?$/;

export function isDevSite(request: NextRequest): boolean {
  return requestHost(request)?.replace(/\.$/, "") === DEV_HOST;
}

export async function protectDevSite(
  request: NextRequest,
  password: string | null,
  next: (request: NextRequest) => NextResponse,
  now = Math.floor(Date.now() / 1000),
): Promise<NextResponse> {
  const { pathname, search, searchParams } = request.nextUrl;
  if (requestHost(request) === `${DEV_HOST}.`) {
    return preventCaching(NextResponse.redirect(returnTarget(pathname + search), 308));
  }
  if (!password) {
    return preventCaching(new NextResponse(null, { status: 503 }));
  }

  if (PUBLISHED_CARD.test(pathname) && (request.method === "GET" || request.method === "HEAD")) {
    return next(request);
  }

  if (pathname === LOGIN_PATH) {
    const target = returnTarget(searchParams.get("next"));
    if (request.method === "POST") {
      return preventCaching(await signIn(request, password, target, now));
    }
    return preventCaching(passwordForm(target));
  }

  if (!validSession(request.cookies.get(ACCESS_COOKIE)?.value, password, now)) {
    if (request.method === "GET" && request.headers.get("accept")?.includes("text/html")) {
      return preventCaching(passwordForm(returnTarget(pathname + search)));
    }
    return preventCaching(new NextResponse(null, { status: 401 }));
  }
  request.cookies.delete(ACCESS_COOKIE);
  return preventCaching(next(request));
}

function requestHost(request: NextRequest): string | undefined {
  return request.headers.get("host")?.split(":", 1)[0]?.toLowerCase();
}

async function signIn(request: NextRequest, password: string, target: URL, now: number) {
  if (request.headers.get("origin") !== DEV_ORIGIN) {
    return new NextResponse(null, { status: 403 });
  }
  if (request.headers.get("content-type")?.split(";", 1)[0] !== "application/x-www-form-urlencoded") {
    return new NextResponse(null, { status: 415 });
  }
  const form = await readPassword(request);
  if ("status" in form) {
    return new NextResponse(null, { status: form.status });
  }
  if (!matches(form.password, password)) {
    return passwordForm(target, true);
  }

  const expires = now + ACCESS_SECONDS;
  const response = NextResponse.redirect(target, 303);
  response.cookies.set(ACCESS_COOKIE, `${expires}.${signature(password, expires)}`, {
    path: "/", secure: true, httpOnly: true, sameSite: "lax", maxAge: ACCESS_SECONDS,
  });
  return response;
}

async function readPassword(request: NextRequest): Promise<{ password: string } | { status: 400 | 413 }> {
  if (Number(request.headers.get("content-length")) > MAX_FORM_BYTES) {
    return { status: 413 };
  }
  const reader = request.body?.getReader();
  if (!reader) return { status: 400 };

  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_FORM_BYTES) {
        void reader.cancel().catch(() => {});
        return { status: 413 };
      }
      chunks.push(chunk.value);
    }
  } catch {
    return { status: 400 };
  } finally {
    reader.releaseLock();
  }
  return { password: new URLSearchParams(Buffer.concat(chunks).toString("utf8")).get("password") ?? "" };
}

function validSession(token: string | undefined, password: string, now: number): boolean {
  const parsed = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(token ?? "");
  if (!parsed) return false;
  const expires = Number(parsed[1]);
  return now < expires && matches(parsed[2]!, signature(password, expires));
}

function signature(password: string, expires: number): string {
  return createHmac("sha256", password).update(`blast-dev-access:v2:${expires}`).digest("base64url");
}

function matches(presented: string, expected: string): boolean {
  return timingSafeEqual(createHash("sha256").update(presented).digest(), createHash("sha256").update(expected).digest());
}

function returnTarget(path: string | null): URL {
  const home = new URL(DEV_ORIGIN);
  if (!path?.startsWith("/")) return home;
  const target = URL.parse(path, home);
  return target?.origin === DEV_ORIGIN && target.pathname !== LOGIN_PATH ? target : home;
}

function passwordForm(target: URL, wrongPassword = false): NextResponse {
  const action = `${LOGIN_PATH}?next=${encodeURIComponent(target.pathname + target.search)}`;
  return new NextResponse(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Blast Dev</title>
<style>
  :root { color-scheme: light dark; font: 1rem system-ui; }
  main { max-inline-size: 22rem; margin: 12vh auto; padding-inline: 1rem; }
  form { display: grid; gap: .5rem; }
  input, button { font: inherit; min-block-size: 44px; }
  input { box-sizing: border-box; inline-size: 100%; padding-inline: .75rem; }
</style>
<main>
  <h1>Blast Dev</h1>
  <form action="${action}" method="post">
    ${wrongPassword ? '<p id="password-error" role="alert">Wrong password. Try again.</p>' : ""}
    <label for="password">Password</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required${wrongPassword ? ' aria-invalid="true" aria-describedby="password-error"' : ""}>
    <button>Open</button>
  </form>
</main>
</html>`, {
    status: 401,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "X-Robots-Tag": "noindex",
    },
  });
}

function preventCaching(response: NextResponse): NextResponse {
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("CDN-Cache-Control", "no-store");
  response.headers.set("Vercel-CDN-Cache-Control", "no-store");
  return response;
}
