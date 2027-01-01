import { beforeEach, describe, expect, it, vi } from "vitest";

const enforced = vi.fn();
vi.mock("@/lib/system-settings", () => ({ getPolicyExpiryEnforced: () => enforced() }));
vi.mock("@/lib/prisma", () => ({ default: {} }));
vi.mock("@/lib/session-guard", () => ({ requireActiveFacilitySession: vi.fn() }));

import { isCompanyClosedToFacility, todayInTripoli } from "@/lib/company-scope";
import type { Session } from "@/lib/permissions";

const facility = { id: "f", role: "FACILITY", role_v2: "FACILITY", is_admin: false, is_manager: false, is_employee: false } as unknown as Session;
const staff = { ...facility, role: "EMPLOYEE", role_v2: "EMPLOYEE", is_employee: true } as unknown as Session;

function client(opts: { manual?: boolean; expired?: boolean }) {
  const period = vi.fn(async () => (opts.expired ? { id: "p" } : null));
  return {
    insuranceCompany: { findFirst: vi.fn(async () => (opts.manual ? { id: "c" } : null)) },
    policyPeriod: { findFirst: period },
    period,
  } as never;
}

describe("إغلاق الشركة أمام المرافق (يدوي أو بانتهاء الوثيقة)", () => {
  beforeEach(() => enforced.mockReset());

  it("الإغلاق اليدوي يمنع المرفق لا الموظف", async () => {
    enforced.mockResolvedValue(false);
    expect(await isCompanyClosedToFacility(facility, "c", client({ manual: true }))).toBe(true);
    expect(await isCompanyClosedToFacility(staff, "c", client({ manual: true }))).toBe(false);
  });
  it("انتهاء الوثيقة لا يمنع إن لم يُفعَّل الإيقاف", async () => {
    enforced.mockResolvedValue(false);
    expect(await isCompanyClosedToFacility(facility, "c", client({ expired: true }))).toBe(false);
  });
  it("انتهاء الوثيقة يمنع المرفق عند التفعيل ولا يمنع الموظف", async () => {
    enforced.mockResolvedValue(true);
    expect(await isCompanyClosedToFacility(facility, "c", client({ expired: true }))).toBe(true);
    expect(await isCompanyClosedToFacility(staff, "c", client({ expired: true }))).toBe(false);
  });
  it("الوثيقة السارية أو غير المنتهية لا تمنع", async () => {
    enforced.mockResolvedValue(true);
    expect(await isCompanyClosedToFacility(facility, "c", client({ expired: false }))).toBe(false);
  });
  it("تاريخ اليوم بتوقيت طرابلس", () => {
    expect(todayInTripoli(new Date("2027-01-01T23:30:00Z"))).toBe("2027-01-02");
    expect(todayInTripoli(new Date("2027-01-01T10:00:00Z"))).toBe("2027-01-01");
  });
});
