import { describe, expect, it, vi } from "vitest";
import prisma from "@/lib/prisma";
import { openNewPolicyPeriod, revertPolicyPeriodOpening } from "@/app/actions/policy-periods";
import { assertBeneficiaryBalanceInvariant } from "@/lib/tx-balance-guard";

const session = vi.hoisted(() => ({ id: "", username: "", is_admin: true, role_v2: "SUPER_ADMIN" }));
vi.mock("@/lib/session-guard", () => ({ getSessionWithFreshPermissions: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

describe("policy period renewal and reversal", () => {
  it("archives the ledger and keeps moved charges in the balance when reverting", async () => {
    expect(new URL(process.env.DATABASE_URL!).pathname).toMatch(/(?:test|testing)/i);
    const suffix = Date.now().toString();
    const company = await prisma.insuranceCompany.create({ data: { name: `Renewal ${suffix}`, code: `R${suffix}`, general_ceiling: 750 } });
    const facility = await prisma.facility.create({ data: { name: `Renewal ${suffix}`, username: `renewal_${suffix}`, password_hash: "test" } });
    Object.assign(session, { id: facility.id, username: facility.username });
    try {
      const period = await prisma.policyPeriod.create({ data: {
        company_id: company.id, name: "Original", status: "ACTIVE",
        starts_on: new Date("2025-01-01"), ends_on: new Date("2025-12-31"),
      } });
      const person = await prisma.beneficiary.create({ data: {
        company_id: company.id, name: "Test member", card_number: `R${suffix}`,
        total_balance: 600, remaining_balance: 530,
      } });
      const source = { beneficiary_id: person.id, facility_id: facility.id, company_id: company.id, policy_period_id: period.id };
      await prisma.transaction.createMany({ data: [
        { ...source, type: "GENERAL", amount: 70, actual_company_share: 40, created_at: new Date("2025-06-01") },
        { ...source, type: "GENERAL", amount: 50, actual_company_share: 30, created_at: new Date("2025-12-31T22:00:00Z") },
        { ...source, type: "PHARMACY", amount: 150, created_at: new Date("2025-06-01") },
      ] });

      const renewed = await openNewPolicyPeriod({ companyId: company.id, name: "Renewal", startsOn: "2026-01-01", endsOn: "2026-12-31", confirmName: "Renewal" });
      expect(renewed).toMatchObject({ success: true, moved: 1 });
      const snapshot = await prisma.beneficiaryPeriodSnapshot.findFirstOrThrow({ where: { beneficiary_id: person.id } });
      expect(Number(snapshot.remaining_balance)).toBe(560);
      expect(Number(snapshot.spent)).toBe(40);
      const afterRenew = await prisma.beneficiary.findUniqueOrThrow({ where: { id: person.id } });
      expect(Number(afterRenew.remaining_balance)).toBe(720);
      await assertBeneficiaryBalanceInvariant(prisma, person.id, "renewal");

      await expect(revertPolicyPeriodOpening(company.id, "Renewal")).resolves.toMatchObject({ success: true, restored: 1 });
      const afterRevert = await prisma.beneficiary.findUniqueOrThrow({ where: { id: person.id } });
      expect(Number(afterRevert.total_balance)).toBe(600);
      expect(Number(afterRevert.remaining_balance)).toBe(530);
      expect(await prisma.transaction.count({ where: { beneficiary_id: person.id, policy_period_id: period.id } })).toBe(3);
      await assertBeneficiaryBalanceInvariant(prisma, person.id, "reversal");
    } finally {
      await prisma.auditLog.deleteMany({ where: { company_id: company.id } });
      await prisma.transaction.deleteMany({ where: { company_id: company.id } });
      await prisma.beneficiary.deleteMany({ where: { company_id: company.id } });
      await prisma.policyPeriod.deleteMany({ where: { company_id: company.id } });
      await prisma.facility.delete({ where: { id: facility.id } });
      await prisma.insuranceCompany.delete({ where: { id: company.id } });
    }
  });
});
