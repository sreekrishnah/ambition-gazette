import { NextRequest, NextResponse } from "next/server";
import { API_ORIGIN } from "@/lib/server-api";
import { setSessionCookies } from "@/lib/session";

// Keyless judge entry: only works against `npm run graph:demo` in api/, which is the one server that exposes
// POST /api/demo/session. Against the real API the call is a 404 and this route refuses.
export async function GET(req: NextRequest) {
  let token: string | undefined;
  try {
    const res = await fetch(`${API_ORIGIN}/api/demo/session`, { method: "POST", cache: "no-store" });
    if (res.ok) token = ((await res.json()) as { token?: string }).token;
  } catch {
    /* handled below */
  }
  if (!token) {
    return new NextResponse("Demo mode needs the graph demo API: run `npm run graph:demo` in api/.", { status: 503 });
  }
  const res = NextResponse.redirect(new URL("/graph", req.url));
  setSessionCookies(res.cookies, token);
  // Readable by the explorer so it can hide links that only work in the full app (flag only, not a credential).
  res.cookies.set("ag_demo", "1", { path: "/", sameSite: "lax", maxAge: 60 * 60 * 8 });
  return res;
}
