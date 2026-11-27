import { NextResponse, type NextRequest } from "next/server";

/**
 * Local-only guard. Rejects requests whose Host is not loopback (DNS-rebinding protection) and
 * state-changing requests whose Origin is missing or differs from the Host (CSRF protection).
 */
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

function hostname(hostHeader: string | null): string | null {
  if (!hostHeader) return null;
  if (hostHeader.startsWith("[")) return hostHeader.slice(0, hostHeader.indexOf("]") + 1);
  return hostHeader.split(":")[0] ?? null;
}

export function proxy(req: NextRequest) {
  const host = req.headers.get("host");
  const name = hostname(host);
  if (!name || !LOOPBACK.has(name.toLowerCase())) {
    return new NextResponse("Forbidden: FamilyFolio only serves loopback hosts.", { status: 403 });
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = req.headers.get("origin");
    let ok = false;
    if (origin) {
      try {
        ok = new URL(origin).host === host;
      } catch {
        ok = false;
      }
    }
    if (!ok) return NextResponse.json({ errors: ["Cross-origin request rejected."] }, { status: 403 });
  }
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
