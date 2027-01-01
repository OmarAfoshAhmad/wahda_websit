"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getSessionWithFreshPermissions } from "@/lib/session-guard";
import { INITIAL_BALANCE } from "@/lib/config";
import { BASE_BALANCE_SPENT_SUM_SQL } from "@/lib/base-balance-ledger";
import { recordAudit } from "@/lib/audit";
import { addMonthsKeepingMonthEnd } from "@/lib/policy-extension";
import { getPolicyExpiryEnforced, setSystemSetting, ENFORCE_POLICY_EXPIRY_KEY } from "@/lib/system-settings";
import { todayInTripoli } from "@/lib/company-scope";
import { planChronicCarryOver, type ChronicCarryRow, type ChronicCarryStatus, type ChronicDrugLink } from "@/lib/chronic-carry-over";
import { ACTIVE_DISPENSE, getChronicLockFloor } from "@/lib/pharmacy/summary";
import { chronicLockAt } from "@/lib/pharmacy/policy";
import { planPhoneCarryOver, type CarryRow, type CarryStatus } from "@/lib/phone-carry-over";

/**
 * الوثائق لكل جهة (شركة): لكل شركة وثيقة نشطة واحدة، تُجدَّد في موعد عقدها وحدها.
 * فتح وثيقة جديدة لشركة يؤرشف وثيقتها الحالية بلقطة لأرصدة مستفيديها ويجدد أرصدتهم فقط.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const iso = (date: Date) => date.toISOString().slice(0, 10);

/** حركة تاريخها (بتوقيت طرابلس) من بداية الوثيقة الجديدة فصاعدًا: تُنقل للوثيقة الجديدة وتُخصم من رصيدها. */
const fromDateSql = (startsOn: string) => Prisma.sql`((t.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Africa/Tripoli')::date >= ${startsOn}::date`;

async function requireProgrammer() {
  const session = await getSessionWithFreshPermissions();
  if (session?.role_v2 !== "SUPER_ADMIN") return null;
  return session;
}

function parseDates(startsOn: string, endsOn: string) {
  if (!DATE_RE.test(startsOn) || !DATE_RE.test(endsOn)) return { error: "اكتب تاريخي البداية والنهاية" } as const;
  if (endsOn <= startsOn) return { error: "تاريخ النهاية يجب أن يكون بعد البداية" } as const;
  const start = new Date(`${startsOn}T00:00:00Z`);
  const end = new Date(`${endsOn}T00:00:00Z`);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || iso(start) !== startsOn || iso(end) !== endsOn) {
    return { error: "تاريخ الوثيقة غير صالح" } as const;
  }
  return { start, end } as const;
}

/** الشركات ووثائقها: النشطة لكل شركة مع عدد حركاتها، والمؤرشفة. */
export async function listPolicyPeriods() {
  const session = await requireProgrammer();
  if (!session) return { error: "غير مصرح", periods: [] };
  const periods = await prisma.policyPeriod.findMany({
    orderBy: [{ company: { name: "asc" } }, { starts_on: "desc" }],
    include: {
      company: { select: { id: true, name: true } },
      _count: { select: { transactions: true, snapshots: true } },
      extensions: { orderBy: { created_at: "desc" }, take: 5 },
    },
  });
  const activeIds = periods.filter((period) => period.status === "ACTIVE").map((period) => period.id);
  const postOpen = activeIds.length ? await prisma.$queryRaw<Array<{ id: string; n: number }>>`
    SELECT p.id, COUNT(t.id)::int AS n FROM "PolicyPeriod" p
    LEFT JOIN "Transaction" t ON t.policy_period_id = p.id AND t.created_at > p.created_at
    WHERE p.id IN (${Prisma.join(activeIds)}) GROUP BY p.id
  ` : [];
  const postOpenOf = new Map(postOpen.map((row) => [row.id, row.n]));
  return {
    periods: periods.map((period) => ({
      id: period.id,
      companyId: period.company_id,
      companyName: period.company?.name ?? "عام (حركات بلا شركة)",
      name: period.name,
      startsOn: iso(period.starts_on),
      endsOn: iso(period.ends_on),
      status: period.status,
      archivedAt: period.archived_at?.toISOString() ?? null,
      archivedBy: period.archived_by,
      transactions: period._count.transactions,
      snapshots: period._count.snapshots,
      postOpenTransactions: postOpenOf.get(period.id) ?? 0,
      extensions: period.extensions.map((item) => ({ id: item.id, oldEndsOn: iso(item.old_ends_on), newEndsOn: iso(item.new_ends_on), reason: item.reason, by: item.created_by, at: item.created_at.toISOString() })),
    })),
  };
}

async function activePeriodOf(companyId: string) {
  return prisma.policyPeriod.findFirst({ where: { status: "ACTIVE", company_id: companyId }, include: { company: { select: { name: true } } } });
}

/** تعديل اسم وتاريخ سريان الوثيقة النشطة لشركة. */
export async function updateActivePolicyPeriod(input: { companyId: string; name: string; startsOn: string; endsOn: string }) {
  const session = await requireProgrammer();
  if (!session) return { error: "غير مصرح" };
  const name = input.name.trim().slice(0, 100);
  if (name.length < 2) return { error: "اكتب اسم الوثيقة" };
  const dates = parseDates(input.startsOn, input.endsOn);
  if ("error" in dates) return { error: dates.error };
  const active = await activePeriodOf(input.companyId);
  if (!active) return { error: "لا توجد وثيقة نشطة لهذه الجهة" };
  await prisma.policyPeriod.update({ where: { id: active.id }, data: { name, starts_on: dates.start, ends_on: dates.end } });
  await recordAudit(session, "UPDATE_POLICY_PERIOD", {
    period_id: active.id, company: active.company?.name,
    before: { name: active.name, starts_on: iso(active.starts_on), ends_on: iso(active.ends_on) },
    after: { name, starts_on: input.startsOn, ends_on: input.endsOn },
  }, { companyId: input.companyId });
  revalidatePath("/admin/policy-periods");
  return { success: true };
}

/** معاينة فتح وثيقة جديدة لشركة: عدد مستفيديها ومصروفهم والرصيد الجديد. لا يغيّر شيئًا. */
export async function previewNewPolicyPeriod(input: { companyId: string; startsOn: string; endsOn: string }) {
  const session = await requireProgrammer();
  if (!session) return { error: "غير مصرح" };
  const dates = parseDates(input.startsOn, input.endsOn);
  if ("error" in dates) return { error: dates.error };
  const active = await activePeriodOf(input.companyId);
  if (!active) return { error: "لا توجد وثيقة نشطة لهذه الجهة" };
  const initialBalance = INITIAL_BALANCE;
  const [late] = await prisma.$queryRaw<Array<{ count: number; spent: number }>>`
    SELECT COUNT(*)::int AS count, ${BASE_BALANCE_SPENT_SUM_SQL}::float8 AS spent
    FROM "Transaction" t WHERE t.policy_period_id = ${active.id} AND ${fromDateSql(input.startsOn)}
  `;
  const [row] = await prisma.$queryRaw<Array<{ beneficiaries: number; suspended: number; spent: number; new_balance: number; transactions: number }>>`
    SELECT COUNT(*)::int AS beneficiaries,
           COUNT(*) FILTER (WHERE b.status = 'SUSPENDED')::int AS suspended,
           COALESCE(SUM(s.spent), 0)::float8 AS spent,
           COALESCE((SELECT general_ceiling FROM "InsuranceCompany" WHERE id = ${input.companyId}), ${initialBalance})::float8 AS new_balance,
           (SELECT COUNT(*)::int FROM "Transaction" WHERE policy_period_id = ${active.id}) AS transactions
    FROM "Beneficiary" b
    LEFT JOIN LATERAL (SELECT ${BASE_BALANCE_SPENT_SUM_SQL} AS spent FROM "Transaction" t WHERE t.beneficiary_id = b.id) s ON true
    WHERE b.deleted_at IS NULL AND b.company_id = ${input.companyId}
  `;
  const warnings: string[] = [];
  warnings.push("سقوف الخدمات المعزولة (أسنان، بصريات، علاج طبيعي، فروسية) تتجدد مع هذه الوثيقة: يُحسب استهلاكها من تاريخ بدايتها.");
  if (dates.start.getTime() > Date.now() + 86_400_000) warnings.push("الوثيقة الجديدة تُفتح فورًا عند التنفيذ حتى لو كان تاريخ بدايتها لاحقًا.");
  return {
    company: active.company?.name ?? "",
    active: { id: active.id, name: active.name, transactions: row.transactions },
    moved: { transactions: late.count, spent: late.spent },
    initialBalance,
    beneficiaries: row.beneficiaries,
    suspended: row.suspended,
    spent: row.spent,
    newBalance: row.new_balance,
    warnings,
  };
}

/**
 * فتح وثيقة جديدة لشركة في معاملة واحدة: لقطة لمستفيديها، أرشفة وثيقتها الحالية، إنشاء الجديدة،
 * وتجديد أرصدة مستفيديها فقط (السقف العام للشركة أو الرصيد الابتدائي؛ الموقوف يبقى موقوفًا).
 */
export async function openNewPolicyPeriod(input: { companyId: string; name: string; startsOn: string; endsOn: string; confirmName: string; startFresh?: boolean }) {
  const session = await requireProgrammer();
  if (!session) return { error: "غير مصرح" };
  const startFresh = input.startFresh === true;
  const name = input.name.trim().slice(0, 100);
  if (name.length < 2) return { error: "اكتب اسم الوثيقة الجديدة" };
  if (input.confirmName.trim() !== name) return { error: "للتأكيد اكتب اسم الوثيقة الجديدة كما هو" };
  const dates = parseDates(input.startsOn, input.endsOn);
  if ("error" in dates) return { error: dates.error };
  const initialBalance = INITIAL_BALANCE;
  const companyId = input.companyId;

  try {
    const result = await prisma.$transaction(async (tx) => {
      const [active] = await tx.$queryRaw<Array<{ id: string; name: string }>>`SELECT id, name FROM "PolicyPeriod" WHERE status = 'ACTIVE' AND company_id = ${companyId} FOR UPDATE`;
      if (!active) throw new Error("NO_ACTIVE");
      await tx.$executeRaw`SELECT set_config('waad.skip_row_audit', '1', true)`;

      const snapshots = await tx.$executeRaw`
        INSERT INTO "BeneficiaryPeriodSnapshot" (id, policy_period_id, beneficiary_id, company_id, card_number, name, status, completed_via, total_balance, remaining_balance, spent, service_usage)
        SELECT 'snp_' || replace(gen_random_uuid()::text, '-', ''), ${active.id}, b.id, b.company_id, b.card_number, b.name,
               CASE WHEN b.status = 'SUSPENDED' THEN 'SUSPENDED'
                    WHEN b.total_balance <= COALESCE(s.spent, 0) THEN 'FINISHED'
                    ELSE 'ACTIVE' END,
               CASE WHEN b.status <> 'SUSPENDED' AND b.total_balance <= COALESCE(s.spent, 0) THEN b.completed_via END,
               b.total_balance, GREATEST(0, b.total_balance - COALESCE(s.spent, 0)), COALESCE(s.spent, 0), u.usage
        FROM "Beneficiary" b
        LEFT JOIN LATERAL (
          SELECT ${BASE_BALANCE_SPENT_SUM_SQL} AS spent FROM "Transaction" t
          WHERE t.beneficiary_id = b.id AND t.policy_period_id = ${active.id} AND NOT (${fromDateSql(input.startsOn)})
        ) s ON true
        LEFT JOIN LATERAL (
          SELECT jsonb_object_agg(x.type, x.total) AS usage FROM (
            SELECT t.type::text AS type, SUM(COALESCE(t.actual_company_share, t.amount))::float8 AS total
            FROM "Transaction" t
            WHERE t.beneficiary_id = b.id AND t.policy_period_id = ${active.id} AND t.is_cancelled = false AND NOT (${fromDateSql(input.startsOn)})
              AND t.type IN ('DENTAL', 'OPTICS', 'PHYSIOTHERAPY', 'EQUESTRIAN', 'PHARMACY')
            GROUP BY t.type
          ) x
        ) u ON true
        WHERE b.deleted_at IS NULL AND b.company_id = ${companyId}
      `;

      await tx.policyPeriod.update({ where: { id: active.id }, data: { status: "ARCHIVED", archived_at: new Date(), archived_by: session.username } });
      const created = await tx.policyPeriod.create({ data: { company_id: companyId, name, starts_on: dates.start, ends_on: dates.end, status: "ACTIVE", opened_by: session.username } });

      // البدء بأسماء جديدة: تُؤرشف أسماء الوثيقة السابقة (حذف ناعم بوقت فتح الوثيقة بالضبط ليُستعاد عند التراجع)،
      // وتبقى لقطتها وحركاتها في الأرشيف.
      const renewed = startFresh ? await tx.$executeRaw`
        UPDATE "Beneficiary" SET deleted_at = ${created.created_at}
        WHERE company_id = ${companyId} AND deleted_at IS NULL
      ` : await tx.$executeRaw`
        UPDATE "Beneficiary" b
        SET total_balance = COALESCE(c.general_ceiling, ${initialBalance}),
            remaining_balance = COALESCE(c.general_ceiling, ${initialBalance}),
            status = CASE WHEN b.status = 'SUSPENDED' THEN 'SUSPENDED'::"BeneficiaryStatus" ELSE 'ACTIVE'::"BeneficiaryStatus" END,
            completed_via = NULL
        FROM "InsuranceCompany" c
        WHERE c.id = b.company_id AND b.company_id = ${companyId} AND b.deleted_at IS NULL
      `;

      // حركات من تاريخ بداية الوثيقة الجديدة فصاعدًا تنتقل إليها وتُخصم من الرصيد الجديد.
      const moved = await tx.$executeRaw`
        UPDATE "Transaction" t SET policy_period_id = ${created.id}
        WHERE t.policy_period_id = ${active.id} AND ${fromDateSql(input.startsOn)}
      `;
      if (moved > 0) {
        await tx.$executeRaw`
          UPDATE "Beneficiary" b
          SET remaining_balance = GREATEST(b.total_balance - x.spent, 0),
              status = CASE WHEN b.status = 'SUSPENDED' THEN 'SUSPENDED'::"BeneficiaryStatus"
                            WHEN b.total_balance - x.spent <= 0 THEN 'FINISHED'::"BeneficiaryStatus" ELSE 'ACTIVE'::"BeneficiaryStatus" END
          FROM (
            SELECT t.beneficiary_id, ${BASE_BALANCE_SPENT_SUM_SQL} AS spent FROM "Transaction" t
            WHERE t.policy_period_id = ${created.id} GROUP BY t.beneficiary_id
          ) x
          WHERE x.beneficiary_id = b.id AND b.company_id = ${companyId}
        `;
      }

      await recordAudit(session, "OPEN_POLICY_PERIOD", {
        archived_period: { id: active.id, name: active.name },
        new_period: { id: created.id, name, starts_on: input.startsOn, ends_on: input.endsOn },
        snapshots, start_fresh: startFresh, renewed_beneficiaries: renewed, initial_balance: initialBalance, moved_transactions: moved,
      }, { companyId, tx });
      return { snapshots, renewed, moved, periodId: created.id };
    }, { timeout: 600_000, maxWait: 30_000 });

    revalidatePath("/admin/policy-periods");
    revalidatePath("/beneficiaries");
    revalidateTag("beneficiary-counts", "max");
    return { success: true, ...result };
  } catch (error) {
    if (error instanceof Error && error.message === "NO_ACTIVE") return { error: "لا توجد وثيقة نشطة لهذه الجهة" };
    throw error;
  }
}

/**
 * التراجع عن فتح آخر وثيقة لشركة: فقط قبل تسجيل أي حركة عليها. يعيد أرصدة مستفيديها وحالاتهم
 * من لقطة الوثيقة السابقة، ويحذف الجديدة ويعيد تفعيل السابقة.
 */
export async function revertPolicyPeriodOpening(companyId: string, confirmName: string) {
  const session = await requireProgrammer();
  if (!session) return { error: "غير مصرح" };
  try {
    const result = await prisma.$transaction(async (tx) => {
      const [active] = await tx.$queryRaw<Array<{ id: string; name: string }>>`SELECT id, name FROM "PolicyPeriod" WHERE status = 'ACTIVE' AND company_id = ${companyId} FOR UPDATE`;
      if (!active) throw new Error("NO_ACTIVE");
      if (confirmName.trim() !== active.name) throw new Error("CONFIRM");
      const opened = await tx.policyPeriod.findUniqueOrThrow({ where: { id: active.id }, select: { created_at: true } });
      const used = await tx.transaction.count({ where: { policy_period_id: active.id, created_at: { gt: opened.created_at } } });
      if (used > 0) throw new Error(`USED:${used}`);
      const previous = await tx.policyPeriod.findFirst({ where: { status: "ARCHIVED", company_id: companyId }, orderBy: { archived_at: "desc" } });
      if (!previous) throw new Error("NO_PREVIOUS");

      await tx.$executeRaw`SELECT set_config('waad.skip_row_audit', '1', true)`;
      await tx.transaction.updateMany({ where: { policy_period_id: active.id }, data: { policy_period_id: previous.id } });
      // من أُرشفوا عند الفتح (البدء بأسماء جديدة) يُستعادون؛ وقت حذفهم = وقت إنشاء الوثيقة بالضبط.
      await tx.$executeRaw`UPDATE "Beneficiary" SET deleted_at = NULL WHERE company_id = ${companyId} AND deleted_at = ${opened.created_at}`;
      await tx.policyPeriod.delete({ where: { id: active.id } });
      await tx.policyPeriod.update({ where: { id: previous.id }, data: { status: "ACTIVE", archived_at: null, archived_by: null } });
      const restored = await tx.$executeRaw`
        UPDATE "Beneficiary" b
        SET total_balance = s.total_balance,
            remaining_balance = GREATEST(0, s.total_balance - used.spent),
            status = CASE WHEN s.status = 'SUSPENDED' THEN 'SUSPENDED'::"BeneficiaryStatus"
                          WHEN s.total_balance <= used.spent THEN 'FINISHED'::"BeneficiaryStatus"
                          ELSE 'ACTIVE'::"BeneficiaryStatus" END,
            completed_via = CASE WHEN s.status <> 'SUSPENDED' AND s.total_balance <= used.spent THEN s.completed_via ELSE NULL END
        FROM "BeneficiaryPeriodSnapshot" s
        CROSS JOIN LATERAL (
          SELECT ${BASE_BALANCE_SPENT_SUM_SQL} AS spent
          FROM "Transaction" t
          WHERE t.beneficiary_id = s.beneficiary_id
        ) used
        WHERE s.policy_period_id = ${previous.id} AND s.beneficiary_id = b.id AND b.company_id = ${companyId}
      `;
      await tx.beneficiaryPeriodSnapshot.deleteMany({ where: { policy_period_id: previous.id } });
      await recordAudit(session, "REVERT_POLICY_PERIOD", { removed_period: active, reactivated_period: { id: previous.id, name: previous.name }, restored_beneficiaries: restored }, { companyId, tx });
      return { restored, reactivated: previous.name };
    }, { timeout: 600_000, maxWait: 30_000 });
    revalidatePath("/admin/policy-periods");
    revalidatePath("/beneficiaries");
    revalidateTag("beneficiary-counts", "max");
    return { success: true, ...result };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "NO_ACTIVE") return { error: "لا توجد وثيقة نشطة لهذه الجهة" };
    if (message === "CONFIRM") return { error: "للتأكيد اكتب اسم الوثيقة الحالية كما هو" };
    if (message === "NO_PREVIOUS") return { error: "لا توجد وثيقة سابقة للعودة إليها" };
    if (message.startsWith("USED:")) return { error: `لا يمكن التراجع: سُجّلت ${message.slice(5)} حركة على الوثيقة الحالية` };
    throw error;
  }
}

/**
 * أرشفة أسماء الوثيقة السابقة بعد فتح وثيقة جديدة: من كان في لقطة آخر وثيقة مؤرشفة ولم تُسجَّل له
 * أي حركة في الوثيقة النشطة يُحذف حذفًا ناعمًا (يبقى في الأرشيف وسلة المحذوفات). الأسماء المضافة
 * بعد الفتح ومن له حركة في الوثيقة الحالية لا يُمسّون. confirm=false معاينة فقط.
 */
export async function archivePreviousPolicyNames(companyId: string, confirm: boolean) {
  const session = await requireProgrammer();
  if (!session) return { error: "غير مصرح" };
  try {
    return await prisma.$transaction(async (tx) => {
      const [active] = await tx.$queryRaw<Array<{ id: string; name: string }>>`SELECT id, name FROM "PolicyPeriod" WHERE status = 'ACTIVE' AND company_id = ${companyId} FOR UPDATE`;
      if (!active) throw new Error("NO_ACTIVE");
      const [previous] = await tx.$queryRaw<Array<{ id: string; name: string }>>`SELECT id, name FROM "PolicyPeriod" WHERE status = 'ARCHIVED' AND company_id = ${companyId} ORDER BY archived_at DESC NULLS LAST LIMIT 1`;
      if (!previous) throw new Error("NO_PREVIOUS");
      const eligible = Prisma.sql`
        b.company_id = ${companyId} AND b.deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM "BeneficiaryPeriodSnapshot" s WHERE s.policy_period_id = ${previous.id} AND s.beneficiary_id = b.id)
        AND NOT EXISTS (SELECT 1 FROM "Transaction" t WHERE t.beneficiary_id = b.id AND t.policy_period_id = ${active.id})`;
      if (!confirm) {
        const [row] = await tx.$queryRaw<Array<{ count: number }>>`SELECT COUNT(*)::int AS count FROM "Beneficiary" b WHERE ${eligible}`;
        const [keep] = await tx.$queryRaw<Array<{ count: number }>>`SELECT COUNT(*)::int AS count FROM "Beneficiary" b WHERE b.company_id = ${companyId} AND b.deleted_at IS NULL AND NOT (${eligible})`;
        return { success: true as const, preview: true as const, toArchive: row.count, remaining: keep.count, previous: previous.name };
      }
      await tx.$executeRaw`SELECT set_config('waad.skip_row_audit', '1', true)`;
      const archived = await tx.$executeRaw`UPDATE "Beneficiary" b SET deleted_at = now() WHERE ${eligible}`;
      await recordAudit(session, "ARCHIVE_PREVIOUS_POLICY_NAMES", { company_id: companyId, previous_period: previous, active_period: active, archived }, { companyId, tx });
      return { success: true as const, preview: false as const, toArchive: archived, remaining: 0, previous: previous.name };
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "NO_ACTIVE") return { error: "لا توجد وثيقة نشطة لهذه الجهة" };
    if (message === "NO_PREVIOUS") return { error: "لا توجد وثيقة سابقة مؤرشفة لهذه الجهة" };
    throw error;
  } finally {
    if (confirm) { revalidatePath("/admin/policy-periods"); revalidatePath("/beneficiaries"); revalidateTag("beneficiary-counts", "max"); }
  }
}

/**
 * نقل هواتف الأسماء المؤرشفة (بعد «البدء بأسماء جديدة») إلى نفس الأشخاص النشطين في الجهة.
 * المطابقة بالاسم تقدير؛ المعاينة تعرض الحالات، والتطبيق ينقل صفوف «جاهز» وحدها ولا يعدّل الهاتف الموجود.
 */
export async function carryOverArchivedPhones(companyId: string, apply: boolean) {
  const session = await requireProgrammer();
  if (!session) return { success: false as const, error: "غير مصرح" };

  const [active, archived, used] = await Promise.all([
    prisma.beneficiary.findMany({
      where: { company_id: companyId, deleted_at: null, OR: [{ phone_number: null }, { phone_number: "" }] },
      select: { id: true, name: true, card_number: true, birth_date: true, birth_year_only: true },
    }),
    prisma.beneficiary.findMany({
      where: { company_id: companyId, deleted_at: { not: null }, phone_number: { not: null } },
      select: { name: true, card_number: true, phone_number: true, birth_date: true, birth_year_only: true },
    }),
    prisma.beneficiary.findMany({ where: { deleted_at: null, phone_number: { not: null } }, select: { phone_number: true } }),
  ]);
  const rows = planPhoneCarryOver(
    active,
    archived.filter((item): item is typeof item & { phone_number: string } => Boolean(item.phone_number)),
    new Set(used.map((item) => item.phone_number!).filter(Boolean)),
  );
  const counts = {} as Record<CarryStatus, number>;
  for (const row of rows) counts[row.status] = (counts[row.status] ?? 0) + 1;
  const ready = rows.filter((row) => row.status === "ready");

  if (!apply) return { success: true as const, applied: 0, counts, rows: rows.slice(0, 300) as CarryRow[], total: rows.length };

  let applied = 0;
  await prisma.$transaction(async (tx) => {
    for (const row of ready) {
      // الشرط يمنع الكتابة فوق هاتف أُدخل بعد المعاينة.
      const result = await tx.beneficiary.updateMany({ where: { id: row.id, deleted_at: null, OR: [{ phone_number: null }, { phone_number: "" }] }, data: { phone_number: row.phone } });
      applied += result.count;
    }
    await recordAudit(session, "CARRY_OVER_ARCHIVED_PHONES", { company_id: companyId, applied, skipped: rows.length - ready.length }, { companyId, tx });
  }, { timeout: 60_000 });
  revalidatePath("/admin/policy-periods");
  return { success: true as const, applied, counts, rows: [] as CarryRow[], total: rows.length };
}

/**
 * نقل الأدوية المزمنة من الأسماء المؤرشفة إلى نفس الأشخاص النشطين، مع آخر صرف لكل دواء (ليبقى قفل الموعد التالي).
 * لا يُلمس ما عند الشخص من أدوية، ولا يُنقل تفعيل يدوي سابق (يبقى القفل محافظًا).
 */
export async function carryOverArchivedChronic(companyId: string, apply: boolean) {
  const session = await requireProgrammer();
  if (!session) return { success: false as const, error: "غير مصرح" };

  const archivedRaw = await prisma.beneficiary.findMany({
    where: { company_id: companyId, deleted_at: { not: null }, chronic_drugs: { some: { active: true } } },
    select: {
      id: true, name: true, card_number: true, birth_date: true, birth_year_only: true,
      chronic_drugs: { where: { active: true }, orderBy: [{ sort_order: "asc" }, { created_at: "asc" }], select: { drug_id: true, notes: true, sort_order: true, imported_last_dispensed_at: true, imported_last_facility: true, drug: { select: { name: true } } } },
    },
  });
  const archivedIds = archivedRaw.map((person) => person.id);
  const lastItems = archivedIds.length === 0 ? [] : await prisma.pharmacyDispenseItem.findMany({
    where: { drug_id: { not: null }, dispense: { beneficiary_id: { in: archivedIds }, medicine_category: "CHRONIC", ...ACTIVE_DISPENSE } },
    orderBy: { dispense: { created_at: "desc" } },
    select: { drug_id: true, dispense: { select: { beneficiary_id: true, created_at: true, facility: { select: { name: true } } } } },
  });
  const lastBy = new Map<string, { at: Date; facility: string }>();
  for (const item of lastItems) {
    const key = `${item.dispense.beneficiary_id}|${item.drug_id}`;
    if (!lastBy.has(key)) lastBy.set(key, { at: item.dispense.created_at, facility: item.dispense.facility.name });
  }
  // الوثيقة الجديدة تفتح صرفًا جديدًا: لا يُنقل تاريخ صرف سبق بدايتها.
  const floor = await getChronicLockFloor(prisma, companyId);
  const archived = archivedRaw.map((person) => ({
    id: person.id, name: person.name, card_number: person.card_number, birth_date: person.birth_date, birth_year_only: person.birth_year_only,
    drugs: person.chronic_drugs.map((link): ChronicDrugLink => {
      const dispensed = lastBy.get(`${person.id}|${link.drug_id}`);
      const useDispensed = dispensed && (!link.imported_last_dispensed_at || dispensed.at > link.imported_last_dispensed_at);
      const lastAt = chronicLockAt(useDispensed ? dispensed.at : link.imported_last_dispensed_at, floor);
      return {
        drug_id: link.drug_id, drug_name: link.drug.name, notes: link.notes, sort_order: link.sort_order,
        last_at: lastAt,
        last_facility: lastAt === null ? null : useDispensed ? dispensed.facility : link.imported_last_facility,
      };
    }),
  }));
  const activeRaw = await prisma.beneficiary.findMany({
    where: { company_id: companyId, deleted_at: null },
    select: { id: true, name: true, card_number: true, birth_date: true, birth_year_only: true, chronic_drugs: { select: { drug_id: true } } },
  });
  const rows = planChronicCarryOver(activeRaw.map((person) => ({ ...person, drug_ids: person.chronic_drugs.map((link) => link.drug_id) })), archived);
  const counts = {} as Record<ChronicCarryStatus, number>;
  for (const row of rows) counts[row.status] = (counts[row.status] ?? 0) + 1;
  const ready = rows.filter((row) => row.status === "ready");
  const readyDrugs = ready.reduce((sum, row) => sum + row.drugs.length, 0);

  if (!apply) return { success: true as const, applied: 0, drugs: readyDrugs, counts, rows: rows.slice(0, 300) as ChronicCarryRow[], total: rows.length };

  let applied = 0;
  let drugs = 0;
  await prisma.$transaction(async (tx) => {
    for (const row of ready) {
      const created = await tx.beneficiaryChronicDrug.createMany({
        data: row.drugs.map((drug) => ({ beneficiary_id: row.id, drug_id: drug.drug_id, notes: drug.notes, sort_order: drug.sort_order, imported_last_dispensed_at: drug.last_at, imported_last_facility: drug.last_facility })),
        skipDuplicates: true,
      });
      if (created.count > 0) { applied += 1; drugs += created.count; }
    }
    await recordAudit(session, "CARRY_OVER_ARCHIVED_CHRONIC", { company_id: companyId, people: applied, drugs, skipped: rows.length - ready.length }, { companyId, tx });
  }, { timeout: 60_000 });
  revalidatePath("/admin/policy-periods");
  return { success: true as const, applied, drugs, counts, rows: [] as ChronicCarryRow[], total: rows.length };
}

/**
 * تمديد نهاية الوثيقة النشطة لجهة أو عدة جهات دفعة واحدة، دون أرشفة ودون المساس بالأرصدة:
 * إما بعدد أشهر (من نهاية كل وثيقة) أو بتاريخ نهاية موحّد. يُسجَّل كل تمديد بسببه في سجل التمديد.
 */
export async function extendPolicyPeriods(input: { companyIds: string[]; months?: number; newEndsOn?: string; reason: string }) {
  const session = await requireProgrammer();
  if (!session) return { error: "غير مصرح" };
  const reason = input.reason.trim().slice(0, 300);
  if (reason.length < 3) return { error: "اكتب سبب التمديد" };
  const companyIds = [...new Set(input.companyIds.filter(Boolean))];
  if (companyIds.length === 0) return { error: "اختر جهة واحدة على الأقل" };
  if (companyIds.length > 100) return { error: "الحد الأقصى 100 جهة في المرة الواحدة" };
  const byDate = typeof input.newEndsOn === "string" && input.newEndsOn !== "";
  if (byDate && (!DATE_RE.test(input.newEndsOn!) || iso(new Date(`${input.newEndsOn}T00:00:00Z`)) !== input.newEndsOn)) return { error: "تاريخ النهاية غير صالح" };
  if (!byDate && !(Number.isInteger(input.months) && input.months! >= 1 && input.months! <= 36)) return { error: "اختر عدد أشهر بين 1 و36 أو تاريخ نهاية" };

  const results = await prisma.$transaction(async (tx) => {
    const out: Array<{ companyId: string; company: string; ok: boolean; message: string; newEndsOn?: string }> = [];
    for (const companyId of companyIds) {
      const [period] = await tx.$queryRaw<Array<{ id: string; name: string; ends_on: Date; company_name: string | null }>>`
        SELECT p.id, p.name, p.ends_on, c.name AS company_name FROM "PolicyPeriod" p
        LEFT JOIN "InsuranceCompany" c ON c.id = p.company_id
        WHERE p.status = 'ACTIVE' AND p.company_id = ${companyId} FOR UPDATE OF p`;
      if (!period) { out.push({ companyId, company: companyId, ok: false, message: "لا توجد وثيقة نشطة" }); continue; }
      const oldEnds = iso(period.ends_on);
      const newEnds = byDate ? input.newEndsOn! : addMonthsKeepingMonthEnd(oldEnds, input.months!);
      const company = period.company_name ?? companyId;
      if (newEnds <= oldEnds) { out.push({ companyId, company, ok: false, message: `التاريخ الجديد (${newEnds}) ليس بعد النهاية الحالية (${oldEnds})` }); continue; }
      await tx.policyPeriod.update({ where: { id: period.id }, data: { ends_on: new Date(`${newEnds}T00:00:00Z`) } });
      await tx.policyPeriodExtension.create({ data: { policy_period_id: period.id, old_ends_on: period.ends_on, new_ends_on: new Date(`${newEnds}T00:00:00Z`), reason, created_by: session.username } });
      await recordAudit(session, "EXTEND_POLICY_PERIOD", { period_id: period.id, period_name: period.name, company, old_ends_on: oldEnds, new_ends_on: newEnds, reason }, { companyId, tx });
      out.push({ companyId, company, ok: true, message: `${oldEnds} ← ${newEnds}`, newEndsOn: newEnds });
    }
    return out;
  });
  revalidatePath("/admin/policy-periods");
  const extended = results.filter((item) => item.ok).length;
  return { success: true as const, extended, skipped: results.length - extended, results };
}

/** حالة إيقاف الخصم عند انتهاء الوثيقة، وعدد الجهات المنتهية وثائقها الآن (ما سيتأثر لو فُعّل). */
export async function getPolicyExpiryStatus() {
  const session = await requireProgrammer();
  if (!session) return { error: "غير مصرح" as const };
  const expired = await prisma.policyPeriod.findMany({
    where: { status: "ACTIVE", company_id: { not: null }, ends_on: { lt: new Date(`${todayInTripoli()}T00:00:00Z`) } },
    select: { company: { select: { name: true } } },
  });
  return { enforced: await getPolicyExpiryEnforced(), expiredCompanies: expired.map((item) => item.company?.name ?? "").filter(Boolean) };
}

export async function setPolicyExpiryEnforcement(enabled: boolean) {
  const session = await requireProgrammer();
  if (!session) return { error: "غير مصرح" };
  await setSystemSetting(ENFORCE_POLICY_EXPIRY_KEY, enabled ? "true" : "false", "إيقاف الخصم الجديد على المرافق عند انتهاء وثيقة الشركة");
  await recordAudit(session, "SET_POLICY_EXPIRY_ENFORCEMENT", { enabled });
  revalidatePath("/admin/policy-periods");
  return { success: true as const };
}
