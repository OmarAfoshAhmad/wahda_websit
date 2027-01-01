import { describe, expect, it } from "vitest";
import { parseImportBirthDate, parseImportBirthYear } from "@/lib/import-jobs";
import { isBirthYearOnly, parseBirthDate } from "@/app/actions/beneficiary/utils";

describe("تاريخ الميلاد بالسنة فقط", () => {
  it("يتعرف على السنة في الاستيراد (رقم أو نص) ولا يخلطها بالرقم التسلسلي لإكسل", () => {
    expect(parseImportBirthYear(1985)).toBe(1985);
    expect(parseImportBirthYear("1985")).toBe(1985);
    expect(parseImportBirthYear("1985-03-02")).toBeNull();
    expect(parseImportBirthYear(45000)).toBeNull();
    expect(parseImportBirthYear("2101")).toBeNull();
    expect(parseImportBirthDate(1985)?.toISOString().slice(0, 10)).toBe("1985-01-01");
    expect(parseImportBirthDate("1985")?.toISOString().slice(0, 10)).toBe("1985-01-01");
    expect(parseImportBirthDate("02/03/1985")?.toISOString().slice(0, 10)).toBe("1985-03-02");
  });

  it("يقبل YYYY في النماذج ويخزنها كأول يناير", () => {
    expect(isBirthYearOnly("1990")).toBe(true);
    expect(isBirthYearOnly("1990-01-01")).toBe(false);
    expect(parseBirthDate("1990")?.toISOString().slice(0, 10)).toBe("1990-01-01");
    expect(parseBirthDate("1990-05-20")?.toISOString().slice(0, 10)).toBe("1990-05-20");
  });
});
