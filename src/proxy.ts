import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";
import { NextResponse } from "next/server";

export async function proxy(request: NextRequest) {
  // The OpenAI loopback callback crosses from 127.0.0.1 to the signed-in host.
  // Only the authenticated finish route can exchange a code.
  if (request.nextUrl.pathname === "/api/chatgpt/callback") return NextResponse.next();
  // Device proof is checked inside these exact opt-in handlers, never via user cookies.
  if (["/api/connect/claim", "/api/connect/device", "/api/connect/results", "/api/connect/results/upload"].includes(request.nextUrl.pathname)) return NextResponse.next();
  return updateSession(request);
}

export const config = {
  matcher: [
    "/api/:path*", "/canvas/api/:path*",
    "/((?!_next/static|_next/image|favicon.ico|manifest.json|icon.svg|fonts/inter/InterVariable\\.woff2$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
