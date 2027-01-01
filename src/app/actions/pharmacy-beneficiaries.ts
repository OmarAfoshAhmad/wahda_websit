"use server";

import prisma from "@/lib/prisma";
import { hasPermission } from "@/lib/session-guard";
import { relationLabel } from "@/lib/beneficiary-family";
import { FAMILY_FILTERS, familyCte, filterSql, extraFilterSql, requirePharmacyStaff as requireStaff, familyStatsCache as statsCache, type FamilyFilter, type FamilyStats, type HeadRow, type MemberRow } from "@/lib/pharmacy/families";
import { normalizePhone } from "@/lib/phone";
import { canAccessAdmin } from "@/lib/permissions";
import { getSessionWithFreshPermissions } from "@/lib/session-guard";
import { assertCompanyAccessForSession } from "@/lib/company-scope";

const PAGE_SIZE = 50;

const STATS_TTL_MS = 60_000;

/** أرقام لوحة الأسر (كلها في استعلام واحد)، محفوظة دقيقة لكل شركة وتُمسح بعد تعديل هاتف أو كلمة مرور. */
async function familyStats(companyId: string): Promise<FamilyStats> {
  const cached = statsCache.get(companyId);
  if (cached && Date.now() - cached.at < STATS_TTL_MS) return cached.stats;
  const [row] = await prisma.$queryRaw<FamilyStats[]>`
    WITH ${familyCte(companyId, "")}
    SELECT COUNT(*)::int AS "all", COALESCE(SUM(members), 0)::int AS beneficiaries,
      COUNT(*) FILTER (WHERE ${filterSql("with_phone")})::int AS with_phone,
      COUNT(*) FILTER (WHERE ${filterSql("no_phone")})::int AS no_phone,
      COUNT(*) FILTER (WHERE ${filterSql("no_portal")})::int AS no_portal,
      COUNT(*) FILTER (WHERE ${filterSql("chronic")})::int AS chronic,
      COUNT(*) FILTER (WHERE ${filterSql("recent")})::int AS recent,
      COUNT(*) FILTER (WHERE ${filterSql("never")})::int AS never,
      (SELECT COUNT(*) FROM m WHERE chronic_count > 0)::int AS chronic_people,
      (SELECT COUNT(*) FROM m WHERE last_dispense_at >= now() - interval '30 days')::int AS recent_people,
      (SELECT COUNT(*) FROM m WHERE last_dispense_at IS NULL)::int AS never_people
    FROM h
  `;
  statsCache.set(companyId, { at: Date.now(), stats: row });
  return row;
}

/**
 * مستفيدو الشركة مجمّعين بالأسرة (صاحب البطاقة وأفراده) لتحمّل عشرات الآلاف:
 * البحث والفلترة والترقيم في قاعدة البيانات، 50 أسرة في الصفحة، وأفراد أسر الصفحة فقط.
 * البحث يطابق أي فرد فتظهر أسرته كلها ويُعلَّم المطابق.
 */
export async function listPharmacyFamilies(companyId: string, input: { query?: string; filter?: FamilyFilter; page?: number; phone?: string | null; chronic?: string | null }) {
  const access = await requireStaff(companyId, "read");
  if ("error" in access) return { error: access.error, families: [], total: 0, pageSize: PAGE_SIZE, stats: null, canManageChemical: false };
  const search = (input.query ?? "").trim().slice(0, 80);
  const filter = FAMILY_FILTERS.includes(input.filter as FamilyFilter) ? (input.filter as FamilyFilter) : "all";
  const offset = (Math.max(1, Math.floor(input.page ?? 1)) - 1) * PAGE_SIZE;

  // استعلام واحد: صفحة الأسر ثم أفراد أسر الصفحة فقط من نفس الجدول المؤقت m.
  const [heads, stats] = await Promise.all([
    prisma.$queryRaw<Array<HeadRow & { members_json: MemberRow[] }>>`
      WITH ${familyCte(companyId, search)},
      pg AS (
        SELECT h.*, COUNT(*) OVER()::int AS total FROM h
        WHERE h.matched AND ${filterSql(filter)} AND ${extraFilterSql(input)}
        ORDER BY h.head_matched DESC, h.card_number ASC
        LIMIT ${PAGE_SIZE} OFFSET ${offset}
      )
      SELECT pg.*, (
        SELECT json_agg(json_build_object('id', m.id, 'name', m.name, 'card_number', m.card_number, 'status', m.status,
          'chemical_enabled', m.chemical_enabled, 'chronic_count', m.chronic_count, 'last_dispense_at', m.last_dispense_at, 'is_head', m.is_head, 'matched', m.matched)
          ORDER BY (m.id = pg.head_id) DESC, m.card_number)
        FROM m WHERE m.fam = pg.fam
      ) AS members_json
      FROM pg ORDER BY pg.head_matched DESC, pg.card_number ASC
    `,
    familyStats(companyId),
  ]);

  return {
    families: heads.map((head) => ({
      key: head.fam,
      headId: head.head_id,
      name: head.name,
      cardNumber: head.card_number,
      hasHeadCard: head.is_head,
      phone: head.phone_number,
      hasPassword: head.has_password,
      status: head.status,
      chronicCount: head.chronic_count,
      lastDispenseAt: head.last_dispense_at?.toISOString() ?? null,
      members: (head.members_json ?? []).map((member) => ({
        id: member.id,
        name: member.name,
        cardNumber: member.card_number,
        relation: relationLabel(member.card_number, member.id === head.head_id && head.is_head),
        status: member.status,
        chemicalEnabled: member.chemical_enabled,
        chronicCount: member.chronic_count,
        lastDispenseAt: member.last_dispense_at ? new Date(member.last_dispense_at).toISOString() : null,
        matched: Boolean(search) && member.matched,
      })),
    })),
    total: heads[0]?.total ?? 0,
    pageSize: PAGE_SIZE,
    stats,
    canManageChemical: hasPermission(access.session, "edit_beneficiary"),
  };
}

/** يحدد الصيدلية الوحيدة المسموح لها بصرف الكيميائي للمستفيد؛ null = أي صيدلية. */
export async function setBeneficiaryChemicalFacility(beneficiaryId: string, facilityId: string | null) {
  if (typeof beneficiaryId !== "string" || !beneficiaryId || (facilityId !== null && (typeof facilityId !== "string" || !facilityId))) return { error: "طلب غير صالح" };
  const session = await getSessionWithFreshPermissions();
  if (!session || !canAccessAdmin(session) || !hasPermission(session, "edit_beneficiary")) return { error: "غير مصرح" };
  const target = await prisma.beneficiary.findFirst({ where: { id: beneficiaryId, deleted_at: null }, select: { id: true, company_id: true, card_number: true, chemical_facility_id: true } });
  if (!target?.company_id) return { error: "المستفيد غير موجود" };
  try { await assertCompanyAccessForSession(session, target.company_id); }
  catch { return { error: "لا تملك صلاحية الوصول إلى هذه الشركة" }; }
  if (facilityId !== null) {
    const pharmacy = await prisma.facility.findFirst({ where: { id: facilityId, deleted_at: null, facility_type: "PHARMACY", parent_facility_id: null }, select: { id: true } });
    if (!pharmacy) return { error: "الصيدلية غير موجودة" };
  }
  if (target.chemical_facility_id === facilityId) return { success: true, facilityId };
  await prisma.$transaction([
    prisma.beneficiary.update({ where: { id: target.id }, data: { chemical_facility_id: facilityId } }),
    prisma.auditLog.create({ data: {
      facility_id: session.id, user: session.username, company_id: target.company_id,
      action: "BENEFICIARY_CHEMICAL_FACILITY_CHANGE",
      metadata: { beneficiary_id: target.id, card_number: target.card_number, before: target.chemical_facility_id, after: facilityId },
    } }),
  ]);
  return { success: true, facilityId };
}

/** تعديل أهلية الكيميائي للفرد فقط، دون تغيير أسرته أو سياسة شركته. */
export async function setBeneficiaryChemicalEnabled(beneficiaryId: string, enabled: boolean) {
  if (typeof beneficiaryId !== "string" || !beneficiaryId || typeof enabled !== "boolean") return { error: "طلب غير صالح" };
  const session = await getSessionWithFreshPermissions();
  if (!session || !canAccessAdmin(session) || !hasPermission(session, "edit_beneficiary")) return { error: "غير مصرح" };
  const target = await prisma.beneficiary.findFirst({ where: { id: beneficiaryId, deleted_at: null }, select: { id: true, company_id: true } });
  if (!target?.company_id) return { error: "المستفيد غير موجود" };
  try { await assertCompanyAccessForSession(session, target.company_id); }
  catch { return { error: "لا تملك صلاحية الوصول إلى هذه الشركة" }; }
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Beneficiary" WHERE "id" = ${beneficiaryId} FOR UPDATE`;
    const current = await tx.beneficiary.findFirst({ where: { id: beneficiaryId, company_id: target.company_id, deleted_at: null }, select: { id: true, card_number: true, chemical_enabled: true } });
    if (!current) return { error: "المستفيد غير موجود" };
    if (current.chemical_enabled === enabled) return { success: true, enabled };
    await tx.beneficiary.update({ where: { id: current.id }, data: { chemical_enabled: enabled } });
    await tx.auditLog.create({ data: {
      facility_id: session.id, user: session.username, company_id: target.company_id,
      action: "BENEFICIARY_CHEMICAL_CHANGE",
      metadata: { beneficiary_id: current.id, card_number: current.card_number, before: current.chemical_enabled, after: enabled },
    } });
    return { success: true, enabled };
  });
}

/** يضيف أو يغيّر هاتف صاحب البطاقة (وجهة رمز التحقق). لا يُسمح بنفس الرقم لبطاقتين. */
export async function setBeneficiaryPhone(beneficiaryId: string, phone: string) {
  const target = await prisma.beneficiary.findFirst({ where: { id: beneficiaryId, deleted_at: null }, select: { id: true, company_id: true, phone_number: true, card_number: true } });
  if (!target?.company_id) return { error: "المستفيد غير موجود" };
  const access = await requireStaff(target.company_id, "phones");
  if ("error" in access) return { error: access.error };

  const normalized = phone.trim() === "" ? null : normalizePhone(phone);
  if (phone.trim() !== "" && !normalized) return { error: "رقم الهاتف غير صحيح. اكتبه هكذا: 0912345678، أو الدولي مع رمز الدولة: +905321234567" };
  if (normalized) {
    const used = await prisma.beneficiary.findFirst({ where: { phone_number: normalized, id: { not: target.id }, deleted_at: null }, select: { card_number: true, name: true } });
    if (used) return { error: `الرقم مسجل لبطاقة أخرى: ${used.name} (${used.card_number})` };
  }

  await prisma.$transaction([
    prisma.beneficiary.update({ where: { id: target.id }, data: { phone_number: normalized, failed_attempts: 0, locked_until: null } }),
    prisma.auditLog.create({
      data: {
        facility_id: access.session.id,
        user: access.session.username,
        action: "BENEFICIARY_PHONE_CHANGE",
        metadata: { beneficiary_id: target.id, card_number: target.card_number, before: target.phone_number, after: normalized },
      },
    }),
  ]);
  statsCache.delete(target.company_id);
  return { success: true, phone: normalized };
}

/** يمسح كلمة مرور الأسرة: في الدخول التالي يسجل صاحب البطاقة برمز التحقق ثم ينشئ كلمة جديدة. */
export async function resetFamilyPassword(beneficiaryId: string) {
  const target = await prisma.beneficiary.findFirst({ where: { id: beneficiaryId, deleted_at: null }, select: { id: true, company_id: true, card_number: true } });
  if (!target?.company_id) return { error: "المستفيد غير موجود" };
  const access = await requireStaff(target.company_id, "phones");
  if ("error" in access) return { error: access.error };
  await prisma.$transaction([
    prisma.beneficiary.update({ where: { id: target.id }, data: { pin_hash: null, failed_attempts: 0, locked_until: null } }),
    prisma.auditLog.create({ data: { facility_id: access.session.id, user: access.session.username, action: "BENEFICIARY_PASSWORD_RESET", metadata: { beneficiary_id: target.id, card_number: target.card_number } } }),
  ]);
  statsCache.delete(target.company_id);
  return { success: true };
}

/** تفاصيل مستفيد للإدارة: الهاتف، أدويته المزمنة (الفعالة والموقوفة) ومواعيدها، وآخر ما صُرف له. */
export async function getPharmacyBeneficiaryDetails(beneficiaryId: string) {
  const target = await prisma.beneficiary.findFirst({
    where: { id: beneficiaryId, deleted_at: null },
    select: { id: true, name: true, card_number: true, phone_number: true, status: true, chemical_enabled: true, chemical_facility_id: true, company_id: true, company: { select: { name: true } } },
  });
  if (!target?.company_id) return { error: "المستفيد غير موجود" };
  const access = await requireStaff(target.company_id, "read");
  if ("error" in access) return { error: access.error };

  const [{ getPharmacyUsage, getChronicDrugStatuses }, { familyAccountIdOf }] = await Promise.all([import("@/lib/pharmacy/summary"), import("@/lib/beneficiary-family")]);
  const accountId = await familyAccountIdOf(target.id);
  const [account, summary, inactive, dispenses] = await Promise.all([
    prisma.beneficiary.findUnique({ where: { id: accountId }, select: { id: true, name: true, phone_number: true, pin_hash: true } }),
    getPharmacyUsage(target.id, target.company_id),
    prisma.beneficiaryChronicDrug.findMany({ where: { beneficiary_id: target.id, active: false }, orderBy: { updated_at: "desc" }, select: { id: true, notes: true, updated_at: true, drug: { select: { name: true } } } }),
    prisma.pharmacyDispense.findMany({
      where: { beneficiary_id: target.id },
      orderBy: { created_at: "desc" },
      take: 15,
      select: { id: true, medicine_category: true, created_at: true, gross_total: true, company_total: true, patient_total: true, item_count: true, status: true, transaction: { select: { is_cancelled: true } }, facility: { select: { name: true } } },
    }),
  ]);
  const chronic = await getChronicDrugStatuses(target.id, summary.chronicIntervalDays);

  return {
    beneficiary: { id: target.id, name: target.name, card_number: target.card_number, status: target.status, chemicalEnabled: target.chemical_enabled, chemicalFacilityId: target.chemical_facility_id, company: target.company?.name ?? "" },
    account: account ? { id: account.id, name: account.name, phone: account.phone_number, hasPassword: Boolean(account.pin_hash), isSelf: account.id === target.id } : null,
    canEditPhones: hasPermission(access.session, "manage_pharmacy_phones"),
    canEditChronic: hasPermission(access.session, "manage_pharmacy_chronic"),
    canDeleteChronic: hasPermission(access.session, "delete_pharmacy_chronic"),
    canManualDispense: hasPermission(access.session, "manual_pharmacy_dispense"),
    canManageChemical: hasPermission(access.session, "edit_beneficiary"),
    pharmacies: await prisma.facility.findMany({ where: { deleted_at: null, facility_type: "PHARMACY", parent_facility_id: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    chronicIntervalDays: summary.chronicIntervalDays,
    chronic: chronic.map((drug) => ({ id: drug.id, name: drug.drug_name, notes: drug.notes, lastAt: drug.last_dispensed_at, lastFacility: drug.last_facility_name, manualAt: drug.manual_at, manualFacility: drug.manual_facility, eligible: drug.eligible, nextAt: drug.next_eligible_at })),
    inactive: inactive.map((link) => ({ id: link.id, name: link.drug.name, notes: link.notes, stoppedAt: link.updated_at.toISOString() })),
    dispenses: dispenses.map((dispense) => ({
      id: dispense.id,
      category: dispense.medicine_category,
      createdAt: dispense.created_at.toISOString(),
      facility: dispense.facility.name,
      items: dispense.item_count,
      gross: Number(dispense.gross_total),
      company: Number(dispense.company_total),
      patient: Number(dispense.patient_total),
      cancelled: dispense.status === "CANCELLED" || dispense.transaction.is_cancelled,
    })),
  };
}

/** يقترح أدوية من الكتالوج أثناء الكتابة. */
export async function searchDrugCatalog(companyId: string, query: string) {
  const access = await requireStaff(companyId, "read");
  if ("error" in access) return [];
  const text = query.trim();
  if (text.length < 2) return [];
  return prisma.drugCatalog.findMany({ where: { active: true, name: { contains: text, mode: "insensitive" } }, orderBy: { name: "asc" }, take: 10, select: { id: true, name: true } });
}

/** يربط دواءً مزمنًا بالمستفيد (من الكتالوج أو اسم جديد)، أو يعيد تفعيل دواء موقوف. */
export async function addChronicDrug(beneficiaryId: string, drugName: string, notes: string) {
  const target = await prisma.beneficiary.findFirst({ where: { id: beneficiaryId, deleted_at: null }, select: { id: true, company_id: true, card_number: true } });
  if (!target?.company_id) return { error: "المستفيد غير موجود" };
  const access = await requireStaff(target.company_id, "chronic");
  if ("error" in access) return { error: access.error };
  const name = drugName.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 200) return { error: "اكتب اسم الدواء والجرعة (مثال: Concor 5mg)" };
  if (/^[\d\s.,]+$/.test(name)) return { error: "اسم الدواء لا يكون أرقامًا فقط" };
  const { normalizeDrugName } = await import("@/lib/pharmacy/chronic-import");
  const normalized = normalizeDrugName(name);

  await prisma.$transaction(async (tx) => {
    const drug = await tx.drugCatalog.upsert({ where: { normalized_name: normalized }, create: { name, normalized_name: normalized }, update: { active: true }, select: { id: true } });
    await tx.beneficiaryChronicDrug.upsert({
      where: { beneficiary_id_drug_id: { beneficiary_id: target.id, drug_id: drug.id } },
      create: { beneficiary_id: target.id, drug_id: drug.id, notes: notes.trim() || null },
      update: { active: true, notes: notes.trim() || undefined },
    });
    await tx.auditLog.create({ data: { facility_id: access.session.id, user: access.session.username, action: "CHRONIC_DRUG_ADD", metadata: { beneficiary_id: target.id, card_number: target.card_number, drug: name } } });
  });
  return { success: true };
}

/** يعدّل اسم دواء مزمن (والجرعة) أو ملاحظاته، أو يوقفه/يعيده. الإيقاف لا يحذف سجل صرفه. */
export async function updateChronicDrug(linkId: string, change: { name?: string; notes?: string; active?: boolean }) {
  const link = await prisma.beneficiaryChronicDrug.findUnique({ where: { id: linkId }, select: { id: true, notes: true, active: true, drug_id: true, drug: { select: { name: true } }, beneficiary: { select: { id: true, company_id: true, card_number: true } } } });
  if (!link?.beneficiary.company_id) return { error: "الدواء غير موجود" };
  // الإيقاف والإعادة صلاحية «الحذف»، وتغيير الاسم أو الملاحظة صلاحية «الإضافة والتعديل».
  const editing = change.name !== undefined || change.notes !== undefined;
  const togglingActive = change.active !== undefined;
  if (editing && togglingActive) return { error: "عدّل الدواء أو أوقفه، كل على حدة" };
  const access = await requireStaff(link.beneficiary.company_id, togglingActive ? "chronic_delete" : "chronic");
  if ("error" in access) return { error: access.error };
  const notes = change.notes === undefined ? undefined : change.notes.trim().slice(0, 300) || null;
  // تغيير الاسم = ربط الرابط نفسه بدواء آخر من الكتالوج (يُنشأ إن لم يوجد)، فيبقى تاريخ الاستيراد والملاحظات.
  let drugId: string | undefined;
  const name = change.name?.trim().replace(/\s+/g, " ");
  if (name !== undefined && name !== link.drug.name) {
    if (name.length < 2 || name.length > 200) return { error: "اكتب اسم الدواء والجرعة (مثال: Concor 5mg)" };
    if (/^[\d\s.,]+$/.test(name)) return { error: "اسم الدواء لا يكون أرقامًا فقط" };
    const { normalizeDrugName } = await import("@/lib/pharmacy/chronic-import");
    const normalized = normalizeDrugName(name);
    const drug = await prisma.drugCatalog.upsert({ where: { normalized_name: normalized }, create: { name, normalized_name: normalized }, update: { active: true }, select: { id: true } });
    if (drug.id !== link.drug_id) {
      const taken = await prisma.beneficiaryChronicDrug.findUnique({ where: { beneficiary_id_drug_id: { beneficiary_id: link.beneficiary.id, drug_id: drug.id } }, select: { id: true } });
      if (taken) return { error: "هذا الدواء مرتبط بالمستفيد مسبقًا" };
      drugId = drug.id;
    }
  }
  // القفل يُحسب من سجل صرف الدواء نفسه (drug_id)؛ عند تغيير الاسم نُثبّت آخر صرف على الرابط
  // حتى يبقى الدواء المصروف مقفلًا بعد الربط بالدواء الجديد.
  let carry: { imported_last_dispensed_at: Date; imported_last_facility: string | null } | null = null;
  if (drugId) {
    const { ACTIVE_DISPENSE } = await import("@/lib/pharmacy/summary");
    const { latestChronicDispense } = await import("@/lib/pharmacy/policy");
    const [state, lastItem] = await Promise.all([
      prisma.beneficiaryChronicDrug.findUnique({ where: { id: link.id }, select: { imported_last_dispensed_at: true, imported_last_facility: true } }),
      prisma.pharmacyDispenseItem.findFirst({
        where: { drug_id: link.drug_id, dispense: { beneficiary_id: link.beneficiary.id, medicine_category: "CHRONIC", ...ACTIVE_DISPENSE } },
        orderBy: { dispense: { created_at: "desc" } },
        select: { dispense: { select: { created_at: true, facility: { select: { name: true } } } } },
      }),
    ]);
    const systemAt = lastItem?.dispense.created_at ?? null;
    const latest = latestChronicDispense(systemAt, state?.imported_last_dispensed_at ?? null);
    if (latest) {
      const fromSystem = systemAt !== null && latest.getTime() === systemAt.getTime();
      carry = { imported_last_dispensed_at: latest, imported_last_facility: fromSystem ? lastItem?.dispense.facility.name ?? null : state?.imported_last_facility ?? null };
    }
  }
  await prisma.$transaction([
    prisma.beneficiaryChronicDrug.update({ where: { id: link.id }, data: { notes, active: change.active, drug_id: drugId, ...(carry ?? {}) } }),
    prisma.auditLog.create({
      data: {
        facility_id: access.session.id,
        user: access.session.username,
        action: change.active === false ? "CHRONIC_DRUG_STOP" : change.active === true ? "CHRONIC_DRUG_RESUME" : "CHRONIC_DRUG_EDIT",
        metadata: { beneficiary_id: link.beneficiary.id, card_number: link.beneficiary.card_number, drug: link.drug.name, before: { drug: link.drug.name, notes: link.notes, active: link.active }, after: { drug: drugId ? name : link.drug.name, notes, active: change.active } },
      },
    }),
  ]);
  return { success: true };
}

/**
 * آخر صرف لدواء مزمن بدون تفاصيل (تاريخ واسم المرفق فقط)، مثل صرف تم خارج المنظومة: يقفل الدواء
 * حتى موعده التالي ولا ينشئ حركة مالية. التاريخ الفارغ يمسح الإدخال.
 */
export async function setChronicLastDispense(linkId: string, date: string, facility: string) {
  const link = await prisma.beneficiaryChronicDrug.findUnique({ where: { id: linkId }, select: { id: true, imported_last_dispensed_at: true, imported_last_facility: true, drug: { select: { name: true } }, beneficiary: { select: { id: true, company_id: true, card_number: true } } } });
  if (!link?.beneficiary.company_id) return { error: "الدواء غير موجود" };
  const access = await requireStaff(link.beneficiary.company_id, "chronic");
  if ("error" in access) return { error: access.error };
  let at: Date | null = null;
  const name = facility.trim().replace(/\s+/g, " ").slice(0, 200) || null;
  if (date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "تاريخ غير صالح" };
    at = new Date(`${date}T12:00:00+02:00`);
    if (Number.isNaN(at.getTime())) return { error: "تاريخ غير صالح" };
    if (at.getTime() > Date.now() + 86_400_000) return { error: "تاريخ آخر صرف لا يكون في المستقبل" };
    if (!name) return { error: "اكتب اسم المرفق الذي صرف" };
  }
  await prisma.$transaction([
    prisma.beneficiaryChronicDrug.update({ where: { id: link.id }, data: { imported_last_dispensed_at: at, imported_last_facility: at ? name : null } }),
    prisma.auditLog.create({
      data: {
        facility_id: access.session.id,
        user: access.session.username,
        action: "CHRONIC_DRUG_LAST_DISPENSE",
        metadata: { beneficiary_id: link.beneficiary.id, card_number: link.beneficiary.card_number, drug: link.drug.name, before: { at: link.imported_last_dispensed_at?.toISOString() ?? null, facility: link.imported_last_facility }, after: { at: at?.toISOString() ?? null, facility: at ? name : null } },
      },
    }),
  ]);
  return { success: true };
}

/** أسماء المرافق للإكمال التلقائي: الصيدليات المسجلة ثم ما أُدخل يدويًا من قبل. */
export async function listFacilityNameSuggestions(companyId: string) {
  const access = await requireStaff(companyId, "read");
  if ("error" in access) return [];
  const [facilities, typed] = await Promise.all([
    prisma.facility.findMany({ where: { deleted_at: null, facility_type: "PHARMACY", parent_facility_id: null, is_admin: false, is_manager: false, is_employee: false }, orderBy: { name: "asc" }, select: { name: true } }),
    prisma.beneficiaryChronicDrug.findMany({ where: { imported_last_facility: { not: null }, beneficiary: { company_id: companyId } }, distinct: ["imported_last_facility"], take: 200, select: { imported_last_facility: true } }),
  ]);
  return [...new Set([...facilities.map((item) => item.name), ...typed.map((item) => item.imported_last_facility!)])];
}

/** آخر صرف بدون تفاصيل لعدة أدوية مزمنة للمستفيد في حفظ واحد (لكل دواء مرفقه وتاريخه). */
export async function setChronicLastDispenses(beneficiaryId: string, entries: Array<{ linkId: string; date: string; facility: string }>) {
  const target = await prisma.beneficiary.findFirst({ where: { id: beneficiaryId, deleted_at: null }, select: { id: true, company_id: true, card_number: true } });
  if (!target?.company_id) return { error: "المستفيد غير موجود" };
  const access = await requireStaff(target.company_id, "chronic");
  if ("error" in access) return { error: access.error };
  if (entries.length === 0) return { error: "اختر دواءً واحدًا على الأقل" };
  const links = await prisma.beneficiaryChronicDrug.findMany({ where: { id: { in: entries.map((entry) => entry.linkId) }, beneficiary_id: target.id }, select: { id: true, imported_last_dispensed_at: true, imported_last_facility: true, drug: { select: { name: true } } } });
  const linkById = new Map(links.map((link) => [link.id, link]));
  const parsed: Array<{ id: string; at: Date; facility: string; drug: string; before: { at: string | null; facility: string | null } }> = [];
  for (const entry of entries) {
    const link = linkById.get(entry.linkId);
    if (!link) return { error: "أحد الأدوية غير مرتبط بالمستفيد" };
    const facility = entry.facility.trim().replace(/\s+/g, " ").slice(0, 200);
    if (facility.length < 2) return { error: `اكتب المرفق الذي صرف ${link.drug.name}` };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) return { error: `تاريخ ${link.drug.name} غير صالح` };
    const at = new Date(`${entry.date}T12:00:00+02:00`);
    if (Number.isNaN(at.getTime())) return { error: `تاريخ ${link.drug.name} غير صالح` };
    if (at.getTime() > Date.now() + 86_400_000) return { error: "تاريخ آخر صرف لا يكون في المستقبل" };
    parsed.push({ id: link.id, at, facility, drug: link.drug.name, before: { at: link.imported_last_dispensed_at?.toISOString() ?? null, facility: link.imported_last_facility } });
  }
  await prisma.$transaction([
    ...parsed.map((entry) => prisma.beneficiaryChronicDrug.update({ where: { id: entry.id }, data: { imported_last_dispensed_at: entry.at, imported_last_facility: entry.facility } })),
    prisma.auditLog.create({
      data: {
        facility_id: access.session.id,
        user: access.session.username,
        action: "CHRONIC_DRUG_LAST_DISPENSE",
        metadata: { beneficiary_id: target.id, card_number: target.card_number, drugs: parsed.map((entry) => ({ drug: entry.drug, before: entry.before, after: { at: entry.at.toISOString(), facility: entry.facility } })) },
      },
    }),
  ]);
  return { success: true };
}
