import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";

type AuditClient = Pick<typeof prisma, "auditLog">;
type Actor = { id?: string | null; username?: string | null } | null | undefined;

/**
 * يكتب سجلًا في سجل المراقبة باسم المستخدم. داخل معاملة يُمرَّر tx فيُحفظ مع العملية أو يُلغى معها؛
 * بعد عملية منتهية يُستدعى بدون tx ولا يُفشلها إن تعذر الحفظ (يُسجَّل الخطأ في السجل التقني).
 */
export async function recordAudit(
  actor: Actor,
  action: string,
  metadata: Record<string, unknown>,
  options: { companyId?: string | null; facilityId?: string | null; tx?: AuditClient } = {},
) {
  const data = {
    user: actor?.username ?? "system",
    facility_id: options.facilityId ?? actor?.id ?? null,
    company_id: options.companyId ?? null,
    action,
    metadata: JSON.parse(JSON.stringify(metadata)),
  };
  if (options.tx) {
    await options.tx.auditLog.create({ data });
    return;
  }
  try {
    await prisma.auditLog.create({ data });
  } catch (error) {
    logger.error("audit log write failed", { action, error: String(error) });
  }
}
