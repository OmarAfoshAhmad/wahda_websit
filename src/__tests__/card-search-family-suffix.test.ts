import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { preciseCardMatchSql } from "@/lib/beneficiary-search";

function suffixRegex(query: string) {
  const sql = preciseCardMatchSql(Prisma.sql`b.card_number`, query);
  const pattern = sql.values.find((value) => typeof value === "string" && !value.startsWith("^") && value.endsWith("([A-Z][0-9]*)?$"));
  return pattern ? new RegExp(String(pattern)) : null;
}

describe("البحث برقم البطاقة يشمل أفراد العائلة", () => {
  it("112 تطابق صاحب البطاقة وأسرته وليس بطاقات أخرى", () => {
    const re = suffixRegex("112")!;
    for (const card of ["TOSY2026400112", "TOSY2026400112M", "TOSY2026400112F", "TOSY2026400112W1", "TOSY2026400112D2"]) expect(re.test(card)).toBe(true);
    for (const card of ["TOSY2026400113", "TOSY2026400212M", "TOSY20264001121"]) expect(re.test(card)).toBe(false);
  });
  it("الأرقام القصيرة (أقل من 3 خانات) لا تُفعّل مطابقة النهاية", () => {
    expect(suffixRegex("12")).toBeNull();
  });
});
