import { describe, expect, it } from "vitest";
import { pickFacilityIds } from "@/lib/facility-group";

const group = [{ id: "main", name: "المركز" }, { id: "b1", name: "فرع بنغازي" }, { id: "b2", name: "فرع طرابلس" }];

describe("pickFacilityIds", () => {
  it("بلا فلتر: كل المجموعة", () => expect(pickFacilityIds(group)).toEqual(["main", "b1", "b2"]));
  it("فلتر بالاسم أو المعرّف: فرع واحد", () => {
    expect(pickFacilityIds(group, "فرع بنغازي")).toEqual(["b1"]);
    expect(pickFacilityIds(group, "b2")).toEqual(["b2"]);
  });
  it("فلتر غريب لا يوسّع النطاق خارج المجموعة", () => {
    expect(pickFacilityIds(group, "مرفق آخر")).toEqual(["main", "b1", "b2"]);
    expect(pickFacilityIds([{ id: "solo", name: "فرع" }], "main")).toEqual(["solo"]);
  });
});
