import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/auth";
import { buildContentSecurityPolicy } from "@/lib/csp";

export async function proxy(request: NextRequest) {
  // nonce جديد لكل طلب: يقرؤه Next من ترويسة الطلب لتوسيم سكربتاته، ويُعاد في ترويسة الاستجابة للمتصفح.
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  // خلف nginx يصل البروتوكول في X-Forwarded-Proto؛ الوصول المباشر على http يبقى بلا ترقية إلى https.
  const viaHttps = request.headers.get("x-forwarded-proto") === "https" || request.nextUrl.protocol === "https:";
  const csp = buildContentSecurityPolicy(nonce, process.env.NODE_ENV === "production", viaHttps);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = await updateSession(request, requestHeaders);
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|logo.png|.*\\.(?:png|jpg|jpeg|gif|webp|svg|ico|css|js|map)$).*)",
  ],
};
