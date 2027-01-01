import { describe, expect, it } from "vitest";
import { addMonthsKeepingMonthEnd } from "@/lib/policy-extension";

describe("تمديد نهاية الوثيقة بالأشهر", () => {
  it("آخر يوم في الشهر يبقى آخر يوم", () => {
    expect(addMonthsKeepingMonthEnd("2026-11-30", 3)).toBe("2027-02-28");
    expect(addMonthsKeepingMonthEnd("2027-02-28", 1)).toBe("2027-03-31");
    expect(addMonthsKeepingMonthEnd("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonthsKeepingMonthEnd("2027-12-31", 12)).toBe("2028-12-31");
  });
  it("اليوم العادي يبقى ويُقصّ عند قصر الشهر", () => {
    expect(addMonthsKeepingMonthEnd("2026-11-15", 3)).toBe("2027-02-15");
    expect(addMonthsKeepingMonthEnd("2027-01-29", 1)).toBe("2027-02-28");
    expect(addMonthsKeepingMonthEnd("2027-03-15", 12)).toBe("2028-03-15");
  });
  it("السنة الكبيسة", () => {
    expect(addMonthsKeepingMonthEnd("2027-11-30", 3)).toBe("2028-02-29");
    expect(addMonthsKeepingMonthEnd("2028-02-29", 12)).toBe("2029-02-28");
  });
});
