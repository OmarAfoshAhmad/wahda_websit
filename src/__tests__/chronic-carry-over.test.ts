import { describe, expect, it } from "vitest";
import { planChronicCarryOver } from "@/lib/chronic-carry-over";

const drug = (id: string, at: string | null = null) => ({ drug_id: id, drug_name: id, notes: null, sort_order: 0, last_at: at ? new Date(at) : null, last_facility: at ? "صيدلية" : null });
const act = (id: string, name: string, have: string[] = [], birth: string | null = null) => ({ id, name, card_number: `C${id}`, birth_date: birth ? new Date(birth) : null, birth_year_only: false, drug_ids: have });
const old = (id: string, name: string, drugs: ReturnType<typeof drug>[], birth: string | null = null) => ({ id, name, card_number: `O${id}`, birth_date: birth ? new Date(birth) : null, birth_year_only: false, drugs });

describe("planChronicCarryOver", () => {
  it("ينقل الأدوية مع آخر صرف ويتجاوز ما عنده", () => {
    const rows = planChronicCarryOver([act("1", "علي", ["b"])], [old("9", "علي", [drug("a", "2026-12-01"), drug("b")])]);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("ready");
    expect(rows[0].drugs.map((d) => d.drug_id)).toEqual(["a"]);
    expect(rows[0].drugs[0].last_at?.toISOString().slice(0, 10)).toBe("2026-12-01");
  });
  it("لا شيء يُعرض إن كان لديه كل أدويته أو لا مؤرشف مطابق", () => {
    expect(planChronicCarryOver([act("1", "علي", ["a"])], [old("9", "علي", [drug("a")])])).toHaveLength(0);
    expect(planChronicCarryOver([act("1", "جديد")], [old("9", "آخر", [drug("a")])])).toHaveLength(0);
  });
  it("يستثني الالتباس واختلاف الميلاد", () => {
    expect(planChronicCarryOver([act("1", "س"), act("2", "س")], [old("9", "س", [drug("a")])]).map((r) => r.status)).toEqual(["ambiguous_active", "ambiguous_active"]);
    expect(planChronicCarryOver([act("1", "س")], [old("8", "س", [drug("a")]), old("9", "س", [drug("b")])])[0].status).toBe("ambiguous_archived");
    expect(planChronicCarryOver([act("1", "س", [], "1990-01-01")], [old("9", "س", [drug("a")], "1980-01-01")])[0].status).toBe("birth_mismatch");
  });
  it("لا يعتبر المؤرشف بلا أدوية", () => {
    expect(planChronicCarryOver([act("1", "س")], [old("9", "س", [])])).toHaveLength(0);
  });
});
