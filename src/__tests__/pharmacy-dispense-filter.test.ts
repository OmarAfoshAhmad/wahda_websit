import { describe, expect, it } from "vitest";
import { buildDispenseWhere, CURRENT_POLICY_DISPENSE_WHERE } from "@/lib/pharmacy/dispense-filter";

const scope = { allowedCompanyIds: ["c1"], facilityIds: null };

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

describe("buildDispenseWhere: مجموعة المرفق", () => {
  it("يقيّد بمعرّفات المجموعة ويسمح بفلتر الفرع داخلها فقط", () => {
    const { filtered } = buildDispenseWhere({ facility: "فرع بنغازي" }, { allowedCompanyIds: ["c1"], facilityIds: ["main", "b1"] });
    const text = JSON.stringify(filtered);
    expect(text).toContain('"facility_id":{"in":["main","b1"]}');
    expect(text).toContain("فرع بنغازي");
  });
  it("حساب منفرد لا يفلتر بالاسم ولا يتجاوز نطاقه", () => {
    const { filtered } = buildDispenseWhere({ facility: "مرفق آخر" }, { allowedCompanyIds: ["c1"], facilityIds: ["solo"] });
    const text = JSON.stringify(filtered);
    expect(text).toContain('"facility_id":{"in":["solo"]}');
    expect(text).not.toContain("مرفق آخر");
  });
});
