import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import prisma from "@/lib/prisma";
import { searchServiceBeneficiaries, getServiceBeneficiaryDetail } from "@/app/actions/service-beneficiaries";

/**
 * بحث المستفيدين وتفاصيلهم لشاشات الأسنان والبصريات والعلاج الطبيعي على قاعدة حقيقية:
 * السقف الفعلي (سياسة أو سقف خاص)، المستهلك (العلاج الطبيعي يعدّ الجلسات من amount)، الحالة الديناميكية،
 * ونطاق الشركة والصلاحية ومفتاح الخدمة القادم من العميل.
 */
const state = vi.hoisted(() => ({ session: {} as Record<string, unknown>, perms: new Set<string>(), allowed: [] as string[] }));
vi.mock("@/lib/session-guard", () => ({
  requireActiveFacilitySession: vi.fn(async () => state.session),
  hasPermission: vi.fn((_s: unknown, key: string) => state.perms.has(key)),
}));
vi.mock("@/lib/company-scope", async (original) => {
  const real = await original<typeof import("@/lib/company-scope")>();
  return { ...real, assertCompanyAccessForSession: vi.fn(async (_s: unknown, companyId: string) => { if (!state.allowed.includes(companyId)) throw new real.ScopeAccessError("no"); }) };
});
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn(async () => null) }));

const S = `${Date.now()}`.slice(-8);
const ALL_PERMS = ["dental_services", "optics_services", "physiotherapy_services"];
const SERVICES = [
  { slug: "dental", code: "DENTAL", ceiling: 1000, consumed: 40 },
  { slug: "optics", code: "OPTICS", ceiling: 500, consumed: 40 },
  // العلاج الطبيعي: عدد الجلسات من amount (2)، وليس من ceiling_consumed (999) الموروث
  { slug: "physiotherapy", code: "PHYSIOTHERAPY", ceiling: 6, consumed: 2 },
] as const;
let coId = "", otherCoId = "", facId = "", benId = "", customId = "", suspId = "", otherBenId = "";

describe("service beneficiary search and detail", () => {
  beforeAll(async () => {
    const fac = await prisma.facility.create({ data: { name: `svc ${S}`, username: `svc_${S}`, password_hash: "x" } });
    facId = fac.id;
    state.session = { id: fac.id, name: fac.name, role: "FACILITY", role_v2: "FACILITY", is_admin: false, is_manager: false, is_employee: false, manager_permissions: {} };
    coId = (await prisma.insuranceCompany.create({ data: { name: `SVC ${S}`, code: `SV${S}`, dental_settings: { ortho: { enabled: true, coverage: 50 } } } })).id;
    otherCoId = (await prisma.insuranceCompany.create({ data: { name: `OTH ${S}`, code: `OT${S}` } })).id;
    for (const { code, ceiling } of SERVICES) {
      const st = await prisma.serviceType.upsert({ where: { code }, update: {}, create: { code, name: code } });
      await prisma.servicePolicy.create({ data: { company_id: coId, service_type_id: st.id, coverage_percent: 80, ceiling_amount: ceiling } });
    }
    await prisma.policyPeriod.create({ data: { name: "p", starts_on: new Date("2027-01-01"), ends_on: new Date("2027-12-31"), status: "ACTIVE", company_id: coId } });
    const mk = (name: string, card: string, extra = {}) => prisma.beneficiary.create({ data: { name, card_number: card, company_id: coId, ...extra } });
    benId = (await mk(`عادي ${S}`, `SVC${S}1`)).id;
    customId = (await mk(`سقف خاص ${S}`, `SVC${S}2`, { custom_ceilings: { DENTAL: 2500, OPTICS: null } })).id;
    suspId = (await mk(`موقوف ${S}`, `SVC${S}3`, { status: "SUSPENDED" })).id;
    otherBenId = (await prisma.beneficiary.create({ data: { name: `غريب ${S}`, card_number: `SVC${S}9`, company_id: otherCoId } })).id;
    for (const { code, consumed } of SERVICES) {
      const st = await prisma.serviceType.findUniqueOrThrow({ where: { code } });
      await prisma.transaction.create({ data: { beneficiary_id: benId, facility_id: facId, company_id: coId, service_type_id: st.id, type: code, amount: code === "PHYSIOTHERAPY" ? 2 : 100, ceiling_consumed: code === "PHYSIOTHERAPY" ? 999 : consumed, actual_company_share: 40, actual_patient_share: 0 } });
    }
    state.allowed = [coId];
    state.perms = new Set(ALL_PERMS);
  });
  afterAll(async () => {
    await prisma.transaction.deleteMany({ where: { facility_id: facId } });
    await prisma.beneficiary.deleteMany({ where: { company_id: { in: [coId, otherCoId] } } });
    await prisma.servicePolicy.deleteMany({ where: { company_id: coId } });
    await prisma.policyPeriod.deleteMany({ where: { company_id: coId } });
    await prisma.insuranceCompany.deleteMany({ where: { id: { in: [coId, otherCoId] } } });
    await prisma.auditLog.deleteMany({ where: { facility_id: facId } });
    await prisma.facility.delete({ where: { id: facId } });
  });

  for (const { slug, code, ceiling, consumed } of SERVICES) {
    it(`${code}: detail returns the policy ceiling, the consumed amount and a dynamic status`, async () => {
      const res = await getServiceBeneficiaryDetail(slug, benId, coId);
      expect(res).toMatchObject({ success: true, yearlyConsumed: consumed });
      expect(res.beneficiary).toMatchObject({ id: benId, status: "ACTIVE", total_balance: ceiling, remaining_balance: ceiling - consumed, hasCustomCeiling: false });
    });

    it(`${code}: search returns only this company's beneficiaries with their ceiling`, async () => {
      const res = await searchServiceBeneficiaries(slug, `SVC${S}`, coId);
      expect(res.items?.map((item) => item.id).sort()).toEqual([benId, customId].sort()); // الموقوف لا يظهر
      expect(res.items?.find((item) => item.id === benId)).toMatchObject({ total_balance: ceiling, remaining_balance: ceiling, hasCustomCeiling: false });
    });

    it(`${code}: a suspended beneficiary stays suspended; another company's beneficiary is not found`, async () => {
      expect((await getServiceBeneficiaryDetail(slug, suspId, coId)).beneficiary?.status).toBe("SUSPENDED");
      expect(await getServiceBeneficiaryDetail(slug, otherBenId, coId)).toEqual({ error: "المستفيد غير موجود" });
    });

    it(`${code}: denies a company outside the account scope and a missing permission`, async () => {
      expect(await getServiceBeneficiaryDetail(slug, otherBenId, otherCoId)).toEqual({ error: "غير مصرح" });
      expect(await searchServiceBeneficiaries(slug, `SVC${S}`, otherCoId)).toEqual({ error: "غير مصرح", items: [] });
      state.perms = new Set();
      try {
        expect(await getServiceBeneficiaryDetail(slug, benId, coId)).toEqual({ error: "غير مصرح" });
        expect(await searchServiceBeneficiaries(slug, `SVC${S}`, coId)).toEqual({ error: "غير مصرح", items: [] });
      } finally {
        state.perms = new Set(ALL_PERMS);
      }
    });
  }

  it("applies a beneficiary's own ceiling, including an unlimited one (null)", async () => {
    const dentalCustom = await getServiceBeneficiaryDetail("dental", customId, coId);
    expect(dentalCustom.beneficiary).toMatchObject({ total_balance: 2500, remaining_balance: 2500, hasCustomCeiling: true });
    const opticsUnlimited = await getServiceBeneficiaryDetail("optics", customId, coId);
    expect(opticsUnlimited.beneficiary).toMatchObject({ total_balance: null, remaining_balance: null, hasCustomCeiling: true, status: "ACTIVE" });
    const search = await searchServiceBeneficiaries("optics", `SVC${S}2`, coId);
    expect(search.items?.[0]).toMatchObject({ total_balance: 99999999, hasCustomCeiling: true });
  });

  it("exposes the dental sub-category settings only for dental", async () => {
    expect((await getServiceBeneficiaryDetail("dental", benId, coId)).beneficiary?.company).toHaveProperty("dental_settings");
    expect((await getServiceBeneficiaryDetail("optics", benId, coId)).beneficiary?.company).not.toHaveProperty("dental_settings");
  });

  it("rejects a service key the client made up (and prototype names)", async () => {
    for (const key of ["equestrian", "__proto__", "toString", ""]) {
      expect(await searchServiceBeneficiaries(key, "abc", coId)).toEqual({ error: "غير مصرح", items: [] });
      expect(await getServiceBeneficiaryDetail(key, benId, coId)).toEqual({ error: "غير مصرح" });
    }
  });
});
