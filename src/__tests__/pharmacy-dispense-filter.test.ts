import { describe, expect, it } from "vitest";
import { buildDispenseWhere, CURRENT_POLICY_DISPENSE_WHERE } from "@/lib/pharmacy/dispense-filter";

const scope = { allowedCompanyIds: ["c1"], facilityId: null };

describe("buildDispenseWhere: حركات الوثيقة النشطة فقط", () => {
  it("يقيّد بالوثيقة النشطة بلا فلاتر", () => {
    const { filtered } = buildDispenseWhere({}, scope);
    expect(JSON.stringify(filtered)).toContain(JSON.stringify(CURRENT_POLICY_DISPENSE_WHERE));
  });
  it("يقيّد بها مع الفلاتر وفي عرض المحذوفة أيضًا", () => {
    for (const params of [{ q: "علي" }, { category: "CHRONIC" }, { view: "deleted" }, { from: "2027-01-01" }]) {
      const { filtered, where } = buildDispenseWhere(params, scope);
      expect(JSON.stringify(filtered)).toContain("\"policy_period\":{\"status\":\"ACTIVE\"}");
      expect(JSON.stringify(where)).toContain("\"policy_period\":{\"status\":\"ACTIVE\"}");
    }
  });
});
