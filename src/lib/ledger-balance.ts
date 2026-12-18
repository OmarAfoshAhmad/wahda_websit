import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { roundCurrency } from "@/lib/money";
import { BASE_BALANCE_AMOUNT_SQL, BASE_BALANCE_ELIGIBLE_SQL, BASE_BALANCE_EXCLUDED_TRANSACTION_TYPES } from "@/lib/base-balance-ledger";

export async function getLedgerRemainingByBeneficiaryIds(beneficiaryIds: string[]) {
  if (beneficiaryIds.length === 0) return new Map<string, number>();

  const uniqueIds = [...new Set(beneficiaryIds)];
  const totals = await prisma.beneficiary.findMany({
    where: { id: { in: uniqueIds } },
    select: { id: true, total_balance: true },
  });

  const spentRows = await prisma.$queryRaw<Array<{ beneficiary_id: string; spent: number }>>`
    SELECT beneficiary_id, SUM(${BASE_BALANCE_AMOUNT_SQL})::float8 AS spent
    FROM "Transaction" t
    WHERE beneficiary_id IN (${Prisma.join(uniqueIds)}) AND ${BASE_BALANCE_ELIGIBLE_SQL}
    GROUP BY beneficiary_id
  `;

  const spentById = new Map(spentRows.map((row) => [row.beneficiary_id, Number(row.spent ?? 0)]));
  return new Map(
    totals.map((row) => {
      const total = Number(row.total_balance);
      const spent = spentById.get(row.id) ?? 0;
      return [row.id, roundCurrency(Math.max(0, total - spent))] as const;
    })
  );
}

export async function getLedgerRemainingByBeneficiaryId(beneficiaryId: string, totalBalance?: number) {
  if (!beneficiaryId) return 0;

  const balanceTotal =
    typeof totalBalance === "number"
      ? totalBalance
      : Number(
          (
            await prisma.beneficiary.findUnique({
              where: { id: beneficiaryId },
              select: { total_balance: true },
            })
          )?.total_balance ?? 0
        );

  const spentResult = await prisma.$queryRaw<Array<{ spent: number }>>`
    SELECT SUM(${BASE_BALANCE_AMOUNT_SQL})::float8 AS spent
    FROM "Transaction" t
    WHERE beneficiary_id = ${beneficiaryId} AND ${BASE_BALANCE_ELIGIBLE_SQL}
  `;

  const spentAmount = spentResult.length > 0 ? Number(spentResult[0].spent ?? 0) : 0;
  return roundCurrency(Math.max(0, balanceTotal - spentAmount));
}

export async function getBaseBalanceAfterTransactions(transactionIds: string[]) {
  if (transactionIds.length === 0) return new Map<string, number>();

  const excludedTypes = Prisma.join(BASE_BALANCE_EXCLUDED_TRANSACTION_TYPES);
  const rows = await prisma.$queryRaw<Array<{ id: string; remaining: number }>>`
    SELECT movement.id, GREATEST(0, (
      CASE WHEN period.status = 'ACTIVE' THEN beneficiary.total_balance ELSE snapshot.total_balance END
    ) - used.spent)::float8 AS remaining
    FROM "Transaction" movement
    JOIN "Beneficiary" beneficiary ON beneficiary.id = movement.beneficiary_id
    JOIN "PolicyPeriod" period ON period.id = movement.policy_period_id
    LEFT JOIN "BeneficiaryPeriodSnapshot" snapshot
      ON snapshot.policy_period_id = period.id AND snapshot.beneficiary_id = movement.beneficiary_id
    CROSS JOIN LATERAL (
      SELECT COALESCE(SUM(${BASE_BALANCE_AMOUNT_SQL}), 0) AS spent
      FROM "Transaction" t
      WHERE t.beneficiary_id = movement.beneficiary_id AND t.policy_period_id = period.id
        AND NOT t.is_cancelled AND t.type::text NOT IN (${excludedTypes})
        AND (t.created_at, t.id) <= (movement.created_at, movement.id)
    ) used
    WHERE movement.id IN (${Prisma.join(transactionIds)})
      AND NOT movement.is_cancelled AND movement.type::text NOT IN (${excludedTypes})
      AND (period.status = 'ACTIVE' OR snapshot.id IS NOT NULL)
  `;
  return new Map(rows.map(({ id, remaining }) => [id, roundCurrency(remaining)]));
}
