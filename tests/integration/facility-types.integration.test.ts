import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import prisma from "@/lib/prisma";
import { bulkUpdateFacilityPermission, importFacilityTypesFromExcel, updateFacility } from "@/app/actions/facility";

/**
 * تصحيح نوع المرافق من Excel (معاينة ثم تطبيق) والمنح الجماعي للصلاحيات:
 * المنح لنوع محدد يشمل النوع المحفوظ صراحةً فقط، ولا يخمّن النوع من الاسم.
 */
const state = vi.hoisted(() => ({ session: {} as Record<string, unknown>, perms: new Set<string>() }));
vi.mock("@/lib/session-guard", () => ({
  requireActiveFacilitySession: vi.fn(async () => state.session),
  hasPermission: vi.fn((_s: unknown, key: string) => state.perms.has(key)),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const S = `${Date.now()}`.slice(-8);
const user = (suffix: string) => `ft_${S}_${suffix}`;
const ids: Record<string, string> = {};

async function sheetFile(rows: Array<[string, string]>, headers = ["اسم المستخدم", "نوع المرفق"]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Facilities");
  ws.addRow(headers);
  rows.forEach((row) => ws.addRow(row));
  const buffer = await wb.xlsx.writeBuffer();
  const form = new FormData();
  form.append("file", new File([buffer as ArrayBuffer], "types.xlsx"));
  return form;
}
const typeOf = async (suffix: string) => (await prisma.facility.findUniqueOrThrow({ where: { id: ids[suffix] } })).facility_type;

describe("facility types", () => {
  beforeAll(async () => {
    const mk = async (suffix: string, name: string, facility_type: string | null, extra = {}) => {
      ids[suffix] = (await prisma.facility.create({ data: { name, username: user(suffix), password_hash: "x", facility_type, ...extra } })).id;
    };
    const actor = await prisma.facility.create({ data: { name: `actor ${S}`, username: user("actor"), password_hash: "x" } });
    ids.actor = actor.id;
    state.session = { id: actor.id, username: actor.username, name: actor.name, role: "FACILITY", role_v2: "FACILITY", is_admin: false, is_manager: false, is_employee: false, manager_permissions: {} };
    state.perms = new Set(["edit_facility", "manage_users"]);
    await mk("hosp", `مستشفى ${S}`, "HOSPITAL");
    await mk("pharm", `صيدلية ${S}`, "HOSPITAL");
    await mk("dental", `مركز للاسنان ${S}`, null);
    await mk("untyped", `مكان غامض ${S}`, null);
    await mk("admin", `مشرف ${S}`, "HOSPITAL", { is_admin: true });
  });
  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { facility_id: ids.actor } });
    await prisma.facility.deleteMany({ where: { id: { in: Object.values(ids) } } });
  });

  it("المعاينة لا تغيّر شيئاً وتعرض ما سيتغير", async () => {
    const res = await importFacilityTypesFromExcel(await sheetFile([[user("pharm"), "صيدلية"], [user("hosp"), "مشفى / عيادة عامة"], [user("nobody"), "صيدلية"]]));
    expect(res.applied).toBe(false);
    expect(res.changes).toEqual([{ username: user("pharm"), name: `صيدلية ${S}`, from: "HOSPITAL", to: "PHARMACY" }]);
    expect(res.unchanged).toBe(1);
    expect(res.notFound).toEqual([user("nobody")]);
    expect(await typeOf("pharm")).toBe("HOSPITAL");
  });

  it("التطبيق يغيّر النوع (بالاسم العربي أو الرمز) ويسجّل التدقيق ولا يمسّ الغيره", async () => {
    const form = await sheetFile([[user("pharm"), "صيدلية"], [user("dental"), "DENTAL"], [user("untyped"), "عيادة أسنان"], [user("admin"), "صيدلية"]]);
    form.append("apply", "1");
    const res = await importFacilityTypesFromExcel(form);
    expect(res.applied).toBe(true);
    expect(await typeOf("pharm")).toBe("PHARMACY");
    expect(await typeOf("dental")).toBe("DENTAL");
    expect(await typeOf("untyped")).toBe("DENTAL");
    expect(await typeOf("hosp")).toBe("HOSPITAL");
    // حساب المشرف ليس مرفقاً قابلاً للتعديل من هذا الاستيراد
    expect(await typeOf("admin")).toBe("HOSPITAL");
    expect(res.notFound).toEqual([user("admin")]);
    const audit = await prisma.auditLog.findFirst({ where: { facility_id: ids.actor, action: "IMPORT_FACILITY_TYPES" } });
    expect((audit?.metadata as { changed: number }).changed).toBe(3);
  });

  it("تعديل النوع من شاشة التعديل يضبط خدمات المرفق على نوعه ويُبقي الصلاحيات الأخرى", async () => {
    const before = await prisma.facility.findUniqueOrThrow({ where: { id: ids.hosp } });
    await prisma.facility.update({ where: { id: ids.hosp }, data: { manager_permissions: { ...(before.manager_permissions as object), dental_services: true, optics_services: true, export_data: true } } });
    const hosp = await prisma.facility.findUniqueOrThrow({ where: { id: ids.hosp } });
    const res = await updateFacility({ id: ids.hosp, name: hosp.name, username: hosp.username, facility_type: "PHARMACY" });
    expect(res.error).toBeUndefined();
    const perms = (await prisma.facility.findUniqueOrThrow({ where: { id: ids.hosp } })).manager_permissions as Record<string, boolean>;
    expect(perms.pharmacy_services).toBe(true);
    expect(perms.dental_services).toBe(false);
    expect(perms.optics_services).toBe(false);
    expect(perms.export_data).toBe(true);
    // إعادة الحفظ بنفس النوع لا تلمس الصلاحيات
    await prisma.facility.update({ where: { id: ids.hosp }, data: { manager_permissions: { ...perms, dental_services: true } } });
    await updateFacility({ id: ids.hosp, name: hosp.name, username: hosp.username, facility_type: "PHARMACY" });
    const again = (await prisma.facility.findUniqueOrThrow({ where: { id: ids.hosp } })).manager_permissions as Record<string, boolean>;
    expect(again.dental_services).toBe(true);
    await prisma.facility.update({ where: { id: ids.hosp }, data: { facility_type: "HOSPITAL", manager_permissions: before.manager_permissions as object } });
  });

  it("نوع غير معروف أو عمود ناقص أو بلا صلاحية", async () => {
    const bad = await importFacilityTypesFromExcel(await sheetFile([[user("hosp"), "شيء غريب"]]));
    expect(bad.error).toBeTruthy();
    expect(bad.errors?.[0]).toContain("نوع غير معروف");
    expect((await importFacilityTypesFromExcel(await sheetFile([["a", "b"]], ["اسم", "شيء"]))).error).toContain("عمودي");
    state.perms = new Set();
    expect((await importFacilityTypesFromExcel(await sheetFile([[user("hosp"), "صيدلية"]]))).error).toContain("غير مصرح");
    state.perms = new Set(["edit_facility", "manage_users"]);
  });

  it("المنح الجماعي لنوع محدد يشمل المحفوظ صراحةً فقط ولا يخمّن من الاسم", async () => {
    await prisma.facility.update({ where: { id: ids.untyped }, data: { facility_type: null } });
    // صلاحية غير ممنوحة افتراضياً للمرافق، فيظهر أثر المنح بوضوح
    const res = await bulkUpdateFacilityPermission({ facilityType: "DENTAL", permission: "export_data", operation: "GRANT" });
    expect(res.error).toBeUndefined();
    expect(res.matched).toBe(1);
    const granted = async (suffix: string) => (await prisma.facility.findUniqueOrThrow({ where: { id: ids[suffix] } })).manager_permissions as Record<string, boolean> | null;
    expect((await granted("dental"))?.export_data).toBe(true);
    // بلا نوع محفوظ: لا يُخمَّن «أسنان» ولا «مشفى»
    expect((await granted("untyped"))?.export_data).toBeFalsy();
    expect((await granted("hosp"))?.export_data).toBeFalsy();
  });
});
