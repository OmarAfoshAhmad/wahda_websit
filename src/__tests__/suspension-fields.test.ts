import { describe, expect, it } from "vitest";
import { suspensionFields } from "@/app/actions/beneficiary/utils";

const now = new Date("2027-01-01T10:00:00Z");

describe("suspensionFields", () => {
  it("يسجل التاريخ والسبب والمنفّذ عند الإيقاف", () => {
    expect(suspensionFields({ status: "ACTIVE" }, "SUSPENDED", "  وفاة ", "omar", now)).toEqual({ suspended_at: now, suspended_reason: "وفاة", suspended_by: "omar" });
  });
  it("يفرّغ الحقول عند العودة من الإيقاف", () => {
    expect(suspensionFields({ status: "SUSPENDED" }, "ACTIVE", undefined, "omar", now)).toEqual({ suspended_at: null, suspended_reason: null, suspended_by: null });
  });
  it("يُبقي التاريخ الأصلي إن بقي موقوفًا ويحدّث السبب فقط عند إرسال سبب", () => {
    expect(suspensionFields({ status: "SUSPENDED" }, "SUSPENDED", "سبب جديد", "omar", now)).toEqual({ suspended_reason: "سبب جديد" });
    expect(suspensionFields({ status: "SUSPENDED" }, "SUSPENDED", "  ", "omar", now)).toEqual({});
  });
  it("لا يغيّر شيئًا لحالة غير موقوفة", () => {
    expect(suspensionFields({ status: "ACTIVE" }, "FINISHED", undefined, "omar", now)).toEqual({});
  });
});
