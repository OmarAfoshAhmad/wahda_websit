import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

function getJwtKey() {
  const secretKey = process.env.JWT_SECRET;
  if (!secretKey) {
    throw new Error("JWT_SECRET environment variable is not set");
  }
  return new TextEncoder().encode(secretKey);
}

export async function encrypt(payload: Record<string, unknown>) {
  const key = getJwtKey();
  return await new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("24h")
    .sign(key);
}

export async function decrypt(input: string): Promise<Record<string, unknown>> {
  const key = getJwtKey();
  const { payload } = await jwtVerify(input, key, {
    algorithms: ["HS256"],
  });
  return payload;
}

import type { ManagerPermissions, Session, UserRole } from "./permissions";
import type { ScopedAccountRole } from "./permissions";
export type { ManagerPermissions, Session, UserRole };

export async function login(user: {
  id: string;
  name: string;
  username: string;
  role: UserRole;
  role_v2?: ScopedAccountRole | null;
  is_admin: boolean;
  is_manager: boolean;
  is_employee: boolean;
  must_change_password: boolean;
  facility_type?: "HOSPITAL" | "PHARMACY" | "DENTAL" | "OPTICS" | "PHYSIOTHERAPY" | "EQUESTRIAN";
}) {
  const expires = new Date(Date.now() + 24 * 60 * 60 * 1000);
  // SEC-FIX: حفظ وقت إنشاء الجلسة الأصلي لفرض absolute timeout
  const payload = { ...user, iat_absolute: Date.now() } as unknown as Record<string, unknown>;
  const session = await encrypt(payload);

  (await cookies()).set("session", session, {
    expires,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
  });
}

export async function logout() {
  (await cookies()).set("session", "", {
    expires: new Date(0),
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
  });
}


export async function getSession(): Promise<Session | null> {
  const session = (await cookies()).get("session")?.value;
  if (!session) return null;
  try {
    return await decrypt(session) as unknown as Session;
  } catch {
    return null;
  }
}

/** requestHeaders: ترويسات الطلب المعدّلة (nonce الـCSP) لتصل إلى التطبيق. */
export async function updateSession(request: NextRequest, requestHeaders?: Headers) {
  const next = () => NextResponse.next(requestHeaders ? { request: { headers: requestHeaders } } : undefined);
  const session = request.cookies.get("session")?.value;
  if (!session) {
    const res = next();
    res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
    return res;
  }

  // FIX SEC-03: JWT فاسد (تلاعب أو انتهاء المفتاح) يجب ألا يُسقط الـ middleware
  try {
    const parsed = await decrypt(session);

    // SEC-FIX: Absolute session timeout — 72 ساعة كحد أقصى بغض النظر عن النشاط
    const ABSOLUTE_TIMEOUT_MS = 72 * 60 * 60 * 1000; // 72 hours
    const iatAbsolute = typeof parsed.iat_absolute === "number" ? parsed.iat_absolute : 0;
    if (iatAbsolute > 0 && Date.now() - iatAbsolute > ABSOLUTE_TIMEOUT_MS) {
      // الجلسة تجاوزت الحد المطلق — حذف الكوكي وإجبار إعادة تسجيل الدخول
      const res = next();
      res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
      res.cookies.set({
        name: "session",
        value: "",
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "strict",
        path: "/",
        expires: new Date(0),
      });
      return res;
    }

    parsed.expires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const res = next();
    res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
    res.cookies.set({
      name: "session",
      value: await encrypt(parsed as Record<string, unknown>),
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      expires: parsed.expires as Date,
    });
    return res;
  } catch {
    const res = next();
    res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
    res.cookies.set({
      name: "session",
      value: "",
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      expires: new Date(0),
    });
    return res;
  }
}
