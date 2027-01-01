import { describe, expect, it } from "vitest";
import { extractEmployeeNumber } from "@/lib/import-jobs";

describe("الرقم الوظيفي في الاستيراد", () => {
  it("يقرأ emp_no نصًا أو رقمًا ويتجاهل الفراغ", () => {
    expect(extractEmployeeNumber({ emp_no: 817 })).toBe("817");
    expect(extractEmployeeNumber({ emp_no: " 1170 " })).toBe("1170");
    expect(extractEmployeeNumber({ EMP_NO: "2041.0" })).toBe("2041");
    expect(extractEmployeeNumber({ emp_no: "" })).toBeNull();
    expect(extractEmployeeNumber({ card_number: "LCC2026300001" })).toBeNull();
  });
  it("لا يخلط عمود «الرقم الوظيفي» العربي (بديل رقم البطاقة) بالرقم الوظيفي الفعلي", () => {
    expect(extractEmployeeNumber({ "الرقم الوظيفي": "LCC2026300001" })).toBeNull();
  });
});
