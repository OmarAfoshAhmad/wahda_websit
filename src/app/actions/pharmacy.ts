"use server";

import { copyFile, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { PharmacyAttachmentKind } from "@prisma/client";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { canActOnFacilityRecord } from "@/lib/facility-group";
import { getPolicyStatus } from "@/lib/policy-status";
import { orderByIds, rankBeneficiaryIds } from "@/lib/beneficiary-search";
import { getSessionWithFreshPermissions, hasPermission } from "@/lib/session-guard";
import { getPharmacyCompanyIds } from "@/lib/pharmacy/company-access";
import { isCompanyClosedToFacility, FACILITY_ENTRIES_CLOSED_MESSAGE } from "@/lib/company-scope";
import { canAccessAdmin } from "@/lib/permissions";
import { calculatePharmacyDispense } from "@/lib/pharmacy/calculation";
import { ACTIVE_DISPENSE, getChronicDrugStatuses, getChronicLockFloor, getPharmacyConsumption, getPharmacyUsage, loadPharmacyPolicy } from "@/lib/pharmacy/summary";
import { ATTACHMENT_KINDS, ATTACHMENT_LABELS, storeAttachmentFile, type StoredFile } from "@/lib/pharmacy/attachments";
import {
  getNextChronicEligibleDate,
  getPolicyYearWindow,
  getTripoliDayWindow,
  isPrescriptionValidToday,
  PRESCRIPTION_EXPIRED_MESSAGE,
  isChronicDrugEligible,
  latestChronicDispense,
  isChronicLockCleared,
  chronicLockAt,
  resolvePharmacyCategoryPolicy,
  isChemicalAllowedForFacility,
  CHEMICAL_FACILITY_MESSAGE,
  type MedicineCategoryValue,
} from "@/lib/pharmacy/policy";
import { cancelTransactionInTx } from "@/lib/transaction-cancel";
import { notifyBeneficiaryOfDispense } from "@/lib/pharmacy/dispense-notify";
import { formatDateTripoli } from "@/lib/datetime";
import { recordAudit } from "@/lib/audit";

type PharmacySession = NonNullable<Awaited<ReturnType<typeof getSessionWithFreshPermissions>>>;
type Tx = Omit<typeof prisma, "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends">;

function canAccessPharmacy(session: PharmacySession) {
  return hasPermission(session, "pharmacy_services") || hasPermission(session, "view_pharmacy_beneficiaries");
}

/**
 * العرض يكفيه أي من صلاحيتي الصيدلية، أما الإنشاء والرفع والحجز والصرف فتتطلب pharmacy_services.
 * وفي الحالتين يجب أن تكون الشركة ضمن نطاق الحساب.
 */
async function requirePharmacySession(companyId: string | null, mode: "read" | "write") {
  const session = await getSessionWithFreshPermissions();
  if (!session) return { error: "غير مصرح" } as const;
  const allowed = mode === "write" ? hasPermission(session, "pharmacy_services") : canAccessPharmacy(session);
  if (!allowed) return { error: "غير مصرح" } as const;
  if (companyId) {
    try {
      if (!(await getPharmacyCompanyIds(session)).includes(companyId)) return { error: "لا تملك صلاحية الوصول إلى هذه الشركة" } as const;
    } catch {
      return { error: "لا تملك صلاحية الوصول إلى هذه الشركة" } as const;
    }
  }
  if (mode === "write" && companyId && await isCompanyClosedToFacility(session, companyId)) return { error: FACILITY_ENTRIES_CLOSED_MESSAGE } as const;
  return { session } as const;
}

const MAX_PRESCRIPTION_LINE = 50;


async function findMissingAttachment(tx: Tx, prescriptionId: string) {
  const present = await tx.pharmacyDispenseAttachment.findMany({ where: { prescription_id: prescriptionId, kind: { not: null } }, select: { kind: true } });
  return ATTACHMENT_KINDS.find((kind) => !present.some((item) => item.kind === kind)) ?? null;
}

async function lockBeneficiary(tx: Tx, beneficiaryId: string) {
  await tx.$queryRaw`SELECT "id" FROM "Beneficiary" WHERE "id" = ${beneficiaryId} FOR UPDATE`;
}

export async function searchPharmacyBeneficiaries(companyId: string, query: string) {
  const access = await requirePharmacySession(companyId, "read");
  if ("error" in access) return { error: access.error, items: [] };

  const normalizedQuery = query.trim();
  if (normalizedQuery.length < 2) return { error: "أدخل حرفين على الأقل للبحث", items: [] };

  // الهاتف لموظفي الإدارة فقط: حساب المرفق لا يرى الهواتف ولا يبحث بها.
  const staff = canAccessAdmin(access.session);
  const rankedIds = await rankBeneficiaryIds({ query: normalizedQuery, companyId, includePhone: staff, limit: 10 });
  const unordered = await prisma.beneficiary.findMany({
    where: { id: { in: rankedIds } },
    select: {
      id: true,
      card_number: true,
      name: true,
      phone_number: true,
      status: true,
      company: { select: { id: true, name: true, code: true, logo: true } },
    },
  });

  return { items: orderByIds(unordered, rankedIds).map(({ phone_number, ...rest }) => (staff ? { ...rest, phone_number } : rest)) };
}

export async function getPharmacyBeneficiaryWorkspace(companyId: string, beneficiaryId: string) {
  const access = await requirePharmacySession(companyId, "read");
  if ("error" in access) return { error: access.error };
  const { session } = access;

  const beneficiary = await prisma.beneficiary.findFirst({
    where: { id: beneficiaryId, company_id: companyId, deleted_at: null },
    select: {
      id: true,
      card_number: true,
      name: true,
      phone_number: true,
      birth_date: true,
      chemical_enabled: true,
      status: true,
      company: { select: { id: true, name: true, code: true, logo: true } },
      pharmacy_dispenses: {
        orderBy: { created_at: "desc" },
        take: 8,
        select: {
          id: true,
          medicine_category: true,
          gross_total: true,
          status: true,
          created_at: true,
          facility_id: true,
          facility: { select: { name: true } },
          transaction: { select: { is_cancelled: true } },
          prescription: { select: { prescription_number: true, total_item_count: true, attachments: { select: { id: true, kind: true } } } },
          attachments: { select: { id: true, kind: true } },
          items: { orderBy: { sequence: "asc" }, select: { sequence: true, price: true, drug: { select: { name: true } } } },
        },
      },
      // وصفات اليوم فقط بتوقيت الخادم (طرابلس)؛ لا يُعتمد على ساعة جهاز الصيدلي.
      pharmacy_prescriptions: {
        where: { status: "OPEN", created_at: { gte: getTripoliDayWindow(new Date()).start } },
        orderBy: { created_at: "desc" },
        select: {
          id: true,
          prescription_number: true,
          medicine_category: true,
          total_item_count: true,
          created_at: true,
          created_by_facility: { select: { id: true, name: true } },
          attachments: {
            orderBy: { created_at: "asc" },
            select: { id: true, kind: true, file_name: true, mime_type: true, created_at: true },
          },
          slots: {
            orderBy: { sequence: "asc" },
            select: {
              id: true,
              sequence: true,
              status: true,
              reservation_expires_at: true,
              reserved_by_facility: { select: { id: true, name: true } },
              dispensed_by_facility: { select: { id: true, name: true } },
              dispense_item: { select: { price: true, dispense: { select: { status: true, transaction: { select: { is_cancelled: true } } } } } },
            },
          },
        },
      },
    },
  });
  if (!beneficiary) return { error: "المستفيد غير موجود ضمن الشركة المختارة" };

  const { usage, chronicIntervalDays } = await getPharmacyUsage(beneficiary.id, companyId);
  // الصيدلية لا ترى أسعار وإجماليات الصيدليات الأخرى: فقط البنود وأنها صُرفت. موظفو الإدارة يرون كل شيء.
  const staff = canAccessAdmin(session);
  const chronicDrugs = (await getChronicDrugStatuses(beneficiary.id, chronicIntervalDays)).map((drug) => (
    staff || drug.last_facility_id === session.id ? drug : { ...drug, last_price: null }
  ));

  return {
    usage,
    chronicIntervalDays,
    canUnlockChronic: staff && hasPermission(session, "manage_pharmacy_chronic"),
    beneficiary: {
      ...beneficiary,
      phone_number: staff ? beneficiary.phone_number : undefined,
      policy_status: await getPolicyStatus(session, companyId),
      birth_date: beneficiary.birth_date?.toISOString() ?? null,
      pharmacy_dispenses: beneficiary.pharmacy_dispenses.map((dispense) => {
        // سجل الصرف بجانب نافذة الصرف: البنود و«تم الصرف» فقط، بلا أسعار ولا إجماليات؛ الإدارة ترى المبالغ.
        const showPrices = staff;
        return {
        ...dispense,
        gross_total: showPrices ? Number(dispense.gross_total) : null,
        created_at: dispense.created_at.toISOString(),
        owned_by_current_facility: dispense.facility_id === session.id,
        status: dispense.status === "CANCELLED" || dispense.transaction.is_cancelled ? "CANCELLED" : "COMPLETED",
        // الروتيني والكيميائي يرفقان على الوصفة، والمزمن على الصرف نفسه.
        attachments: [...dispense.attachments, ...(dispense.prescription?.attachments ?? []).filter((item) => !dispense.attachments.some((own) => own.kind === item.kind))],
        prescription: dispense.prescription ? { prescription_number: dispense.prescription.prescription_number, total_item_count: dispense.prescription.total_item_count } : null,
        items: dispense.items.map((item) => ({ sequence: item.sequence, price: showPrices ? Number(item.price) : null, drug_name: item.drug?.name ?? null })),
        };
      }),
      chronic_drugs: chronicDrugs,
      pharmacy_prescriptions: beneficiary.pharmacy_prescriptions.map((prescription) => ({
        ...prescription,
        created_at: prescription.created_at.toISOString(),
        attachments: prescription.attachments.map((attachment) => ({
          ...attachment,
          created_at: attachment.created_at.toISOString(),
        })),
        slots: prescription.slots.map(({ dispense_item, ...slot }) => {
          // البند المصروف بحركة ملغاة يُعرض متاحًا (يتبع الدفتر)، ويُحرَّر فعليًا عند صرفه التالي.
          const voided = slot.status === "DISPENSED" && Boolean(dispense_item && (dispense_item.dispense.status === "CANCELLED" || dispense_item.dispense.transaction.is_cancelled));
          return {
          ...slot,
          status: voided ? "AVAILABLE" as const : slot.status,
          dispensed_by_facility: voided ? null : slot.dispensed_by_facility,
          reservation_expires_at: slot.reservation_expires_at?.toISOString() ?? null,
          price: dispense_item && !voided && staff ? Number(dispense_item.price) : null,
          reserved_by_current_facility: slot.reserved_by_facility?.id === session.id,
          dispensed_by_current_facility: !voided && slot.dispensed_by_facility?.id === session.id,
          };
        }),
      })),
    },
  };
}

/** يرفع أحد المرفقين الإلزاميين للوصفة (البطاقة التأمينية أو الوصفة)، ويستبدل المرفق السابق من نفس النوع. */
export async function uploadPharmacyPrescriptionAttachment(formData: FormData) {
  const prescriptionId = String(formData.get("prescriptionId") ?? "");
  const kind = String(formData.get("kind") ?? "") as PharmacyAttachmentKind;
  const file = formData.get("file");
  if (!prescriptionId || !(file instanceof File)) return { error: "اختر الملف" };
  if (!ATTACHMENT_KINDS.includes(kind)) return { error: "نوع المرفق غير صالح" };

  const prescription = await prisma.pharmacyPrescription.findUnique({
    where: { id: prescriptionId },
    select: { id: true, status: true, company_id: true, created_at: true },
  });
  if (!prescription || prescription.status !== "OPEN") return { error: "الوصفة غير متاحة لإضافة مرفق" };
  if (!isPrescriptionValidToday(prescription.created_at)) return { error: PRESCRIPTION_EXPIRED_MESSAGE };
  const access = await requirePharmacySession(prescription.company_id, "write");
  if ("error" in access) return { error: access.error };

  const stored = await storeAttachmentFile(file, kind);
  if ("error" in stored) return { error: stored.error };

  try {
    const replaced = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "PharmacyPrescription" WHERE "id" = ${prescriptionId} FOR UPDATE`;
      const previous = await tx.pharmacyDispenseAttachment.findMany({ where: { prescription_id: prescriptionId, kind }, select: { id: true, storage_path: true } });
      await tx.pharmacyDispenseAttachment.deleteMany({ where: { id: { in: previous.map((item) => item.id) } } });
      await tx.pharmacyDispenseAttachment.create({
        data: {
          prescription_id: prescriptionId,
          kind,
          uploaded_by_id: access.session.id,
          file_name: stored.fileName,
          mime_type: stored.mime,
          file_size: stored.size,
          storage_path: stored.storagePath,
        },
      });
      await recordAudit(access.session, "PHARMACY_PRESCRIPTION_ATTACHMENT", { prescription_id: prescriptionId, kind, file_name: stored.fileName, replaced: previous.length }, { tx });
      return previous;
    });
    await Promise.all(replaced.map((item) => unlink(path.join(/* turbopackIgnore: true */ process.cwd(), item.storage_path)).catch(() => undefined)));
  } catch (error) {
    await unlink(stored.absolutePath).catch(() => undefined);
    throw error;
  }
  return { success: true };
}

/**
 * ينشئ وصفة روتينية أو كيميائية. الحد اليومي يُفحص ويُرقَّم داخل معاملة مع قفل المستفيد
 * حتى لا يتجاوزه طلبان متزامنان. المزمن لا يمر من هنا؛ له مسار dispenseChronicDrugs.
 */
export async function createPharmacyPrescription(input: {
  companyId: string;
  beneficiaryId: string;
  category: "ROUTINE" | "CHRONIC" | "CHEMICAL";
}) {
  const access = await requirePharmacySession(input.companyId, "write");
  if ("error" in access) return { error: access.error };
  const { session } = access;
  if (input.category === "CHRONIC") return { error: "صرف الأدوية المزمنة يتم من قائمة الأدوية المرتبطة بالمستفيد" };

  const policy = await loadPharmacyPolicy(prisma, input.companyId);
  if (!policy?.pharmacy_config) return { error: "سياسة الصيدلية غير مهيأة" };
  const resolved = resolvePharmacyCategoryPolicy(policy, policy.pharmacy_config, input.category);
  if (!resolved.enabled) return { error: "هذا النوع غير مفعل في سياسة الشركة" };
  const dailyLimit = resolved.dailyLimit ?? 2;

  const facility = await prisma.facility.findFirst({ where: { id: session.id, deleted_at: null }, select: { id: true } });
  if (!facility) return { error: "الحساب الحالي غير مرتبط بمرفق صالح" };

  return prisma.$transaction(async (tx) => {
    await lockBeneficiary(tx, input.beneficiaryId);
    const beneficiary = await tx.beneficiary.findFirst({ where: { id: input.beneficiaryId, company_id: input.companyId, deleted_at: null, status: { not: "SUSPENDED" } }, select: { id: true, chemical_enabled: true, chemical_facility_id: true } });
    if (!beneficiary) return { error: "المستفيد موقوف أو لا يتبع الشركة المختارة" };
    if (input.category === "CHEMICAL" && !beneficiary.chemical_enabled) return { error: "الكيميائي موقوف لهذا المستفيد" };
    if (input.category === "CHEMICAL" && !isChemicalAllowedForFacility(beneficiary, session.parent_facility_id ?? session.id)) return { error: CHEMICAL_FACILITY_MESSAGE };

    const today = getTripoliDayWindow(new Date());
    const todayCount = await tx.pharmacyPrescription.count({
      where: { beneficiary_id: beneficiary.id, medicine_category: input.category, status: { not: "CANCELLED" }, created_at: { gte: today.start, lt: today.end } },
    });
    if (todayCount >= dailyLimit) return { error: `بلغ المستفيد الحد اليومي: ${dailyLimit} وصفات. يتجدد الحد عند منتصف الليل` };

    const latest = await tx.pharmacyPrescription.aggregate({ where: { beneficiary_id: beneficiary.id, medicine_category: input.category }, _max: { prescription_number: true } });
    const prescription = await tx.pharmacyPrescription.create({
      data: {
        beneficiary_id: beneficiary.id,
        company_id: input.companyId,
        created_by_facility_id: session.id,
        medicine_category: input.category,
        prescription_number: (latest._max.prescription_number ?? 0) + 1,
        // لا يُحدد عدد البنود مسبقًا: كل بند يُسجَّل عند صرفه، والحد هو أعلى رقم بند مقبول.
        total_item_count: MAX_PRESCRIPTION_LINE,
      },
      select: { id: true },
    });
    await recordAudit(session, "PHARMACY_PRESCRIPTION_CREATE", { prescription_id: prescription.id, beneficiary_id: beneficiary.id, category: input.category }, { companyId: input.companyId, tx });
    return { success: true, prescriptionId: prescription.id };
  });
}

/**
 * يلغي وصفة اليوم التي لم يُصرف منها شيء فعليًا (فُتحت بالخطأ أو بنوع خاطئ)، فيعود مكانها في الحد اليومي.
 * البنود المصروفة بحركات ملغاة لا تمنع الإلغاء لأن الدفتر هو المرجع.
 */
export async function cancelPharmacyPrescription(prescriptionId: string) {
  const owner = await prisma.pharmacyPrescription.findUnique({ where: { id: prescriptionId }, select: { company_id: true, beneficiary_id: true } });
  if (!owner) return { error: "الوصفة غير موجودة" };
  const access = await requirePharmacySession(owner.company_id, "write");
  if ("error" in access) return { error: access.error };
  const { session } = access;

  return prisma.$transaction(async (tx) => {
    await lockBeneficiary(tx, owner.beneficiary_id);
    const prescription = await tx.pharmacyPrescription.findUnique({ where: { id: prescriptionId }, select: { status: true, created_at: true } });
    if (!prescription || prescription.status !== "OPEN") return { error: "الوصفة غير متاحة للإلغاء" };
    if (!isPrescriptionValidToday(prescription.created_at)) return { error: "لا تُلغى إلا وصفات اليوم" };
    const active = await tx.pharmacyDispense.count({ where: { prescription_id: prescriptionId, ...ACTIVE_DISPENSE } });
    if (active > 0) return { error: "صُرف من هذه الوصفة؛ ألغِ الصرف أولًا" };
    await tx.pharmacyPrescriptionItem.updateMany({
      where: { prescription_id: prescriptionId, status: "RESERVED" },
      data: { status: "AVAILABLE", reserved_by_facility_id: null, reserved_at: null, reservation_expires_at: null },
    });
    await tx.pharmacyPrescription.update({ where: { id: prescriptionId }, data: { status: "CANCELLED" } });
    await tx.auditLog.create({ data: { facility_id: session.id, user: session.username, action: "PHARMACY_PRESCRIPTION_CANCEL", metadata: { prescription_id: prescriptionId } } });
    return { success: true };
  });
}

export async function reservePharmacyPrescriptionItems(prescriptionId: string, sequences: number[]) {
  const owner = await prisma.pharmacyPrescription.findUnique({ where: { id: prescriptionId }, select: { company_id: true } });
  if (!owner) return { error: "الوصفة غير موجودة" };
  const access = await requirePharmacySession(owner.company_id, "write");
  if ("error" in access) return { error: access.error };
  const { session } = access;
  const uniqueSequences = [...new Set(sequences)].filter((sequence) => Number.isInteger(sequence) && sequence > 0);
  if (uniqueSequences.length === 0) return { error: "اختر بندًا واحدًا على الأقل" };

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "PharmacyPrescription" WHERE "id" = ${prescriptionId} FOR UPDATE`;
    const prescription = await tx.pharmacyPrescription.findUnique({
      where: { id: prescriptionId },
      select: {
        id: true,
        status: true,
        total_item_count: true,
        beneficiary_id: true,
        medicine_category: true,
        created_at: true,
      },
    });
    if (!prescription || prescription.status !== "OPEN") return { error: "الوصفة غير متاحة للحجز" };
    if (!isPrescriptionValidToday(prescription.created_at)) return { error: PRESCRIPTION_EXPIRED_MESSAGE };
    if (uniqueSequences.some((sequence) => sequence > prescription.total_item_count)) return { error: "رقم بند غير صالح" };

    const missingAttachment = await findMissingAttachment(tx, prescriptionId);
    if (missingAttachment) return { error: `يجب إرفاق ${ATTACHMENT_LABELS[missingAttachment]} قبل حجز البنود أو الصرف` };

    // Every prescription for the same beneficiary/category shares one item-number space.
    // Locking the beneficiary serializes reservations made concurrently from different
    // prescriptions or facilities, so the same sequence cannot be won twice.
    await tx.$queryRaw`SELECT "id" FROM "Beneficiary" WHERE "id" = ${prescription.beneficiary_id} FOR UPDATE`;
    const now = new Date();
    const occupiedInAnotherPrescription = await tx.pharmacyPrescriptionItem.findFirst({
      where: {
        prescription_id: { not: prescriptionId },
        sequence: { in: uniqueSequences },
        prescription: {
          beneficiary_id: prescription.beneficiary_id,
          medicine_category: prescription.medicine_category,
          status: "OPEN",
        },
        OR: [
          { status: "DISPENSED" },
          { status: "RESERVED", reservation_expires_at: { gt: now } },
        ],
      },
      include: {
        prescription: { select: { prescription_number: true } },
        reserved_by_facility: { select: { name: true } },
        dispensed_by_facility: { select: { name: true } },
      },
    });
    if (occupiedInAnotherPrescription) {
      const facilityName = occupiedInAnotherPrescription.status === "DISPENSED"
        ? occupiedInAnotherPrescription.dispensed_by_facility?.name
        : occupiedInAnotherPrescription.reserved_by_facility?.name;
      return {
        error: `البند ${occupiedInAnotherPrescription.sequence} مستخدم في الوصفة ${occupiedInAnotherPrescription.prescription.prescription_number}${facilityName ? ` لدى ${facilityName}` : ""}`,
      };
    }

    const slots = await tx.pharmacyPrescriptionItem.findMany({ where: { prescription_id: prescriptionId, sequence: { in: uniqueSequences } }, include: { reserved_by_facility: { select: { name: true } }, dispensed_by_facility: { select: { name: true } } } });
    const blocked = slots.find((slot) => slot.status === "DISPENSED" || (slot.status === "RESERVED" && slot.reserved_by_facility_id !== session.id && slot.reservation_expires_at && slot.reservation_expires_at > now));
    if (blocked) return { error: blocked.status === "DISPENSED" ? `البند ${blocked.sequence} مصروف بواسطة ${blocked.dispensed_by_facility?.name ?? "مرفق آخر"}` : `البند ${blocked.sequence} محجوز بواسطة ${blocked.reserved_by_facility?.name ?? "مرفق آخر"}` };

    const expiresAt = new Date(now.getTime() + 15 * 60 * 1000);
    await tx.pharmacyPrescriptionItem.updateMany({
      // الحجز القائم لنفس المرفق لا يُمدَّد، حتى لا يحتكر مرفق البنود بتجديد الحجز بلا نهاية.
      where: { prescription_id: prescriptionId, sequence: { in: uniqueSequences }, OR: [{ status: "AVAILABLE" }, { status: "RESERVED", reservation_expires_at: { lte: now } }] },
      data: { status: "RESERVED", reserved_by_facility_id: session.id, reserved_at: now, reservation_expires_at: expiresAt },
    });
    return { success: true, expiresAt: expiresAt.toISOString() };
  });
}

class PharmacyRuleError extends Error {}

async function releasePrescriptionSlots(tx: Tx, prescriptionId: string, ids: string[]) {
  await tx.pharmacyPrescriptionItem.updateMany({ where: { id: { in: ids } }, data: { status: "AVAILABLE", dispensed_by_facility_id: null, dispensed_at: null } });
  await tx.pharmacyPrescription.updateMany({ where: { id: prescriptionId, status: "COMPLETED" }, data: { status: "OPEN", completed_at: null } });
}

/**
 * يحرر بنود الوصفة التي صُرفت بحركة أُلغيت: يعيدها متاحة ويفك ربط بنود الصرف القديمة بها
 * (القيود الفريدة على prescription_item_id و(prescription_id, sequence) تمنع إعادة الصرف بدون ذلك).
 */
async function releaseCancelledSlots(tx: Tx, prescriptionId: string, sequences?: number[]) {
  const stale = await tx.pharmacyPrescriptionItem.findMany({
    where: {
      prescription_id: prescriptionId,
      ...(sequences ? { sequence: { in: sequences } } : {}),
      status: "DISPENSED",
      dispense_item: { dispense: { OR: [{ status: "CANCELLED" }, { transaction: { is_cancelled: true } }] } },
    },
    select: { id: true },
  });
  if (stale.length === 0) return 0;
  const ids = stale.map((slot) => slot.id);
  await tx.pharmacyDispenseItem.updateMany({ where: { prescription_item_id: { in: ids } }, data: { prescription_item_id: null, prescription_id: null } });
  await releasePrescriptionSlots(tx, prescriptionId, ids);
  return ids.length;
}

type DispenseLine = { sequence: number; price: number; drugId?: string | null; prescriptionItemId?: string | null };

/**
 * يسجل الصرف كاملاً داخل معاملة مقفلة على المستفيد: يحسب السقف (سقف الفئة ضمن السقف العام، على الإجمالي)
 * خلال السنة التأمينية، ثم يكتب الحركة والصرف والبنود ويعيد تسوية الرصيد من الدفتر.
 */
async function recordPharmacyDispense(tx: Tx, input: {
  session: PharmacySession;
  companyId: string;
  beneficiaryId: string;
  category: MedicineCategoryValue;
  lines: DispenseLine[];
  prescriptionId: string | null;
  idempotencyKey: string;
  /** المرفق الذي تُسجَّل الحركة باسمه (الخصم اليدوي من الإدارة)؛ الافتراضي هو الحساب نفسه. */
  facilityId?: string;
  manualNote?: string;
}) {
  const facilityId = input.facilityId ?? input.session.id;
  if (!canAccessAdmin(input.session)) {
    const company = await tx.insuranceCompany.findFirst({
      where: { id: input.companyId, pharmacy_visible_to_facilities: true },
      select: { id: true },
    });
    if (!company) throw new PharmacyRuleError("الشركة غير متاحة للمرافق في قسم الصيدلة");
    if (await isCompanyClosedToFacility(input.session, input.companyId, tx)) throw new PharmacyRuleError(FACILITY_ENTRIES_CLOSED_MESSAGE);
  }
  if (input.category === "CHEMICAL") {
    const beneficiary = await tx.beneficiary.findFirst({ where: { id: input.beneficiaryId, company_id: input.companyId, deleted_at: null }, select: { chemical_enabled: true, chemical_facility_id: true } });
    if (!beneficiary?.chemical_enabled) throw new PharmacyRuleError("الكيميائي موقوف لهذا المستفيد");
    if (!isChemicalAllowedForFacility(beneficiary, input.facilityId ?? input.session.parent_facility_id ?? input.session.id)) throw new PharmacyRuleError(CHEMICAL_FACILITY_MESSAGE);
  }
  const policy = await loadPharmacyPolicy(tx, input.companyId);
  if (!policy?.pharmacy_config) throw new PharmacyRuleError("سياسة الصيدلية غير مهيأة");
  const resolved = resolvePharmacyCategoryPolicy(policy, policy.pharmacy_config, input.category);
  if (!resolved.enabled) throw new PharmacyRuleError("هذا النوع غير مفعل في سياسة الشركة");
  if (input.lines.length === 0) throw new PharmacyRuleError("أدخل بندًا واحدًا على الأقل");
  if (input.lines.some((line) => !Number.isFinite(line.price) || line.price <= 0)) throw new PharmacyRuleError("أدخل سعرًا صحيحًا أكبر من صفر لكل بند");

  const window = getPolicyYearWindow(new Date(), resolved.policyYearStartMonth);
  const consumption = await getPharmacyConsumption(tx, input.beneficiaryId, input.category, window);
  const calculation = calculatePharmacyDispense({
    items: input.lines.map((line) => ({ sequence: line.sequence, price: line.price, drugId: line.drugId ?? null })),
    defaultCoveragePercent: resolved.coveragePercent,
    ceilingBasis: "GROSS",
    ceilingAmount: resolved.categoryCeiling,
    consumedBefore: consumption.category,
    additionalCeilings: [{ ceilingAmount: resolved.overallCeiling, consumedBefore: consumption.overall }],
  });
  if (calculation.remainingBefore !== null && calculation.remainingBefore.lte(0)) {
    throw new PharmacyRuleError("استنفد المستفيد السقف المتاح لهذه الفئة أو للأدوية خلال السنة التأمينية");
  }
  // لا يُسمح بتجاوز السقف المخصص لأي نوع (روتيني، مزمن، كيميائي)، ولا ينتقل الفرق إلى المستفيد.
  if (calculation.remainingBefore !== null && calculation.grossTotal.gt(calculation.remainingBefore)) {
    throw new PharmacyRuleError(`إجمالي الصرف (${calculation.grossTotal.toFixed(2)}) يتجاوز المتبقي من السقف المخصص (${calculation.remainingBefore.toFixed(2)} د.ل)`);
  }

  // لا رصيد عام للصيدلية: الحد هو سقوف سياسة الأدوية خلال السنة التأمينية فقط (حركاتها من نوع PHARMACY معزولة).

  const facility = await tx.facility.findUnique({ where: { id: facilityId }, select: { name: true } });
  const transaction = await tx.transaction.create({
    data: {
      beneficiary_id: input.beneficiaryId,
      facility_id: facilityId,
      company_id: input.companyId,
      service_type_id: policy.service_type_id,
      type: "PHARMACY",
      amount: calculation.grossTotal,
      idempotency_key: `pharmacy:${input.idempotencyKey}`,
      service_category: input.category,
      original_company_share: calculation.companyTotal,
      original_patient_share: calculation.patientTotal,
      actual_company_share: calculation.companyTotal,
      actual_patient_share: calculation.patientTotal,
      ceiling_consumed: calculation.ceilingConsumption,
      consumed_before: calculation.consumedBefore,
      consumed_after: calculation.consumedAfter,
      remaining_ceiling_before: calculation.remainingBefore,
      remaining_ceiling_after: calculation.remainingAfter,
      policy_snapshot: JSON.parse(JSON.stringify({ policy, resolved })),
      calc_metadata: { ceilingBasis: "GROSS", policyYearStart: window.start.toISOString(), overallConsumedBefore: consumption.overall.toFixed(2) },
    },
  });

  const lineBySequence = new Map(input.lines.map((line) => [line.sequence, line]));
  const dispense = await tx.pharmacyDispense.create({
    data: {
      beneficiary_id: input.beneficiaryId,
      company_id: input.companyId,
      facility_id: facilityId,
      medicine_category: input.category,
      prescription_id: input.prescriptionId,
      item_count: calculation.itemCount,
      gross_total: calculation.grossTotal,
      company_total: calculation.companyTotal,
      patient_total: calculation.patientTotal,
      transaction_id: transaction.id,
      idempotency_key: input.idempotencyKey,
      items: {
        create: calculation.items.map((item) => ({
          sequence: item.sequence,
          drug_id: item.drugId,
          prescription_id: input.prescriptionId,
          prescription_item_id: lineBySequence.get(item.sequence)?.prescriptionItemId ?? null,
          price: item.price,
          coverage_percent: item.coveragePercent,
          company_share: item.companyShare,
          patient_share: item.patientShare,
        })),
      },
    },
    select: { id: true },
  });

  await tx.auditLog.create({
    data: {
      facility_id: input.session.id,
      user: input.session.username,
      action: input.facilityId ? "PHARMACY_MANUAL_DISPENSE" : "PHARMACY_DISPENSE",
      metadata: {
        ...(input.facilityId ? { manual: true, facility_id: facilityId, note: input.manualNote ?? null } : {}),
        dispense_id: dispense.id,
        transaction_id: transaction.id,
        beneficiary_id: input.beneficiaryId,
        category: input.category,
        facility_name: facility?.name ?? null,
        gross_total: calculation.grossTotal.toFixed(2),
        company_total: calculation.companyTotal.toFixed(2),
        patient_total: calculation.patientTotal.toFixed(2),
      },
    },
  });

  return {
    dispenseId: dispense.id,
    grossTotal: Number(calculation.grossTotal),
    companyTotal: Number(calculation.companyTotal),
    patientTotal: Number(calculation.patientTotal),
    remainingAfter: calculation.remainingAfter === null ? null : Number(calculation.remainingAfter),
  };
}

/** كل دواء مزمن يُصرف مرة كل chronic_interval_days يومًا (من أي مرفق)، ما لم تُعِد الإدارة تفعيله. */
async function assertChronicEligible(tx: Tx, companyId: string, beneficiaryId: string, links: Array<{ id: string; drug_id: string; imported_last_dispensed_at: Date | null; imported_last_facility: string | null; unlocked_at: Date | null; drug: { name: string } }>) {
  const policy = await loadPharmacyPolicy(tx, companyId);
  const intervalDays = policy?.pharmacy_config?.chronic_interval_days ?? 28;
  const now = new Date();
  const floor = await getChronicLockFloor(tx, companyId);
  const lastItems = await tx.pharmacyDispenseItem.findMany({
    where: { drug_id: { in: links.map((link) => link.drug_id) }, dispense: { beneficiary_id: beneficiaryId, medicine_category: "CHRONIC", ...ACTIVE_DISPENSE } },
    orderBy: { dispense: { created_at: "desc" } },
    distinct: ["drug_id"],
    select: { drug_id: true, dispense: { select: { created_at: true, facility: { select: { name: true } } } } },
  });
  const lastByDrug = new Map(lastItems.map((item) => [item.drug_id, item.dispense]));
  for (const link of links) {
    const system = lastByDrug.get(link.drug_id);
    const lastAt = chronicLockAt(latestChronicDispense(system?.created_at, link.imported_last_dispensed_at), floor);
    if (lastAt && !isChronicLockCleared(lastAt, link.unlocked_at) && !isChronicDrugEligible(lastAt, intervalDays, now)) {
      const where = lastAt === system?.created_at ? `لدى ${system.facility.name}` : link.imported_last_facility ? `لدى ${link.imported_last_facility}` : "قبل المنظومة";
      const next = formatDateTripoli(getNextChronicEligibleDate(lastAt, intervalDays));
      throw new PharmacyRuleError(`${link.drug.name} صُرف ${where}، ويُسمح بصرفه مجددًا من ${next}`);
    }
  }
  const overrides = links.filter((link) => link.unlocked_at).map((link) => link.id);
  // Both callers hold the beneficiary lock and record the dispense in this transaction.
  if (overrides.length) await tx.beneficiaryChronicDrug.updateMany({
    where: { beneficiary_id: beneficiaryId, id: { in: overrides } },
    data: { unlocked_at: null },
  });
}

function toErrorResult(error: unknown) {
  if (error instanceof PharmacyRuleError) return { error: error.message };
  throw error;
}

/**
 * صرف بنود وصفة روتينية أو كيميائية: يدخل المرفق رقم البند كما في الوصفة وسعره.
 * البند يجب ألا يكون مصروفًا أو محجوزًا لمرفق آخر، والمرفقان الإلزاميان يجب أن يكونا موجودين.
 */
export async function dispensePharmacyPrescriptionItems(input: {
  prescriptionId: string;
  items: Array<{ sequence: number; price: number }>;
  idempotencyKey: string;
}) {
  const owner = await prisma.pharmacyPrescription.findUnique({ where: { id: input.prescriptionId }, select: { company_id: true, beneficiary_id: true } });
  if (!owner) return { error: "الوصفة غير موجودة" };
  const access = await requirePharmacySession(owner.company_id, "write");
  if ("error" in access) return { error: access.error };
  const { session } = access;
  if (!input.idempotencyKey) return { error: "طلب غير صالح" };
  const sequences = input.items.map((item) => item.sequence);
  if (sequences.some((sequence) => !Number.isInteger(sequence) || sequence < 1)) return { error: "رقم بند غير صالح" };
  if (new Set(sequences).size !== sequences.length) return { error: "رقم البند مكرر" };

  const existing = await prisma.pharmacyDispense.findUnique({ where: { idempotency_key: input.idempotencyKey }, select: { id: true } });
  if (existing) return { success: true, duplicated: true, dispenseId: existing.id };

  try {
    const outcome = await prisma.$transaction(async (tx) => {
      await lockBeneficiary(tx, owner.beneficiary_id);
      await tx.$queryRaw`SELECT "id" FROM "PharmacyPrescription" WHERE "id" = ${input.prescriptionId} FOR UPDATE`;
      const prescription = await tx.pharmacyPrescription.findUnique({
        where: { id: input.prescriptionId },
        select: { id: true, status: true, created_at: true, total_item_count: true, medicine_category: true, beneficiary: { select: { status: true, deleted_at: true, chemical_enabled: true } } },
      });
      if (!prescription || prescription.status !== "OPEN") throw new PharmacyRuleError("الوصفة غير متاحة للصرف");
      if (!isPrescriptionValidToday(prescription.created_at)) throw new PharmacyRuleError(PRESCRIPTION_EXPIRED_MESSAGE);
      if (prescription.beneficiary.deleted_at || prescription.beneficiary.status === "SUSPENDED") throw new PharmacyRuleError("المستفيد موقوف");
      if (prescription.medicine_category === "CHEMICAL" && !prescription.beneficiary.chemical_enabled) throw new PharmacyRuleError("الكيميائي موقوف لهذا المستفيد");
      if (prescription.medicine_category === "CHRONIC") throw new PharmacyRuleError("صرف الأدوية المزمنة يتم من قائمة الأدوية المرتبطة بالمستفيد");
      if (sequences.some((sequence) => sequence > prescription.total_item_count)) throw new PharmacyRuleError(`رقم البند يجب أن يكون بين 1 و${prescription.total_item_count}`);

      const missingAttachment = await findMissingAttachment(tx, prescription.id);
      if (missingAttachment) throw new PharmacyRuleError(`يجب إرفاق ${ATTACHMENT_LABELS[missingAttachment]} قبل الصرف`);

      const now = new Date();
      // البنود تُنشأ عند أول صرف لها؛ القيد الفريد (prescription_id, sequence) يمنع التكرار.
      await tx.pharmacyPrescriptionItem.createMany({ data: sequences.map((sequence) => ({ prescription_id: prescription.id, sequence })), skipDuplicates: true });
      // إصلاح ذاتي: بند معلَّم مصروفًا لكن حركته أُلغيت (من أي شاشة) يُحرَّر قبل الفحص.
      await releaseCancelledSlots(tx, prescription.id, sequences);
      const slots = await tx.pharmacyPrescriptionItem.findMany({
        where: { prescription_id: prescription.id, sequence: { in: sequences } },
        include: { reserved_by_facility: { select: { name: true } }, dispensed_by_facility: { select: { name: true } } },
      });
      for (const slot of slots) {
        if (slot.status === "DISPENSED") throw new PharmacyRuleError(`البند ${slot.sequence} مصروف مسبقًا لدى ${slot.dispensed_by_facility?.name ?? "مرفق آخر"}`);
        const heldByOther = slot.status === "RESERVED" && slot.reserved_by_facility_id !== session.id && slot.reservation_expires_at && slot.reservation_expires_at > now;
        if (heldByOther) throw new PharmacyRuleError(`البند ${slot.sequence} محجوز لدى ${slot.reserved_by_facility?.name ?? "مرفق آخر"}`);
      }
      const slotBySequence = new Map(slots.map((slot) => [slot.sequence, slot]));

      const result = await recordPharmacyDispense(tx, {
        session,
        companyId: owner.company_id,
        beneficiaryId: owner.beneficiary_id,
        category: prescription.medicine_category,
        prescriptionId: prescription.id,
        idempotencyKey: input.idempotencyKey,
        lines: input.items.map((item) => ({ sequence: item.sequence, price: Number(item.price), prescriptionItemId: slotBySequence.get(item.sequence)?.id ?? null })),
      });

      await tx.pharmacyPrescriptionItem.updateMany({
        where: { prescription_id: prescription.id, sequence: { in: sequences } },
        data: { status: "DISPENSED", dispensed_by_facility_id: session.id, dispensed_at: now, reserved_by_facility_id: null, reserved_at: null, reservation_expires_at: null },
      });

      return { success: true, duplicated: false, ...result };
    });
    // بعد الحفظ: إشعار المستفيد ورسالة «تم الصرف» في محادثة طلبه.
    void notifyBeneficiaryOfDispense(outcome.dispenseId);
    return outcome;
  } catch (error) {
    return toErrorResult(error);
  }
}

/**
 * صرف الأدوية المزمنة: لا وصفات، بل الأدوية المرتبطة بالمستفيد فقط. كل دواء يُصرف مرة كل
 * chronic_interval_days يومًا (من أي مرفق). يُرفق مع الطلب صورة البطاقة التأمينية فقط؛ لا وصفة لأن الأدوية مرتبطة بالمستفيد.
 * FormData: companyId, beneficiaryId, idempotencyKey, items (JSON: [{ chronicDrugId, price }]), insuranceCard أو orderId (لاستخدام بطاقة الطلب).
 */
export async function dispenseChronicDrugs(formData: FormData) {
  const companyId = String(formData.get("companyId") ?? "");
  const beneficiaryId = String(formData.get("beneficiaryId") ?? "");
  const idempotencyKey = String(formData.get("idempotencyKey") ?? "");
  const access = await requirePharmacySession(companyId, "write");
  if ("error" in access) return { error: access.error };
  const { session } = access;
  if (!beneficiaryId || !idempotencyKey) return { error: "طلب غير صالح" };

  let items: Array<{ chronicDrugId: string; price: number }>;
  try {
    const parsed = JSON.parse(String(formData.get("items") ?? "[]"));
    if (!Array.isArray(parsed)) throw new Error("items");
    items = parsed.map((item) => ({ chronicDrugId: String(item.chronicDrugId), price: Number(item.price) }));
  } catch {
    return { error: "بيانات الأدوية غير صالحة" };
  }
  if (items.length === 0) return { error: "اختر دواءً واحدًا على الأقل" };
  if (new Set(items.map((item) => item.chronicDrugId)).size !== items.length) return { error: "الدواء مكرر في الطلب" };

  const existing = await prisma.pharmacyDispense.findUnique({ where: { idempotency_key: idempotencyKey }, select: { id: true } });
  if (existing) return { success: true, duplicated: true, dispenseId: existing.id };

  const files: Array<[PharmacyAttachmentKind, FormDataEntryValue | null]> = [["INSURANCE_CARD", formData.get("insuranceCard")]];
  const stored: StoredFile[] = [];
  const cleanup = () => Promise.all(stored.map((file) => unlink(file.absolutePath).catch(() => undefined)));
  // عند الصرف من طلب المستفيد تُستخدم البطاقة التي أرسلها في المحادثة (نسخة مستقلة) بدل إعادة رفعها.
  const orderId = String(formData.get("orderId") ?? "");
  if (orderId && !(files[0][1] instanceof File)) {
    const card = await prisma.pharmacyOrderMessage.findFirst({
      where: { order: { id: orderId, facility_id: session.id, beneficiary_id: beneficiaryId }, sender: "BENEFICIARY", attachment_kind: "INSURANCE_CARD" },
      orderBy: { created_at: "desc" },
      select: { file_name: true, mime_type: true, storage_path: true },
    });
    if (!card?.storage_path) return { error: "لم يُرسل المستفيد صورة البطاقة في الطلب" };
    const storagePath = path.join("storage", "pharmacy-prescriptions", `${randomUUID()}${path.extname(card.storage_path)}`);
    const absolutePath = path.join(/* turbopackIgnore: true */ process.cwd(), storagePath);
    await copyFile(path.join(/* turbopackIgnore: true */ process.cwd(), card.storage_path), absolutePath);
    stored.push({ kind: "INSURANCE_CARD", fileName: card.file_name ?? "card", mime: card.mime_type ?? "image/webp", size: 0, storagePath, absolutePath });
    files.length = 0;
  }
  for (const [kind, file] of files) {
    if (!(file instanceof File)) {
      await cleanup();
      return { error: `يجب إرفاق ${ATTACHMENT_LABELS[kind]}` };
    }
    const result = await storeAttachmentFile(file, kind);
    if ("error" in result) {
      await cleanup();
      return { error: result.error };
    }
    stored.push(result);
  }

  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const beneficiary = await tx.beneficiary.findFirst({ where: { id: beneficiaryId, company_id: companyId, deleted_at: null, status: { not: "SUSPENDED" } }, select: { id: true } });
      if (!beneficiary) throw new PharmacyRuleError("المستفيد موقوف أو لا يتبع الشركة المختارة");
      await lockBeneficiary(tx, beneficiary.id);

      const links = await tx.beneficiaryChronicDrug.findMany({
        where: { beneficiary_id: beneficiary.id, active: true },
        select: { id: true, drug_id: true, imported_last_dispensed_at: true, imported_last_facility: true, unlocked_at: true, drug: { select: { name: true } } },
      });
      if (links.length === 0) throw new PharmacyRuleError("المستفيد غير مشمول بخدمة الأدوية المزمنة: لا توجد أدوية مرتبطة به");
      const linkById = new Map(links.map((link) => [link.id, link]));
      if (items.some((item) => !linkById.has(item.chronicDrugId))) throw new PharmacyRuleError("أحد الأدوية المختارة غير مرتبط بالمستفيد");

      await assertChronicEligible(tx, companyId, beneficiary.id, items.map((item) => linkById.get(item.chronicDrugId)!));

      const result = await recordPharmacyDispense(tx, {
        session,
        companyId,
        beneficiaryId: beneficiary.id,
        category: "CHRONIC",
        prescriptionId: null,
        idempotencyKey,
        lines: items.map((item, index) => ({ sequence: index + 1, price: item.price, drugId: linkById.get(item.chronicDrugId)!.drug_id })),
      });
      await tx.pharmacyDispenseAttachment.createMany({
        data: stored.map((file) => ({
          dispense_id: result.dispenseId,
          kind: file.kind,
          uploaded_by_id: session.id,
          file_name: file.fileName,
          mime_type: file.mime,
          file_size: file.size,
          storage_path: file.storagePath,
        })),
      });
      return { success: true, duplicated: false, ...result };
    });
    void notifyBeneficiaryOfDispense(outcome.dispenseId);
    return outcome;
  } catch (error) {
    await cleanup();
    return toErrorResult(error);
  }
}

/**
 * إلغاء صرف صيدلية: يُلغي الحركة المالية بنفس نواة الإلغاء العامة (رصيد من الدفتر + حركة عاكسة)،
 * ويعلّم الصرف ملغى ويحرر بنود الوصفة لإعادة صرفها. "التعديل" = إلغاء ثم صرف جديد بالقيم الصحيحة،
 * حتى يبقى كل رقم مالي مشتقًا من حركات سليمة بلا تعديل في المكان.
 * يُسمح لصاحب صلاحية إلغاء الحركات، أو للمرفق نفسه في يوم الصرف ذاته (بتوقيت طرابلس).
 */
/**
 * السماح بصرف مبكر لدواء مقفل لمستفيد محدد، مرة واحدة.
 */
export async function unlockChronicDrug(chronicDrugId: string, reason: string) {
  const link = await prisma.beneficiaryChronicDrug.findUnique({ where: { id: chronicDrugId }, select: { id: true, beneficiary: { select: { id: true, company_id: true } }, drug: { select: { name: true } } } });
  if (!link) return { error: "الدواء غير موجود" };
  const access = await requirePharmacySession(link.beneficiary.company_id, "read");
  if ("error" in access) return { error: access.error };
  if (!canAccessAdmin(access.session) || !hasPermission(access.session, "manage_pharmacy_chronic")) return { error: "الصرف المبكر يتطلب صلاحية إدارة الأدوية المزمنة" };
  const note = typeof reason === "string" ? reason.trim() : "";
  if (!note || note.length > 300) return { error: "اكتب سبب الصرف المبكر في 300 حرف أو أقل" };
  const companyId = link.beneficiary.company_id;
  if (!companyId) return { error: "المستفيد غير مرتبط بشركة" };
  return prisma.$transaction(async (tx) => {
    await lockBeneficiary(tx, link.beneficiary.id);
    const beneficiary = await tx.beneficiary.findFirst({
      where: { id: link.beneficiary.id, company_id: companyId, deleted_at: null },
      select: { id: true },
    });
    if (!beneficiary) return { error: "المستفيد غير متاح ضمن الشركة" };
    const policy = await loadPharmacyPolicy(tx, companyId);
    const now = new Date();
    const drugs = await getChronicDrugStatuses(beneficiary.id, policy?.pharmacy_config?.chronic_interval_days ?? 28, now, tx);
    const drug = drugs.find((item) => item.id === link.id);
    if (!drug || drug.eligible) return { error: "يُمنح الاستثناء للدواء المقفل فقط" };
    await tx.beneficiaryChronicDrug.update({ where: { id: link.id }, data: { unlocked_at: now } });
    await tx.auditLog.create({ data: { facility_id: access.session.id, user: access.session.username, action: "PHARMACY_CHRONIC_UNLOCK", metadata: { chronic_drug_id: link.id, beneficiary_id: beneficiary.id, drug: drug.drug_name, reason: note, original_next_eligible_at: drug.next_eligible_at } } });
    return { success: true };
  });
}

/**
 * تعديل صرف قائم في مكانه (بدون حذف ولا إعادة رفع المرفقات): أسعار البنود تُعاد بحسب
 * سياسة الشركة الحالية، ويُحسب السقف باستبعاد هذا الصرف نفسه. save=false معاينة فقط.
 */
export async function editPharmacyDispense(
  dispenseId: string,
  prices: Array<{ sequence: number; price: number }>,
  save: boolean,
  cancelledSequences: number[] = [],
) {
  const target = await prisma.pharmacyDispense.findUnique({
    where: { id: dispenseId },
    select: { company_id: true, facility_id: true, beneficiary_id: true, created_at: true, transaction_id: true },
  });
  if (!target) return { error: "الصرف غير موجود" };
  const access = await requirePharmacySession(target.company_id, "write");
  if ("error" in access) return { error: access.error };
  const { session } = access;
  if (!(await canActOnFacilityRecord(session, target.facility_id))) return { error: "الصرف غير موجود" };
  const today = getTripoliDayWindow(new Date());
  const ownSameDay = target.facility_id === session.id && target.created_at >= today.start && target.created_at < today.end;
  if (!hasPermission(session, "cancel_transactions") && !ownSameDay) return { error: "تعديل الصرف بعد يومه يتطلب صلاحية إلغاء الحركات" };
  if (!Array.isArray(cancelledSequences) || cancelledSequences.some((sequence) => !Number.isSafeInteger(sequence) || sequence < 1)) {
    return { error: "رقم بند غير صالح" };
  }
  const cancelled = new Set(cancelledSequences);
  if (cancelled.size && !hasPermission(session, "cancel_pharmacy_dispense_item")) {
    return { error: "إلغاء بند من فاتورة صيدلية يتطلب صلاحية مستقلة" };
  }

  try {
    return await prisma.$transaction(async (tx) => {
      // الإلغاء الكامل يقفل الحركة المالية ثم المستفيد بالترتيب نفسه.
      await tx.$queryRaw`SELECT "id" FROM "Transaction" WHERE "id" = ${target.transaction_id} FOR UPDATE`;
      await lockBeneficiary(tx, target.beneficiary_id);
      const dispense = await tx.pharmacyDispense.findUnique({
        where: { id: dispenseId },
        select: { id: true, company_id: true, beneficiary_id: true, created_at: true, status: true, medicine_category: true, gross_total: true, company_total: true, patient_total: true, transaction_id: true, prescription_id: true, transaction: { select: { is_cancelled: true } } },
      });
      if (!dispense) throw new PharmacyRuleError("الصرف غير موجود");
      if (dispense.status === "CANCELLED" || dispense.transaction.is_cancelled) throw new PharmacyRuleError("لا يمكن تعديل صرف محذوف");
      const items = await tx.pharmacyDispenseItem.findMany({
        where: { dispense_id: dispense.id },
        orderBy: { sequence: "asc" },
        select: { id: true, sequence: true, drug_id: true, prescription_item_id: true, price: true, company_share: true, patient_share: true },
      });
      const removedItems = items.filter((item) => cancelled.has(item.sequence));
      if (removedItems.length !== cancelled.size) throw new PharmacyRuleError("تغيّرت بنود الفاتورة. أعد فتح نافذة التعديل");
      if (removedItems.length && removedItems.length === items.length) {
        throw new PharmacyRuleError("يجب إبقاء بند واحد على الأقل في الفاتورة");
      }
      const priceOf = new Map(prices.map((line) => [Number(line.sequence), Number(line.price)]));
      const lines = items.filter((item) => !cancelled.has(item.sequence)).map((item) => ({ sequence: item.sequence, drugId: item.drug_id, price: priceOf.get(item.sequence) ?? Number(item.price) }));
      if (lines.some((line) => !Number.isFinite(line.price) || line.price <= 0 || line.price > 1_000_000)) throw new PharmacyRuleError("أدخل سعرًا صحيحًا أكبر من صفر لكل بند");

      const policy = await loadPharmacyPolicy(tx, dispense.company_id);
      if (!policy?.pharmacy_config) throw new PharmacyRuleError("سياسة الصيدلية غير مهيأة");
      const resolved = resolvePharmacyCategoryPolicy(policy, policy.pharmacy_config, dispense.medicine_category);
      const window = getPolicyYearWindow(dispense.created_at, resolved.policyYearStartMonth);
      const consumption = await getPharmacyConsumption(tx, dispense.beneficiary_id, dispense.medicine_category, window);
      // الصرف نفسه داخل الاستهلاك؛ يُستبعد ليُحسب بقيمته الجديدة.
      const own = new Prisma.Decimal(dispense.gross_total ?? 0);
      const calculation = calculatePharmacyDispense({
        items: lines,
        defaultCoveragePercent: resolved.coveragePercent,
        ceilingBasis: "GROSS",
        ceilingAmount: resolved.categoryCeiling,
        consumedBefore: consumption.category.minus(own),
        additionalCeilings: [{ ceilingAmount: resolved.overallCeiling, consumedBefore: consumption.overall.minus(own) }],
      });
      if (calculation.remainingBefore !== null && calculation.grossTotal.gt(calculation.remainingBefore)) {
        throw new PharmacyRuleError(`الإجمالي (${calculation.grossTotal.toFixed(2)}) يتجاوز المتبقي من السقف (${calculation.remainingBefore.toFixed(2)} د.ل)`);
      }
      const result = {
        success: true as const,
        coveragePercent: Number(resolved.coveragePercent),
        before: { gross: Number(dispense.gross_total ?? 0), company: Number(dispense.company_total ?? 0), patient: Number(dispense.patient_total ?? 0) },
        after: { gross: Number(calculation.grossTotal), company: Number(calculation.companyTotal), patient: Number(calculation.patientTotal) },
        items: calculation.items.map((item) => ({ sequence: item.sequence, price: Number(item.price), company: Number(item.companyShare), patient: Number(item.patientShare) })),
      };
      if (!save) return result;

      if (removedItems.length) {
        await tx.pharmacyDispenseItem.deleteMany({ where: { id: { in: removedItems.map((item) => item.id) } } });
        const slotIds = removedItems.flatMap((item) => item.prescription_item_id ? [item.prescription_item_id] : []);
        if (dispense.prescription_id && slotIds.length) {
          await releasePrescriptionSlots(tx, dispense.prescription_id, slotIds);
        }
      }
      const idBySequence = new Map(items.map((item) => [item.sequence, item.id]));
      for (const item of calculation.items) {
        await tx.pharmacyDispenseItem.update({ where: { id: idBySequence.get(item.sequence)! }, data: { price: item.price, coverage_percent: item.coveragePercent, company_share: item.companyShare, patient_share: item.patientShare } });
      }
      await tx.pharmacyDispense.update({ where: { id: dispense.id }, data: { item_count: calculation.itemCount, gross_total: calculation.grossTotal, company_total: calculation.companyTotal, patient_total: calculation.patientTotal } });
      await tx.transaction.update({
        where: { id: dispense.transaction_id },
        data: {
          amount: calculation.grossTotal,
          original_company_share: calculation.companyTotal, original_patient_share: calculation.patientTotal,
          actual_company_share: calculation.companyTotal, actual_patient_share: calculation.patientTotal,
          ceiling_consumed: calculation.ceilingConsumption, consumed_before: calculation.consumedBefore, consumed_after: calculation.consumedAfter,
          remaining_ceiling_before: calculation.remainingBefore, remaining_ceiling_after: calculation.remainingAfter,
          policy_snapshot: JSON.parse(JSON.stringify({ policy, resolved })),
        },
      });
      await tx.auditLog.create({ data: {
        facility_id: session.id, user: session.username, action: "PHARMACY_DISPENSE_EDIT",
        metadata: {
          dispense_id: dispense.id, transaction_id: dispense.transaction_id, before: result.before, after: result.after,
          cancelled_items: removedItems.map((item) => ({
            id: item.id, sequence: item.sequence, drug_id: item.drug_id, prescription_item_id: item.prescription_item_id,
            price: item.price.toFixed(2), company_share: item.company_share.toFixed(2), patient_share: item.patient_share.toFixed(2),
          })),
        },
      } });
      return result;
    });
  } catch (error) {
    return toErrorResult(error);
  }
}

/**
 * استبدال صورة البطاقة التأمينية أو الوصفة لصرف قائم (بنفس صلاحية تعديل الصرف).
 * المرفق الجديد يُربط بالصرف نفسه؛ مرفقات الوصفة الأصلية لا تُحذف لأنها قد تخص صرفًا آخر.
 */
export async function replacePharmacyDispenseAttachment(formData: FormData) {
  const dispenseId = String(formData.get("dispenseId") ?? "");
  const kind = String(formData.get("kind") ?? "") as PharmacyAttachmentKind;
  const file = formData.get("file");
  if (!dispenseId || !(file instanceof File) || file.size === 0) return { error: "اختر الملف" };
  if (!ATTACHMENT_KINDS.includes(kind)) return { error: "نوع المرفق غير صالح" };
  const dispense = await prisma.pharmacyDispense.findUnique({
    where: { id: dispenseId },
    select: { id: true, company_id: true, facility_id: true, created_at: true, status: true, transaction: { select: { is_cancelled: true } } },
  });
  if (!dispense) return { error: "الصرف غير موجود" };
  const access = await requirePharmacySession(dispense.company_id, "write");
  if ("error" in access) return { error: access.error };
  const { session } = access;
  if (!(await canActOnFacilityRecord(session, dispense.facility_id))) return { error: "الصرف غير موجود" };
  const today = getTripoliDayWindow(new Date());
  const ownSameDay = dispense.facility_id === session.id && dispense.created_at >= today.start && dispense.created_at < today.end;
  if (!hasPermission(session, "cancel_transactions") && !ownSameDay) return { error: "تعديل الصرف بعد يومه يتطلب صلاحية إلغاء الحركات" };
  if (dispense.status === "CANCELLED" || dispense.transaction.is_cancelled) return { error: "لا يمكن تعديل صرف محذوف" };

  const stored = await storeAttachmentFile(file, kind);
  if ("error" in stored) return { error: stored.error };
  try {
    const replaced = await prisma.$transaction(async (tx) => {
      const previous = await tx.pharmacyDispenseAttachment.findMany({ where: { dispense_id: dispense.id, kind }, select: { id: true, storage_path: true } });
      await tx.pharmacyDispenseAttachment.deleteMany({ where: { id: { in: previous.map((item) => item.id) } } });
      await tx.pharmacyDispenseAttachment.create({
        data: { dispense_id: dispense.id, kind, uploaded_by_id: session.id, file_name: stored.fileName, mime_type: stored.mime, file_size: stored.size, storage_path: stored.storagePath },
      });
      await recordAudit(session, "PHARMACY_DISPENSE_ATTACHMENT", { dispense_id: dispense.id, kind, file_name: stored.fileName, replaced: previous.length }, { tx });
      return previous;
    });
    await Promise.all(replaced.map((item) => unlink(path.join(/* turbopackIgnore: true */ process.cwd(), item.storage_path)).catch(() => undefined)));
  } catch (error) {
    await unlink(stored.absolutePath).catch(() => undefined);
    return toErrorResult(error);
  }
  return { success: true };
}

export async function cancelPharmacyDispense(dispenseId: string, reason: string) {
  const dispense = await prisma.pharmacyDispense.findUnique({
    where: { id: dispenseId },
    select: { id: true, company_id: true, facility_id: true, created_at: true, transaction_id: true, prescription_id: true, status: true },
  });
  if (!dispense) return { error: "الصرف غير موجود" };
  const access = await requirePharmacySession(dispense.company_id, "write");
  if ("error" in access) return { error: access.error };
  const { session } = access;
  if (!(await canActOnFacilityRecord(session, dispense.facility_id))) return { error: "الصرف غير موجود" };
  const today = getTripoliDayWindow(new Date());
  const ownSameDay = dispense.facility_id === session.id && dispense.created_at >= today.start && dispense.created_at < today.end;
  if (!hasPermission(session, "cancel_transactions") && !ownSameDay) {
    return { error: "يمكن للمرفق إلغاء صرفه في نفس اليوم فقط؛ بعد ذلك يتطلب صلاحية إلغاء الحركات" };
  }
  const cleanReason = reason.trim().slice(0, 300);
  if (cleanReason.length < 3) return { error: "اكتب سبب الإلغاء" };

  try {
    await prisma.$transaction(async (tx) => {
      try {
        await cancelTransactionInTx(tx, dispense.transaction_id, { id: session.id, username: session.username });
      } catch (error) {
        // حركة ملغاة مسبقًا من شاشة أخرى: نكمل مزامنة حالة الصرف والبنود فقط.
        if (!(error instanceof Error && error.message === "TX_ALREADY_CANCELLED")) throw error;
      }
      await tx.pharmacyDispense.update({ where: { id: dispense.id }, data: { status: "CANCELLED", cancelled_at: new Date(), cancellation_reason: cleanReason } });
      if (dispense.prescription_id) await releaseCancelledSlots(tx, dispense.prescription_id);
      await tx.auditLog.create({
        data: { facility_id: session.id, user: session.username, action: "PHARMACY_DISPENSE_CANCEL", metadata: { dispense_id: dispense.id, transaction_id: dispense.transaction_id, reason: cleanReason } },
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message === "TX_NOT_FOUND") return { error: "الحركة المالية غير موجودة" };
    throw error;
  }
  return { success: true };
}

/**
 * إلغاء جماعي (حذف ناعم): كل صرف يُلغى بنفس قواعد الإلغاء المفرد وفي معاملة مستقلة،
 * فيبقى السجل مع سببه وتُعكس حركته المالية. ما يفشل يُعاد مع سببه ولا يوقف الباقي.
 */
export async function cancelPharmacyDispenses(dispenseIds: string[], reason: string) {
  const ids = [...new Set(dispenseIds.map(String))].slice(0, 100);
  if (ids.length === 0) return { error: "لم يتم تحديد أي حركة" };
  if (reason.trim().length < 3) return { error: "اكتب سبب الإلغاء" };
  let cancelled = 0;
  const failed: Array<{ id: string; error: string }> = [];
  for (const id of ids) {
    const result = await cancelPharmacyDispense(id, reason);
    if ("error" in result && result.error) failed.push({ id, error: result.error });
    else cancelled += 1;
  }
  return { success: true, cancelled, failed };
}

type BulkOutcome = { success: true; done: number; failed: Array<{ id: string; error: string }> } | { error: string };

async function eachDispense(ids: string[], run: (dispenseId: string) => Promise<string | null>): Promise<BulkOutcome> {
  const unique = [...new Set(ids.map(String))].slice(0, 100);
  if (unique.length === 0) return { error: "لم يتم تحديد أي حركة" };
  let done = 0;
  const failed: Array<{ id: string; error: string }> = [];
  for (const id of unique) {
    const error = await run(id).catch((cause) => (cause instanceof PharmacyRuleError ? cause.message : "تعذر تنفيذ العملية"));
    if (error) failed.push({ id, error });
    else done += 1;
  }
  return { success: true, done, failed };
}

/**
 * استعادة صرف ملغى (من سلة المحذوفات): تعود الحركة سارية ويُحتسب على السقف من جديد.
 * صرف الوصفة (روتيني/أورام) لا يُستعاد لأن بنود وصفته حُررت وقد تكون صُرفت مجددًا؛ يُصرف من نافذة الصرف.
 */
export async function restorePharmacyDispenses(dispenseIds: string[]) {
  return eachDispense(dispenseIds, async (id) => {
    const target = await prisma.pharmacyDispense.findUnique({ where: { id }, select: { company_id: true, facility_id: true, beneficiary_id: true, transaction_id: true } });
    if (!target) return "الصرف غير موجود";
    const access = await requirePharmacySession(target.company_id, "write");
    if ("error" in access) return access.error ?? "غير مصرح";
    if (!(await canActOnFacilityRecord(access.session, target.facility_id))) return "الصرف غير موجود";
    if (!hasPermission(access.session, "cancel_transactions")) return "الاستعادة تتطلب صلاحية إلغاء الحركات";
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ${target.transaction_id} FOR UPDATE`;
      await lockBeneficiary(tx, target.beneficiary_id);
      const dispense = await tx.pharmacyDispense.findUnique({
        where: { id },
        select: {
          company_id: true, beneficiary_id: true, transaction_id: true, prescription_id: true,
          status: true, medicine_category: true, created_at: true, gross_total: true,
          transaction: { select: { is_cancelled: true } },
          items: { select: { drug_id: true } },
        },
      });
      if (!dispense) throw new PharmacyRuleError("الصرف غير موجود");
      if (dispense.status !== "CANCELLED" && !dispense.transaction.is_cancelled) throw new PharmacyRuleError("الحركة ليست ملغاة");
      if (dispense.prescription_id) throw new PharmacyRuleError("صرف وصفة: لا يُستعاد، اصرفه من جديد من نافذة الصرف");

      const policy = await loadPharmacyPolicy(tx, dispense.company_id);
      if (!policy?.pharmacy_config) throw new PharmacyRuleError("سياسة الصيدلية غير مهيأة");
      const category = dispense.medicine_category;
      const resolved = resolvePharmacyCategoryPolicy(policy, policy.pharmacy_config, category);
      if (!resolved.enabled) throw new PharmacyRuleError("هذا النوع غير مفعل في سياسة الشركة");
      const window = getPolicyYearWindow(dispense.created_at, resolved.policyYearStartMonth);
      const usage = await getPharmacyConsumption(tx, dispense.beneficiary_id, category, window);
      if ((resolved.categoryCeiling !== null && usage.category.plus(dispense.gross_total).gt(resolved.categoryCeiling)) ||
          (resolved.overallCeiling !== null && usage.overall.plus(dispense.gross_total).gt(resolved.overallCeiling))) {
        throw new PharmacyRuleError("الاستعادة تتجاوز سقف الأدوية في الفترة التأمينية للحركة");
      }

      if (category === "CHRONIC") {
        const drugIds = dispense.items.flatMap(({ drug_id }) => drug_id ? [drug_id] : []);
        if (!drugIds.length || drugIds.length !== dispense.items.length) throw new PharmacyRuleError("تعذر التحقق من أدوية الصرف المزمن");
        const interval = policy.pharmacy_config.chronic_interval_days;
        const nextEligible = getNextChronicEligibleDate(dispense.created_at, interval);
        const lookback = new Date(dispense.created_at.getTime() - (interval + 1) * 86_400_000);
        const [nearby, imported] = await Promise.all([
          tx.pharmacyDispense.findMany({
            where: { beneficiary_id: dispense.beneficiary_id, medicine_category: "CHRONIC", ...ACTIVE_DISPENSE, created_at: { gte: lookback, lt: nextEligible }, items: { some: { drug_id: { in: drugIds } } } },
            select: { created_at: true },
          }),
          tx.beneficiaryChronicDrug.findMany({
            where: { beneficiary_id: dispense.beneficiary_id, drug_id: { in: drugIds }, imported_last_dispensed_at: { gte: lookback, lt: nextEligible } },
            select: { imported_last_dispensed_at: true },
          }),
        ]);
        const dates = [...nearby.map((item) => item.created_at), ...imported.map((item) => item.imported_last_dispensed_at)];
        const conflict = dates.some((date) => date && getNextChronicEligibleDate(date, interval) > dispense.created_at);
        if (conflict) throw new PharmacyRuleError("الاستعادة تتعارض مع موعد صرف دواء مزمن مسجل");
      }

      await tx.transaction.update({ where: { id: dispense.transaction_id }, data: { is_cancelled: false } });
      await tx.transaction.updateMany({ where: { original_transaction_id: dispense.transaction_id, type: "CANCELLATION" }, data: { is_cancelled: true } });
      await tx.pharmacyDispense.update({ where: { id }, data: { status: "COMPLETED", cancelled_at: null, cancellation_reason: null } });
      await tx.auditLog.create({ data: { facility_id: access.session.id, user: access.session.username, action: "PHARMACY_DISPENSE_RESTORE", metadata: { dispense_id: id, transaction_id: dispense.transaction_id } } });
    });
    return null;
  });
}

/** حذف نهائي لصرف ملغى: الصرف وبنوده ومرفقاته وحركته المالية وحركة التصحيح، ولا يمكن التراجع. */
export async function deletePharmacyDispensesPermanently(dispenseIds: string[]) {
  return eachDispense(dispenseIds, async (id) => {
    const dispense = await prisma.pharmacyDispense.findUnique({
      where: { id },
      select: { id: true, company_id: true, facility_id: true, transaction_id: true, status: true, beneficiary_id: true, gross_total: true, transaction: { select: { is_cancelled: true } }, attachments: { select: { storage_path: true } } },
    });
    if (!dispense) return "الصرف غير موجود";
    const access = await requirePharmacySession(dispense.company_id, "write");
    if ("error" in access) return access.error ?? "غير مصرح";
    if (!(await canActOnFacilityRecord(access.session, dispense.facility_id))) return "الصرف غير موجود";
    if (!hasPermission(access.session, "delete_transaction")) return "الحذف النهائي يتطلب صلاحية حذف الحركات";
    if (dispense.status !== "CANCELLED" && !dispense.transaction.is_cancelled) return "احذف الحركة أولًا (إلغاء) ثم احذفها نهائيًا من المحذوفات";
    await prisma.$transaction(async (tx) => {
      await tx.pharmacyDispense.delete({ where: { id } });
      await tx.transaction.deleteMany({ where: { original_transaction_id: dispense.transaction_id, type: "CANCELLATION" } });
      await tx.transaction.delete({ where: { id: dispense.transaction_id } });
      await tx.auditLog.create({ data: { facility_id: access.session.id, user: access.session.username, action: "PHARMACY_DISPENSE_PERMANENT_DELETE", metadata: { dispense_id: id, transaction_id: dispense.transaction_id, beneficiary_id: dispense.beneficiary_id, gross_total: Number(dispense.gross_total) } } });
    });
    const root = path.join(/* turbopackIgnore: true */ process.cwd(), "storage", "pharmacy-prescriptions");
    for (const file of dispense.attachments) {
      const absolute = path.resolve(/* turbopackIgnore: true */ process.cwd(), file.storage_path);
      if (absolute.startsWith(root + path.sep)) await unlink(absolute).catch(() => undefined);
    }
    return null;
  });
}

// ───────────────────────── الخصم اليدوي من الإدارة ─────────────────────────

async function requireManualDispense(companyId: string) {
  const access = await requirePharmacySession(companyId, "read");
  if ("error" in access) return access;
  if (!canAccessAdmin(access.session) || !hasPermission(access.session, "manual_pharmacy_dispense")) return { error: "الخصم اليدوي يتطلب صلاحية «خصم صيدلية يدوي»" } as const;
  return access;
}

/** الصيدليات التي يمكن تسجيل الخصم اليدوي باسمها. */
export async function getManualDispenseFacilities(companyId: string) {
  const access = await requireManualDispense(companyId);
  if ("error" in access) return { error: access.error, facilities: [] };
  const facilities = await prisma.facility.findMany({
    where: { deleted_at: null, facility_type: "PHARMACY", is_admin: false, is_manager: false, is_employee: false },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  return { facilities };
}

/**
 * خصم صيدلية يدوي من الإدارة باسم مرفق محدد: روتيني (أسماء أدوية وأسعارها، بلا وصفة في المنظومة)
 * أو مزمن (من أدوية المستفيد المرتبطة، بنفس قفل الفترة). يمر بنفس الحساب والسقوف وسجل التدقيق،
 * والمرفقات اختيارية. FormData: companyId, beneficiaryId, facilityId, category, note, idempotencyKey,
 * items (JSON: [{ name, price }] للروتيني أو [{ chronicDrugId, price }] للمزمن)، insuranceCard و prescription اختياريان.
 */
export async function manualPharmacyDispense(formData: FormData) {
  const companyId = String(formData.get("companyId") ?? "");
  const beneficiaryId = String(formData.get("beneficiaryId") ?? "");
  const facilityId = String(formData.get("facilityId") ?? "");
  const category = String(formData.get("category") ?? "");
  const idempotencyKey = String(formData.get("idempotencyKey") ?? "");
  const note = String(formData.get("note") ?? "").trim().slice(0, 300);
  const access = await requireManualDispense(companyId);
  if ("error" in access) return { error: access.error };
  const { session } = access;
  if (!beneficiaryId || !idempotencyKey) return { error: "طلب غير صالح" };
  if (category !== "ROUTINE" && category !== "CHRONIC") return { error: "اختر نوع الأدوية: روتيني أو مزمن" };
  if (!note) return { error: "اكتب سبب الخصم اليدوي" };
  const facility = await prisma.facility.findFirst({ where: { id: facilityId, deleted_at: null, facility_type: "PHARMACY" }, select: { id: true } });
  if (!facility) return { error: "اختر الصيدلية التي يُسجَّل الخصم باسمها" };

  let rawItems: Array<{ name: string; chronicDrugId: string; price: number }>;
  try {
    const parsed = JSON.parse(String(formData.get("items") ?? "[]"));
    if (!Array.isArray(parsed)) throw new Error("items");
    rawItems = parsed.map((item) => ({ name: String(item.name ?? "").trim().replace(/\s+/g, " "), chronicDrugId: String(item.chronicDrugId ?? ""), price: Number(item.price) }));
  } catch {
    return { error: "بيانات البنود غير صالحة" };
  }
  if (rawItems.length === 0) return { error: "أدخل بندًا واحدًا على الأقل" };
  if (rawItems.length > MAX_PRESCRIPTION_LINE) return { error: `الحد ${MAX_PRESCRIPTION_LINE} بندًا` };
  if (category === "ROUTINE" && rawItems.some((item) => item.name.length < 2 || item.name.length > 200)) return { error: "اكتب اسم كل دواء" };
  if (category === "CHRONIC" && new Set(rawItems.map((item) => item.chronicDrugId)).size !== rawItems.length) return { error: "الدواء مكرر في الطلب" };

  const existing = await prisma.pharmacyDispense.findUnique({ where: { idempotency_key: idempotencyKey }, select: { id: true } });
  if (existing) return { success: true, duplicated: true, dispenseId: existing.id };

  const stored: StoredFile[] = [];
  const cleanup = () => Promise.all(stored.map((file) => unlink(file.absolutePath).catch(() => undefined)));
  const uploads: Array<[PharmacyAttachmentKind, FormDataEntryValue | null]> = [["INSURANCE_CARD", formData.get("insuranceCard")], ["PRESCRIPTION", formData.get("prescription")]];
  for (const [kind, file] of uploads) {
    if (!(file instanceof File) || file.size === 0) continue;
    const result = await storeAttachmentFile(file, kind);
    if ("error" in result) {
      await cleanup();
      return { error: result.error };
    }
    stored.push(result);
  }

  const { normalizeDrugName } = await import("@/lib/pharmacy/chronic-import");
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const beneficiary = await tx.beneficiary.findFirst({ where: { id: beneficiaryId, company_id: companyId, deleted_at: null, status: { not: "SUSPENDED" } }, select: { id: true } });
      if (!beneficiary) throw new PharmacyRuleError("المستفيد موقوف أو لا يتبع الشركة المختارة");
      await lockBeneficiary(tx, beneficiary.id);

      const lines: DispenseLine[] = [];
      if (category === "CHRONIC") {
        const links = await tx.beneficiaryChronicDrug.findMany({
          where: { id: { in: rawItems.map((item) => item.chronicDrugId) }, beneficiary_id: beneficiary.id, active: true },
          select: { id: true, drug_id: true, imported_last_dispensed_at: true, imported_last_facility: true, unlocked_at: true, drug: { select: { name: true } } },
        });
        const linkById = new Map(links.map((link) => [link.id, link]));
        if (rawItems.some((item) => !linkById.has(item.chronicDrugId))) throw new PharmacyRuleError("أحد الأدوية المختارة غير مرتبط بالمستفيد");
        await assertChronicEligible(tx, companyId, beneficiary.id, links);
        rawItems.forEach((item, index) => lines.push({ sequence: index + 1, price: item.price, drugId: linkById.get(item.chronicDrugId)!.drug_id }));
      } else {
        // أسماء الأدوية تُربط بالكتالوج (تُنشأ إن لم توجد) لتظهر في الفاتورة والكشوفات.
        for (const [index, item] of rawItems.entries()) {
          const normalized = normalizeDrugName(item.name);
          const drug = await tx.drugCatalog.upsert({ where: { normalized_name: normalized }, create: { name: item.name, normalized_name: normalized }, update: {}, select: { id: true } });
          lines.push({ sequence: index + 1, price: item.price, drugId: drug.id });
        }
      }

      const result = await recordPharmacyDispense(tx, {
        session,
        companyId,
        beneficiaryId: beneficiary.id,
        category,
        prescriptionId: null,
        idempotencyKey,
        lines,
        facilityId: facility.id,
        manualNote: note,
      });
      if (stored.length) {
        await tx.pharmacyDispenseAttachment.createMany({
          data: stored.map((file) => ({ dispense_id: result.dispenseId, kind: file.kind, uploaded_by_id: session.id, file_name: file.fileName, mime_type: file.mime, file_size: file.size, storage_path: file.storagePath })),
        });
      }
      return { success: true, duplicated: false, ...result };
    });
    void notifyBeneficiaryOfDispense(outcome.dispenseId);
    return outcome;
  } catch (error) {
    await cleanup();
    return toErrorResult(error);
  }
}
