import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createBeneficiary, updateBeneficiary } from "@/app/actions/beneficiary/crud";
import { getBaseBalanceAfterTransactions, getLedgerRemainingByBeneficiaryId } from "@/lib/ledger-balance";
import prisma from "@/lib/prisma";
import { assertBeneficiaryBalanceInvariant } from "@/lib/tx-balance-guard";

const actor = vi.hoisted(() => ({ id: "", username: "", canManageCompanies: true, allowedCompanyIds: [] as string[] }));
vi.mock("@/lib/session-guard", () => ({
  requireActiveFacilitySession: async () => actor,
  hasPermission: (_session: unknown, permission: string) => permission !== "manage_companies" || actor.canManageCompanies,
}));
vi.mock("@/lib/company-scope", () => ({ getAllowedCompanyIds: async () => actor.allowedCompanyIds }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const suffix = Date.now().toString();
const timestamp = new Date();
const day = 24 * 60 * 60 * 1000;
let companyId: string;
let activePolicyId: string;
let archivedPolicyId: string;

async function createArchive(card: string) {
  return prisma.familyImportArchive.create({
    data: {
      company_id: companyId,
      family_base_card: card,
      family_count_from_file: 2,
      total_balance_from_file: 400,
      used_balance_from_file: 80,
      last_imported_at: timestamp,
      imported_by: actor.id,
    },
  });
}

describe("beneficiary balance settled on save", () => {
  beforeAll(async () => {
    const database = new URL(process.env.DATABASE_URL!).pathname;
    expect(database).toMatch(/test|testing|snapshot/i);
    const company = await prisma.insuranceCompany.create({ data: { name: `Balance on save ${suffix}`, code: `BS${suffix}`, general_ceiling: 975, card_pattern: `^BLS2026${suffix}` } });
    companyId = company.id;
    actor.allowedCompanyIds = [companyId];
    const facility = await prisma.facility.create({ data: { name: `Balance actor ${suffix}`, username: `balance_${suffix}`, password_hash: "test" } });
    Object.assign(actor, { id: facility.id, username: facility.username });
    const [active, archived] = await Promise.all([
      prisma.policyPeriod.create({ data: { company_id: companyId, name: "Current", status: "ACTIVE", starts_on: new Date(Date.now() - 2 * day), ends_on: new Date(Date.now() + 2 * day) } }),
      prisma.policyPeriod.create({ data: { company_id: companyId, name: "Previous", status: "ARCHIVED", starts_on: new Date(Date.now() - 20 * day), ends_on: new Date(Date.now() - 3 * day) } }),
    ]);
    activePolicyId = active.id;
    archivedPolicyId = archived.id;
  });

  afterAll(async () => {
    if (actor.id) {
      await prisma.auditLog.deleteMany({ where: { facility_id: actor.id } });
      await prisma.transaction.deleteMany({ where: { facility_id: actor.id } });
      await prisma.facility.delete({ where: { id: actor.id } });
    }
    if (companyId) {
      await prisma.familyImportArchive.deleteMany({ where: { company_id: companyId } });
      await prisma.beneficiary.deleteMany({ where: { company_id: companyId } });
      await prisma.policyPeriod.deleteMany({ where: { company_id: companyId } });
      await prisma.insuranceCompany.delete({ where: { id: companyId } });
    }
  });

  it("initializes at the company ceiling and ignores the archived family share", async () => {
    const card = `BLS2026${suffix}1`;
    await createArchive(card);
    await expect(createBeneficiary({ name: "مستفيد جديد", card_number: card })).resolves.toEqual({ success: true });
    const saved = await prisma.beneficiary.findFirstOrThrow({ where: { card_number: card }, include: { transactions: true } });
    expect(saved.company_id).toBe(companyId);
    expect(Number(saved.total_balance)).toBe(975);
    expect(Number(saved.remaining_balance)).toBe(975);
    expect(saved.transactions).toHaveLength(0);
    await expect(prisma.auditLog.findFirst({ where: { facility_id: actor.id, action: "CREATE_BENEFICIARY" } }))
      .resolves.toMatchObject({ metadata: { total_balance: 975, remaining_balance: 975 } });
    await assertBeneficiaryBalanceInvariant(prisma, saved.id, "create beneficiary");
  });

  it("reconciles an edit using the active ledger without reinstating an old unassigned family debit", async () => {
    const card = `BLS2026${suffix}2`;
    const archive = await createArchive(card);
    const person = await prisma.beneficiary.create({
      data: { company_id: companyId, name: "اسم سابق", card_number: card, total_balance: 200, remaining_balance: 190 },
    });
    const common = { beneficiary_id: person.id, facility_id: actor.id };
    const lost = await prisma.transaction.create({ data: { ...common, amount: 40, type: "IMPORT", idempotency_key: `FAMILY_IMPORT_SHARE:${card}:${person.id}:${archive.last_imported_at.getTime()}` } });
    // Reproduce data created while neither the company nor a default policy was recorded.
    await prisma.transaction.update({ where: { id: lost.id }, data: { policy_period_id: null } });
    await prisma.transaction.createMany({ data: [
      { ...common, company_id: companyId, policy_period_id: activePolicyId, amount: 80, actual_company_share: 30, type: "GENERAL" },
      { ...common, company_id: companyId, policy_period_id: activePolicyId, amount: 50, type: "PHARMACY" },
      // حركة من وثيقة مؤرشفة: ليست IMPORT لأن القاعدة تسمح باستيراد نشط واحد فقط لكل مستفيد (uniq_active_import_per_beneficiary).
      { ...common, company_id: companyId, policy_period_id: archivedPolicyId, amount: 90, type: "SUPPLIES" },
    ] });

    const edit = { id: person.id, name: "اسم بعد التعديل", card_number: card, status: "ACTIVE" as const };
    actor.canManageCompanies = false;
    try {
      await expect(updateBeneficiary({ ...edit, remaining_balance: 500 })).resolves.toMatchObject({ error: expect.stringContaining("إدارة الشركات") });
      await expect(updateBeneficiary({ ...edit, custom_ceilings: { DENTAL: 500 } })).resolves.toMatchObject({ error: expect.stringContaining("إدارة الشركات") });
      actor.allowedCompanyIds = [];
      await expect(updateBeneficiary(edit)).resolves.toMatchObject({ error: "المستفيد غير موجود" });
      actor.allowedCompanyIds = [companyId];
      await expect(updateBeneficiary(edit)).resolves.toEqual({ success: true });
    } finally {
      actor.canManageCompanies = true;
      actor.allowedCompanyIds = [companyId];
    }
    await expect(updateBeneficiary(edit)).resolves.toEqual({ success: true });
    await expect(updateBeneficiary(edit)).resolves.toEqual({ success: true });
    const updated = await prisma.beneficiary.findUniqueOrThrow({ where: { id: person.id } });
    expect(Number(updated.total_balance)).toBe(200);
    expect(Number(updated.remaining_balance)).toBe(170);
    expect(await getLedgerRemainingByBeneficiaryId(person.id)).toBe(170);
    await expect(prisma.transaction.findUnique({ where: { id: lost.id } })).resolves.toMatchObject({ company_id: null, policy_period_id: null });
    await assertBeneficiaryBalanceInvariant(prisma, person.id, "update beneficiary");

    await prisma.beneficiaryPeriodSnapshot.create({ data: {
      policy_period_id: archivedPolicyId, beneficiary_id: person.id, company_id: companyId,
      card_number: card, name: person.name, status: "ACTIVE", total_balance: 450, remaining_balance: 360, spent: 90,
    } });
    const movements = await prisma.transaction.findMany({ where: { beneficiary_id: person.id } });
    const history = await getBaseBalanceAfterTransactions(movements.map(({ id }) => id));
    expect(history.get(movements.find((item) => item.type === "GENERAL")!.id)).toBe(170);
    expect(history.get(movements.find((item) => item.policy_period_id === archivedPolicyId)!.id)).toBe(360);
    expect(history.has(movements.find((item) => item.type === "PHARMACY")!.id)).toBe(false);
    expect(history.has(lost.id)).toBe(false);

    await expect(updateBeneficiary({ ...edit, remaining_balance: 120 })).resolves.toEqual({ success: true });
    const adjusted = await prisma.beneficiary.findUniqueOrThrow({ where: { id: person.id } });
    expect(Number(adjusted.total_balance)).toBe(150);
    expect(Number(adjusted.remaining_balance)).toBe(120);
  });
});
