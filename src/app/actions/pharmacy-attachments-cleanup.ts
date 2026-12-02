"use server";

import { unlink } from "node:fs/promises";
import path from "node:path";
import bcrypt from "bcryptjs";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getSessionWithFreshPermissions } from "@/lib/session-guard";
import { canAccessAdmin } from "@/lib/permissions";
import { getAllowedCompanyIds } from "@/lib/company-scope";
import { getEndOfDayTripoli, getStartOfDayTripoli } from "@/lib/datetime";
import { recordAudit } from "@/lib/audit";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** حذف صور الصيدلية (البطاقة والوصفة) لشركة دفعة واحدة: للإدارة (TPA) فقط، لا للمرافق. */
async function requireTpa(companyId: string) {
  const session = await getSessionWithFreshPermissions();
  if (!session || !canAccessAdmin(session)) return { error: "هذه العملية للإدارة فقط" } as const;
  if (!(await getAllowedCompanyIds(session)).includes(companyId)) return { error: "الشركة خارج صلاحياتك" } as const;
  return { session } as const;
}

function scope(companyId: string, from?: string, to?: string): Prisma.PharmacyDispenseAttachmentWhereInput {
  const created = DAY.test(from ?? "") || DAY.test(to ?? "")
    ? { created_at: { ...(DAY.test(from ?? "") ? { gte: getStartOfDayTripoli(from!) } : {}), ...(DAY.test(to ?? "") ? { lte: getEndOfDayTripoli(to!) } : {}) } }
    : {};
  return { ...created, OR: [{ dispense: { company_id: companyId } }, { prescription: { company_id: companyId } }] };
}

export async function previewCompanyAttachmentsCleanup(input: { companyId: string; from?: string; to?: string }) {
  const access = await requireTpa(input.companyId);
  if ("error" in access) return { error: access.error };
  const agg = await prisma.pharmacyDispenseAttachment.aggregate({ where: scope(input.companyId, input.from, input.to), _count: { _all: true }, _sum: { file_size: true } });
  return { success: true as const, count: agg._count._all, bytes: Number(agg._sum.file_size ?? 0) };
}

export async function deleteCompanyAttachments(input: { companyId: string; from?: string; to?: string; confirmName: string; password: string }) {
  const access = await requireTpa(input.companyId);
  if ("error" in access) return { error: access.error };
  const { session } = access;
  const company = await prisma.insuranceCompany.findUnique({ where: { id: input.companyId }, select: { name: true } });
  if (!company) return { error: "الشركة غير موجودة" };
  if (input.confirmName.trim() !== company.name.trim()) return { error: "للتأكيد اكتب اسم الشركة كما هو" };
  const account = await prisma.facility.findUnique({ where: { id: session.id }, select: { password_hash: true } });
  if (!account || !(await bcrypt.compare(input.password, account.password_hash))) return { error: "كلمة المرور غير صحيحة" };

  const rows = await prisma.pharmacyDispenseAttachment.findMany({ where: scope(input.companyId, input.from, input.to), select: { id: true, storage_path: true, file_size: true } });
  if (rows.length === 0) return { success: true as const, deleted: 0 };
  await prisma.$transaction(async (tx) => {
    await tx.pharmacyDispenseAttachment.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } });
    await recordAudit(session, "PHARMACY_ATTACHMENTS_BULK_DELETE", {
      company: company.name, from: input.from || null, to: input.to || null, deleted: rows.length, bytes: rows.reduce((sum, row) => sum + row.file_size, 0),
    }, { companyId: input.companyId, tx });
  }, { timeout: 120_000 });
  const root = process.cwd();
  for (const row of rows) await unlink(path.join(/* turbopackIgnore: true */ root, row.storage_path)).catch(() => undefined);
  return { success: true as const, deleted: rows.length };
}
