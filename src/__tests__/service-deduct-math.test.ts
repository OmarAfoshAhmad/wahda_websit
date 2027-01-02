import { describe, expect, it } from "vitest";
import { asDentalSettings, computeDeductShares, coveragePercent, hasDentalSubCategories } from "@/lib/service-deduct-math";

const settings = asDentalSettings({ ortho: { enabled: true, coverage: 50 }, implant: { enabled: false, coverage: 10 } });

describe("coveragePercent", () => {
  it("uses the enabled dental sub-category coverage, else the general coverage", () => {
    expect(coveragePercent(settings, "DENTAL_ORTHO", 20)).toBe(50);
    expect(coveragePercent(settings, "DENTAL_IMPLANT", 20)).toBe(80); // معطّل
    expect(coveragePercent(settings, "DENTAL", 20)).toBe(80);
    expect(coveragePercent(null, "DENTAL_ORTHO", 30)).toBe(70);
  });
  it("detects configured sub-categories", () => {
    expect(hasDentalSubCategories(settings)).toBe(true);
    expect(hasDentalSubCategories(asDentalSettings({}))).toBe(false);
    expect(hasDentalSubCategories(null)).toBe(false);
  });
});

describe("computeDeductShares (money)", () => {
  it("splits by coverage when the ceiling is enough (dental ortho 100 @50% → 50/50)", () => {
    const r = computeDeductShares({ amountNum: 100, coveragePercent: 50, ceiling: 1000, consumed: 0, sessions: false });
    expect([r.actualCompanyShare, r.actualPatientShare, r.remaining, r.isPartial, r.isCeilingExhausted]).toEqual([50, 50, 1000, false, false]);
  });
  it("caps the company share at the remaining ceiling and moves the rest to the patient", () => {
    const r = computeDeductShares({ amountNum: 1300, coveragePercent: 80, ceiling: 1000, consumed: 50, sessions: false });
    expect(r.originalCompanyShare).toBe(1040);
    expect([r.actualCompanyShare, r.actualPatientShare, r.isPartial]).toEqual([950, 350, true]);
  });
  it("flags an exhausted ceiling and treats a null ceiling as open", () => {
    expect(computeDeductShares({ amountNum: 10, coveragePercent: 80, ceiling: 100, consumed: 100, sessions: false }).isCeilingExhausted).toBe(true);
    const open = computeDeductShares({ amountNum: 10, coveragePercent: 70, ceiling: null, consumed: 999, sessions: false });
    expect([open.actualCompanyShare, open.remaining, open.isPartial, open.isCeilingExhausted]).toEqual([7, Infinity, false, false]);
  });
  it("counts sessions without financial shares and reports the excess", () => {
    const fits = computeDeductShares({ amountNum: 2, coveragePercent: 100, ceiling: 6, consumed: 0, sessions: true });
    expect([fits.remaining, fits.exceededSessions, fits.isPartial]).toEqual([6, 0, false]);
    const over = computeDeductShares({ amountNum: 6, coveragePercent: 100, ceiling: 6, consumed: 2, sessions: true });
    expect([over.remaining, over.exceededSessions, over.isPartial, over.isCeilingExhausted]).toEqual([4, 2, true, false]);
    expect(computeDeductShares({ amountNum: 1, coveragePercent: 100, ceiling: 6, consumed: 6, sessions: true }).isCeilingExhausted).toBe(true);
  });
});
