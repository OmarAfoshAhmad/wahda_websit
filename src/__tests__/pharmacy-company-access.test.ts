// @vitest-environment node
import { expect, it, vi } from "vitest";
import type { Session } from "@/lib/permissions";
import { getPharmacyCompanyIds } from "@/lib/pharmacy/company-access";

const mocks = vi.hoisted(() => ({ findMany: vi.fn(), allowed: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ default: { insuranceCompany: { findMany: mocks.findMany } } }));
vi.mock("@/lib/company-scope", () => ({ getAllowedCompanyIds: mocks.allowed }));

it("keeps hidden companies in the manager's scope and excludes them for facilities", async () => {
  mocks.allowed.mockResolvedValue(["open", "review"]);
  mocks.findMany.mockResolvedValue([{ id: "open" }]);
  const facility = { id: "facility", role_v2: "FACILITY" } as Session;
  const manager = { id: "manager", role_v2: "MANAGER" } as Session;
  expect(await getPharmacyCompanyIds(manager)).toEqual(["open", "review"]);
  expect(mocks.findMany).not.toHaveBeenCalled();
  expect(await getPharmacyCompanyIds(facility)).toEqual(["open"]);
  expect(mocks.findMany).toHaveBeenCalledWith({
    where: { id: { in: ["open", "review"] }, pharmacy_visible_to_facilities: true },
    select: { id: true },
  });
});
