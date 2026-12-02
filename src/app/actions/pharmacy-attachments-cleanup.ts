"use server";

import { unlink } from "node:fs/promises";
import path from "node:path";
import bcrypt from "bcryptjs";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { revalidatePath, revalidateTag } from "next/cache";
import { getSessionWithFreshPermissions, hasPermission } from "@/lib/session-guard";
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

function beneficiaryScope(companyId: string, from?: string, to?: string): Prisma.BeneficiaryWhereInput {
  const created = DAY.test(from ?? "") || DAY.test(to ?? "")
    ? { created_at: { ...(DAY.test(from ?? "") ? { gte: getStartOfDayTripoli(from!) } : {}), ...(DAY.test(to ?? "") ? { lte: getEndOfDayTripoli(to!) } : {}) } }
    : {};
  return { company_id: companyId, deleted_at: null, ...created };
}

/** معاينة حذف مستفيدي شركة: من بلا حركات يُحذف (إلى سلة المحذوفات)، ومن له حركات يُتخطى. */
export async function previewCompanyBeneficiariesCleanup(input: { companyId: string; from?: string; to?: string }) {
  const access = await requireTpa(input.companyId);
  if ("error" in access) return { error: access.error };
  if (!hasPermission(access.session, "delete_beneficiary")) return { error: "يتطلب صلاحية حذف المستفيدين" };
  const where = beneficiaryScope(input.companyId, input.from, input.to);
  const [all, deletable] = await Promise.all([
    prisma.beneficiary.count({ where }),
    prisma.beneficiary.count({ where: { ...where, transactions: { none: {} } } }),
  ]);
  return { success: true as const, count: deletable, skipped: all - deletable };
}

export async function deleteCompanyBeneficiaries(input: { companyId: string; from?: string; to?: string; confirmName: string; password: string }) {
  const access = await requireTpa(input.companyId);
  if ("error" in access) return { error: access.error };
  const { session } = access;
  if (!hasPermission(session, "delete_beneficiary")) return { error: "يتطلب صلاحية حذف المستفيدين" };
  const company = await prisma.insuranceCompany.findUnique({ where: { id: input.companyId }, select: { name: true } });
  if (!company) return { error: "الشركة غير موجودة" };
  if (input.confirmName.trim() !== company.name.trim()) return { error: "للتأكيد اكتب اسم الشركة كما هو" };
  const account = await prisma.facility.findUnique({ where: { id: session.id }, select: { password_hash: true } });
  if (!account || !(await bcrypt.compare(input.password, account.password_hash))) return { error: "كلمة المرور غير صحيحة" };

  const where = { ...beneficiaryScope(input.companyId, input.from, input.to), transactions: { none: {} } };
  const deletedAt = new Date();
  const deleted = await prisma.$transaction(async (tx) => {
    const ids = (await tx.beneficiary.findMany({ where, select: { id: true } })).map((row) => row.id);
    if (ids.length === 0) return 0;
    await tx.$executeRaw`SELECT set_config('waad.skip_row_audit', '1', true)`;
    await tx.beneficiary.updateMany({ where: { id: { in: ids } }, data: { deleted_at: deletedAt } });
    await recordAudit(session, "BULK_DELETE_COMPANY_BENEFICIARIES", { company: company.name, from: input.from || null, to: input.to || null, deleted: ids.length, deleted_at: deletedAt.toISOString(), beneficiary_ids: ids }, { companyId: input.companyId, tx });
    return ids.length;
  }, { timeout: 300_000 });
  revalidatePath("/beneficiaries");
  revalidateTag("beneficiary-counts", "max");
  return { success: true as const, deleted };
}

/** حذف الجهة بالكامل (حذف ناعم): الشركة وكل مستفيديها حتى من له حركات. الحركات المالية تبقى للتقارير. للمشرف فقط. */
export async function previewCompanyFullDelete(input: { companyId: string }) {
  const access = await requireTpa(input.companyId);
  if ("error" in access) return { error: access.error };
  if (!access.session.is_admin) return { error: "حذف الجهة بالكامل للمشرف فقط" };
  const [beneficiaries, transactions] = await Promise.all([
    prisma.beneficiary.count({ where: { company_id: input.companyId, deleted_at: null } }),
    prisma.transaction.count({ where: { company_id: input.companyId } }),
  ]);
  return { success: true as const, count: beneficiaries, skipped: transactions };
}

export async function deleteCompanyFully(input: { companyId: string; confirmName: string; password: string }) {
  const access = await requireTpa(input.companyId);
  if ("error" in access) return { error: access.error };
  const { session } = access;
  if (!session.is_admin) return { error: "حذف الجهة بالكامل للمشرف فقط" };
  const company = await prisma.insuranceCompany.findUnique({ where: { id: input.companyId }, select: { name: true, deleted_at: true } });
  if (!company || company.deleted_at) return { error: "الشركة غير موجودة" };
  if (input.confirmName.trim() !== company.name.trim()) return { error: "للتأكيد اكتب اسم الشركة كما هو" };
  const account = await prisma.facility.findUnique({ where: { id: session.id }, select: { password_hash: true } });
  if (!account || !(await bcrypt.compare(input.password, account.password_hash))) return { error: "كلمة المرور غير صحيحة" };

  const now = new Date();
  const deleted = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('waad.skip_row_audit', '1', true)`;
    const removed = await tx.beneficiary.updateMany({ where: { company_id: input.companyId, deleted_at: null }, data: { deleted_at: now } });
    await tx.insuranceCompany.update({ where: { id: input.companyId }, data: { deleted_at: now, is_active: false } });
    await recordAudit(session, "DELETE_COMPANY_FULL", { company: company.name, beneficiaries_soft_deleted: removed.count, deleted_at: now.toISOString() }, { companyId: input.companyId, tx });
    return removed.count;
  }, { timeout: 300_000 });
  const { clearAllCaches } = await import("@/lib/insurance/company-matcher");
  clearAllCaches();
  revalidatePath("/admin/companies");
  revalidatePath("/beneficiaries");
  revalidateTag("beneficiary-counts", "max");
  return { success: true as const, deleted };
}
