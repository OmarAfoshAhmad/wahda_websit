"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import prisma from "@/lib/prisma";
import { getSessionWithFreshPermissions } from "@/lib/session-guard";
import { getCurrentInitialBalance } from "@/lib/initial-balance";
import { BASE_BALANCE_SPENT_SUM_SQL } from "@/lib/base-balance-ledger";
import { recordAudit } from "@/lib/audit";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

async function requireProgrammer() {
  const session = await getSessionWithFreshPermissions();
  if (!session || !session.is_admin) return null;
  return session;
}

function parseDates(startsOn: string, endsOn: string) {
  if (!DATE_RE.test(startsOn) || !DATE_RE.test(endsOn)) return { error: "اكتب تاريخي البداية والنهاية" } as const;
  if (endsOn <= startsOn) return { error: "تاريخ النهاية يجب أن يكون بعد البداية" } as const;
  return { start: new Date(`${startsOn}T00:00:00Z`), end: new Date(`${endsOn}T00:00:00Z`) } as const;
}

/** الوثائق كلها (الأحدث أولًا) مع عدد حركات ولقطات كل وثيقة. */
export async function listPolicyPeriods() {
  const session = await requireProgrammer();
  if (!session) return { error: "غير مصرح", periods: [] };
  const periods = await prisma.policyPeriod.findMany({
    orderBy: { created_at: "desc" },
    include: { _count: { select: { transactions: true, snapshots: true } } },
  });
  return {
    periods: periods.map((period) => ({
      id: period.id,
      name: period.name,
      startsOn: period.starts_on.toISOString().slice(0, 10),
      endsOn: period.ends_on.toISOString().slice(0, 10),
      status: period.status,
      archivedAt: period.archived_at?.toISOString() ?? null,
      archivedBy: period.archived_by,
      transactions: period._count.transactions,
      snapshots: period._count.snapshots,
    })),
  };
}

/** تعديل اسم الوثيقة النشطة وتاريخ سريانها. */
export async function updateActivePolicyPeriod(input: { name: string; startsOn: string; endsOn: string }) {
  const session = await requireProgrammer();
  if (!session) return { error: "غير مصرح" };
  const name = input.name.trim().slice(0, 100);
  if (name.length < 2) return { error: "اكتب اسم الوثيقة" };
  const dates = parseDates(input.startsOn, input.endsOn);
  if ("error" in dates) return { error: dates.error };
  const active = await prisma.policyPeriod.findFirst({ where: { status: "ACTIVE" } });
  if (!active) return { error: "لا توجد وثيقة نشطة" };
  await prisma.policyPeriod.update({ where: { id: active.id }, data: { name, starts_on: dates.start, ends_on: dates.end } });
  await recordAudit(session, "UPDATE_POLICY_PERIOD", {
    period_id: active.id,
    before: { name: active.name, starts_on: active.starts_on.toISOString().slice(0, 10), ends_on: active.ends_on.toISOString().slice(0, 10) },
    after: { name, starts_on: input.startsOn, ends_on: input.endsOn },
  });
  revalidatePath("/admin/policy-periods");
  return { success: true };
}

type CompanyRow = { company_id: string | null; company_name: string | null; beneficiaries: number; new_balance: number; spent: number };

async function companyBreakdown(initialBalance: number) {
  return prisma.$queryRaw<CompanyRow[]>`
    SELECT b.company_id, c.name AS company_name, COUNT(*)::int AS beneficiaries,
           COALESCE(c.general_ceiling, ${initialBalance})::float8 AS new_balance,
           COALESCE(SUM(s.spent), 0)::float8 AS spent
    FROM "Beneficiary" b
    LEFT JOIN "InsuranceCompany" c ON c.id = b.company_id
    LEFT JOIN LATERAL (
      SELECT ${BASE_BALANCE_SPENT_SUM_SQL} AS spent FROM "Transaction" t WHERE t.beneficiary_id = b.id
    ) s ON true
    WHERE b.deleted_at IS NULL
    GROUP BY b.company_id, c.name, c.general_ceiling
    ORDER BY c.name NULLS LAST
  `;
}

/** معاينة فتح وثيقة جديدة: ما سيُؤرشف وما سيصبح عليه رصيد مستفيدي كل شركة. لا يغيّر شيئًا. */
export async function previewNewPolicyPeriod(input: { startsOn: string; endsOn: string }) {
  const session = await requireProgrammer();
  if (!session) return { error: "غير مصرح" };
  const dates = parseDates(input.startsOn, input.endsOn);
  if ("error" in dates) return { error: dates.error };
  const active = await prisma.policyPeriod.findFirst({ where: { status: "ACTIVE" }, include: { _count: { select: { transactions: true } } } });
  if (!active) return { error: "لا توجد وثيقة نشطة" };
  const initialBalance = await getCurrentInitialBalance();
  const companies = await companyBreakdown(initialBalance);
  const warnings: string[] = [];
  if (!input.startsOn.endsWith("-01-01")) {
    warnings.push("سقوف الخدمات المعزولة (أسنان، بصريات، علاج طبيعي، فروسية) تتجدد مع بداية السنة الميلادية لا مع الوثيقة؛ بداية الوثيقة ليست 01/01.");
  }
  if (dates.start.getTime() > Date.now() + 86_400_000) {
    warnings.push("الوثيقة الجديدة تُفتح فورًا عند التنفيذ حتى لو كان تاريخ بدايتها لاحقًا.");
  }
  return {
    active: { id: active.id, name: active.name, transactions: active._count.transactions },
    initialBalance,
    companies,
    totals: {
      beneficiaries: companies.reduce((sum, row) => sum + row.beneficiaries, 0),
      spent: companies.reduce((sum, row) => sum + row.spent, 0),
      newBalances: companies.reduce((sum, row) => sum + row.beneficiaries * row.new_balance, 0),
    },
    warnings,
  };
}

/**
 * فتح وثيقة جديدة في معاملة واحدة:
 * 1) لقطة لكل مستفيد (رصيده ومصروفه واستهلاك خدماته في الوثيقة الحالية)،
 * 2) أرشفة الوثيقة الحالية، 3) إنشاء الجديدة نشطة،
 * 4) تجديد الأرصدة: سقف الشركة العام (أو الرصيد الابتدائي)، والموقوف يبقى موقوفًا.
 * الحركات القديمة لا تُمس؛ الرصيد يُحسب من حركات الوثيقة النشطة فقط.
 */
export async function openNewPolicyPeriod(input: { name: string; startsOn: string; endsOn: string; confirmName: string }) {
  const session = await requireProgrammer();
  if (!session) return { error: "غير مصرح" };
  const name = input.name.trim().slice(0, 100);
  if (name.length < 2) return { error: "اكتب اسم الوثيقة الجديدة" };
  if (input.confirmName.trim() !== name) return { error: "للتأكيد اكتب اسم الوثيقة الجديدة كما هو" };
  const dates = parseDates(input.startsOn, input.endsOn);
  if ("error" in dates) return { error: dates.error };
  const initialBalance = await getCurrentInitialBalance();

  try {
    const result = await prisma.$transaction(async (tx) => {
      const [active] = await tx.$queryRaw<Array<{ id: string; name: string }>>`SELECT id, name FROM "PolicyPeriod" WHERE status = 'ACTIVE' FOR UPDATE`;
      if (!active) throw new Error("NO_ACTIVE");
      // سجل واحد شامل بدل سجل لكل مستفيد.
      await tx.$executeRaw`SELECT set_config('waad.skip_row_audit', '1', true)`;

      const snapshots = await tx.$executeRaw`
        INSERT INTO "BeneficiaryPeriodSnapshot" (id, policy_period_id, beneficiary_id, company_id, card_number, name, status, total_balance, remaining_balance, spent, service_usage)
        SELECT 'snp_' || replace(gen_random_uuid()::text, '-', ''), ${active.id}, b.id, b.company_id, b.card_number, b.name, b.status::text,
               b.total_balance, b.remaining_balance, COALESCE(s.spent, 0), u.usage
        FROM "Beneficiary" b
        LEFT JOIN LATERAL (
          SELECT ${BASE_BALANCE_SPENT_SUM_SQL} AS spent FROM "Transaction" t
          WHERE t.beneficiary_id = b.id AND t.policy_period_id = ${active.id}
        ) s ON true
        LEFT JOIN LATERAL (
          SELECT jsonb_object_agg(x.type, x.total) AS usage FROM (
            SELECT t.type::text AS type, SUM(COALESCE(t.actual_company_share, t.amount))::float8 AS total
            FROM "Transaction" t
            WHERE t.beneficiary_id = b.id AND t.policy_period_id = ${active.id} AND t.is_cancelled = false
              AND t.type IN ('DENTAL', 'OPTICS', 'PHYSIOTHERAPY', 'EQUESTRIAN', 'PHARMACY')
            GROUP BY t.type
          ) x
        ) u ON true
        WHERE b.deleted_at IS NULL
      `;

      await tx.policyPeriod.update({ where: { id: active.id }, data: { status: "ARCHIVED", archived_at: new Date(), archived_by: session.username } });
      const created = await tx.policyPeriod.create({ data: { name, starts_on: dates.start, ends_on: dates.end, status: "ACTIVE", opened_by: session.username } });

      const renewed = await tx.$executeRaw`
        UPDATE "Beneficiary" b
        SET total_balance = COALESCE(c.general_ceiling, ${initialBalance}),
            remaining_balance = COALESCE(c.general_ceiling, ${initialBalance}),
            status = CASE WHEN b.status = 'SUSPENDED' THEN 'SUSPENDED'::"BeneficiaryStatus" ELSE 'ACTIVE'::"BeneficiaryStatus" END,
            completed_via = NULL
        FROM "Beneficiary" b2
        LEFT JOIN "InsuranceCompany" c ON c.id = b2.company_id
        WHERE b.id = b2.id AND b.deleted_at IS NULL
      `;

      await recordAudit(session, "OPEN_POLICY_PERIOD", {
        archived_period: { id: active.id, name: active.name },
        new_period: { id: created.id, name, starts_on: input.startsOn, ends_on: input.endsOn },
        snapshots, renewed_beneficiaries: renewed, initial_balance: initialBalance,
      }, { tx });
      return { snapshots, renewed, periodId: created.id };
    }, { timeout: 600_000, maxWait: 30_000 });

    revalidatePath("/admin/policy-periods");
    revalidatePath("/beneficiaries");
    revalidateTag("beneficiary-counts", "max");
    return { success: true, ...result };
  } catch (error) {
    if (error instanceof Error && error.message === "NO_ACTIVE") return { error: "لا توجد وثيقة نشطة" };
    throw error;
  }
}
