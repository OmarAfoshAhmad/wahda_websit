"use server";

import { revalidatePath } from "next/cache";
import { getSessionWithFreshPermissions } from "@/lib/session-guard";
import prisma from "@/lib/prisma";
import { setSystemSetting } from "@/lib/system-settings";

export async function updateOtpSettings(prevState: unknown, formData: FormData) {
  const session = await getSessionWithFreshPermissions();
  if (!session || session.role_v2 !== "SUPER_ADMIN") {
    return { error: "غير مصرح بهذه العملية" };
  }

  const provider = formData.get("provider")?.toString() || "";
  const apiKey = formData.get("apiKey")?.toString() || "";
  const senderId = formData.get("senderId")?.toString() || "";
  const apiUrl = formData.get("apiUrl")?.toString() || "";
  const otpLength = formData.get("otpLength")?.toString() || "6";
  const otpExpiry = formData.get("otpExpiry")?.toString() || "5";
  const facilityName = formData.get("facilityName")?.toString() || "";

  if (!provider) {
    return { error: "مزود الخدمة مطلوب" };
  }

  await setSystemSetting("OTP_PROVIDER", provider, "مزود خدمة الـ OTP");
  await setSystemSetting("OTP_API_KEY", apiKey, "مفتاح API الخاص بـ OTP");
  await setSystemSetting("OTP_SENDER_ID", senderId, "اسم المرسل (Sender ID)");
  await setSystemSetting("OTP_API_URL", apiUrl, "رابط API الخاص بـ OTP");
  await setSystemSetting("OTP_LENGTH", otpLength, "طول رمز التفعيل (OTP)");
  await setSystemSetting("OTP_EXPIRY_MINUTES", otpExpiry, "مدة صلاحية رمز التفعيل (بالدقائق)");
  
  if (facilityName) {
    await setSystemSetting("FACILITY_NAME", facilityName, "اسم المنشأة / التطبيق");
  }

  await prisma.auditLog.create({
    data: {
      facility_id: session.id,
      user: session.username,
      action: "UPDATE_OTP_SETTINGS",
      metadata: {
        provider,
        senderId,
      },
    },
  });

  revalidatePath("/settings");

  return { success: "تم تحديث إعدادات OTP بنجاح" };
}
