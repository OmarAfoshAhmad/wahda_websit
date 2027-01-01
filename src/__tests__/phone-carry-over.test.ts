import { describe, expect, it } from "vitest";
import { planPhoneCarryOver, isFamilyHeadCard } from "@/lib/phone-carry-over";

const act = (id: string, name: string, card: string, birth: string | null = null, yearOnly = false) => ({ id, name, card_number: card, birth_date: birth ? new Date(birth) : null, birth_year_only: yearOnly });
const old = (name: string, card: string, phone: string, birth: string | null = null) => ({ name, card_number: card, phone_number: phone, birth_date: birth ? new Date(birth) : null, birth_year_only: false });

describe("planPhoneCarryOver", () => {
  it("ينقل عند مطابقة الاسم دون اشتراط الميلاد إن كان أحدهما ناقصًا", () => {
    const rows = planPhoneCarryOver([act("1", "علي  الصديق", "T2026400003")], [old("علي الصديق", "T20250003", "0925441221", "1980-01-01")], new Set());
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("ready");
    expect(rows[0].phone).toBe("0925441221");
  });
  it("يوحّد الهمزات عند المطابقة", () => {
    const rows = planPhoneCarryOver([act("1", "أحمد علي", "T1")], [old("احمد علي", "T0", "0911111111")], new Set());
    expect(rows[0].status).toBe("ready");
  });
  it("لا ينقل عند اختلاف الميلاد، ويقارن السنة فقط للسنة-فقط", () => {
    expect(planPhoneCarryOver([act("1", "س", "T1", "1990-05-05")], [old("س", "T0", "0911111111", "1985-01-01")], new Set())[0].status).toBe("birth_mismatch");
    expect(planPhoneCarryOver([act("1", "س", "T1", "1985-01-01", true)], [old("س", "T0", "0911111111", "1985-07-07")], new Set())[0].status).toBe("ready");
  });
  it("يستثني التابع والالتباس والهاتف المستخدم والمكرر", () => {
    expect(isFamilyHeadCard("TOSY2026400003")).toBe(true);
    expect(isFamilyHeadCard("TOSY2026400003W")).toBe(false);
    expect(planPhoneCarryOver([act("1", "س", "T1W")], [old("س", "T0", "0911111111")], new Set())[0].status).toBe("dependent");
    expect(planPhoneCarryOver([act("1", "س", "T1"), act("2", "س", "T2")], [old("س", "T0", "0911111111")], new Set()).map((r) => r.status)).toEqual(["ambiguous_active", "ambiguous_active"]);
    expect(planPhoneCarryOver([act("1", "س", "T1")], [old("س", "T0", "0911111111"), old("س", "T9", "0922222222")], new Set())[0].status).toBe("ambiguous_archived");
    expect(planPhoneCarryOver([act("1", "س", "T1")], [old("س", "T0", "0911111111")], new Set(["0911111111"]))[0].status).toBe("phone_taken");
    const dup = planPhoneCarryOver([act("1", "س", "T1"), act("2", "ص", "T2")], [old("س", "T0", "0911111111"), old("ص", "T8", "0911111111")], new Set());
    expect(dup.map((r) => r.status)).toEqual(["ready", "duplicate_phone"]);
  });
  it("الاسم بلا مطابق مؤرشف لا يظهر", () => {
    expect(planPhoneCarryOver([act("1", "جديد", "T1")], [old("آخر", "T0", "0911111111")], new Set())).toHaveLength(0);
  });
});
