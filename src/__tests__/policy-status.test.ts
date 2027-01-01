import { beforeEach, describe, expect, it, vi } from "vitest";

const findFirst = vi.fn();
const closed = vi.fn();
vi.mock("@/lib/prisma", () => ({ default: { policyPeriod: { findFirst: (...a: unknown[]) => findFirst(...a) } } }));
vi.mock("@/lib/company-scope", () => ({ isCompanyClosedToFacility: (...a: unknown[]) => closed(...a), todayInTripoli: () => "2027-01-02" }));

import { getPolicyStatus } from "@/lib/policy-status";
import type { Session } from "@/lib/permissions";

const session = { id: "f" } as Session;

describe("حالة وثيقة الشركة قبل الخصم", () => {
  beforeEach(() => { findFirst.mockReset(); closed.mockReset(); });

  it("وثيقة منتهية تُعرف بتواريخها ويُمنع المرفق", async () => {
    findFirst.mockResolvedValue({ name: "الوثيقة الأولى", starts_on: new Date("2025-01-01T00:00:00Z"), ends_on: new Date("2026-11-30T00:00:00Z") });
    closed.mockResolvedValue(true);
    expect(await getPolicyStatus(session, "c")).toEqual({ periodName: "الوثيقة الأولى", startsOn: "2025-01-01", endsOn: "2026-11-30", expired: true, blocked: true });
  });
  it("الإدارة ترى أنها منتهية لكنها غير ممنوعة", async () => {
    findFirst.mockResolvedValue({ name: "و", starts_on: new Date("2025-01-01T00:00:00Z"), ends_on: new Date("2026-11-30T00:00:00Z") });
    closed.mockResolvedValue(false);
    expect(await getPolicyStatus(session, "c")).toMatchObject({ expired: true, blocked: false });
  });
  it("وثيقة سارية لا تُمنع", async () => {
    findFirst.mockResolvedValue({ name: "و", starts_on: new Date("2027-01-01T00:00:00Z"), ends_on: new Date("2028-01-01T00:00:00Z") });
    closed.mockResolvedValue(false);
    expect(await getPolicyStatus(session, "c")).toMatchObject({ expired: false, blocked: false });
  });
  it("آخر يوم في الوثيقة ما زال ساريًا", async () => {
    findFirst.mockResolvedValue({ name: "و", starts_on: new Date("2026-01-02T00:00:00Z"), ends_on: new Date("2027-01-02T00:00:00Z") });
    closed.mockResolvedValue(false);
    expect((await getPolicyStatus(session, "c")).expired).toBe(false);
  });
  it("شركة بلا وثيقة نشطة", async () => {
    findFirst.mockResolvedValue(null);
    closed.mockResolvedValue(false);
    expect(await getPolicyStatus(session, "c")).toEqual({ periodName: null, startsOn: null, endsOn: null, expired: false, blocked: false });
  });
});
