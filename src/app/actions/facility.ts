"use server";

import bcrypt from "bcryptjs";
import prisma from "@/lib/prisma";
import { requireActiveFacilitySession, hasPermission } from "@/lib/session-guard";
import { createFacilitySchema, updateFacilitySchema } from "@/lib/validation";
import { FACILITY_TYPES, getFacilityTypeLabel, inferFacilityTypeFromText, normalizeFacilityTypeOverride, type FacilityType } from "@/lib/facility-type";
import ExcelJS from "exceljs";
import { revalidatePath } from "next/cache";
import {
  getAllPermissionsEnabled,
  FACILITY_SERVICE_KEYS,
  getDefaultFacilityPermissions,
  getFacilityTypeServiceKeys,
  isPermissionAllowedForRole,
  normalizeManagerPermissionsForRole,
  PERMISSION_KEYS,
  type PermissionKey,
} from "@/lib/permission-catalog";

export async function createFacility(prevState: unknown, formData: FormData) {
  const session = await requireActiveFacilitySession();
  if (!session || !hasPermission(session, 'add_facility')) {
    return { error: "غير مصرح لك بهذه العملية" };
  }

  const data = Object.fromEntries(formData);
  const validated = createFacilitySchema.safeParse(data);

  if (!validated.success) {
    const firstError = Object.values(validated.error.flatten().fieldErrors)[0]?.[0];
    return { error: firstError ?? "بيانات غير صالحة" };
  }

  const { name, username, facility_type } = validated.data;

  const existing = await prisma.facility.findUnique({ where: { username } });
  if (existing) {
    return { error: "اسم المستخدم محجوز مسبقاً، اختر اسماً آخر" };
  }

  const tempPassword = "123456";
  const password_hash = await bcrypt.hash(tempPassword, 10);

  const inferredFacilityType = inferFacilityTypeFromText(name, username);
  const normalizedOverride =
    facility_type === "AUTO"
      ? null
      : normalizeFacilityTypeOverride(facility_type);
  const finalType = normalizedOverride ?? inferredFacilityType;

  const createdFacility = await prisma.facility.create({
    data: { 
      name, 
      username, 
      password_hash, 
      is_admin: false, 
      is_manager: false,
      is_employee: false,
      must_change_password: true,
      role: "FACILITY",
      facility_type: finalType,
      manager_permissions: getDefaultFacilityPermissions(finalType) as unknown as Record<string, boolean>,
    },
    select: { id: true },
  });

  await prisma.auditLog.create({
    data: {
      facility_id: session.id,
      user: session.username,
      action: "CREATE_FACILITY",
      metadata: {
        facility_id: createdFacility.id,
        new_facility_username: username,
        name,
        facility_type_inferred: inferredFacilityType,
        facility_type_override: normalizedOverride,
        facility_type_effective: normalizedOverride ?? inferredFacilityType,
      },
    },
  });

  revalidatePath("/admin/facilities");
  return {
    success: true,
    createdName: name,
    tempPassword,
  };
}

export async function updateFacility(data: {
  id: string;
  name: string;
  username: string;
  facility_type?: "AUTO" | "HOSPITAL" | "PHARMACY" | "DENTAL" | "OPTICS" | "PHYSIOTHERAPY" | "EQUESTRIAN";
  resetPassword?: boolean;
}) {
  const session = await requireActiveFacilitySession();
  if (!session || !hasPermission(session, "edit_facility")) {
    return { error: "غير مصرح لك بهذه العملية" };
  }

  const parsed = updateFacilitySchema.safeParse(data);
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message };
  }

  const { id, name, username, facility_type } = parsed.data;

  // التحقق من وجود المرفق
  const facility = await prisma.facility.findUnique({ where: { id } });
  if (!facility) {
    return { error: "المرفق غير موجود" };
  }
  if (facility.role !== "FACILITY") {
    return { error: "هذا الحساب ليس مرفقًا صحيًا قابلاً للتعديل من شاشة المرافق" };
  }

  // التحقق من عدم تكرار اسم المستخدم
  const existing = await prisma.facility.findUnique({ where: { username } });
  if (existing && existing.id !== id) {
    return { error: "اسم المستخدم محجوز مسبقاً، اختر اسماً آخر" };
  }

  const inferredFacilityType = inferFacilityTypeFromText(name, username);
  const normalizedOverride =
    facility_type === "AUTO"
      ? null
      : normalizeFacilityTypeOverride(facility_type);
  const finalType = normalizedOverride ?? inferredFacilityType;
  const updateData: Record<string, unknown> = { 
    name, 
    username,
    facility_type: finalType
  };

  // تغيير النوع يُعيد ضبط خدمات المرفق الخمس على خدمة نوعه فقط؛ بقية صلاحياته (التصدير، الإلغاء...) تبقى كما هي
  const typeChanged = normalizeFacilityTypeOverride(facility.facility_type) !== finalType;
  if (typeChanged) {
    const current = normalizeManagerPermissionsForRole("FACILITY", facility.manager_permissions);
    const typeServiceKeys = new Set<string>(getFacilityTypeServiceKeys(finalType));
    const next = { ...current };
    for (const key of FACILITY_SERVICE_KEYS) next[key] = typeServiceKeys.has(key);
    updateData.manager_permissions = normalizeManagerPermissionsForRole("FACILITY", next) as unknown as Record<string, boolean>;
  }

  if (data.resetPassword) {
    const tempPassword = "123456";
    updateData.password_hash = await bcrypt.hash(tempPassword, 10);
    updateData.must_change_password = true;

    await prisma.facility.update({ where: { id }, data: updateData });
    await prisma.auditLog.create({
      data: {
        facility_id: session.id,
        user: session.username,
        action: "UPDATE_FACILITY",
        metadata: {
          facility_id: id,
          name,
          username,
          reset_password: true,
          facility_type_inferred: inferredFacilityType,
          facility_type_override: normalizedOverride,
          facility_type_effective: normalizedOverride ?? inferredFacilityType,
        },
      },
    });
    revalidatePath("/admin/facilities");
    // يُعاد في الاستجابة ليُعرض للمشرف مرة واحدة فقط
    return { success: true, tempPassword };
  }

  await prisma.facility.update({ where: { id }, data: updateData });

  await prisma.auditLog.create({
    data: {
      facility_id: session.id,
      user: session.username,
      action: "UPDATE_FACILITY",
      metadata: {
        facility_id: id,
        name,
        username,
        reset_password: data.resetPassword ?? false,
        facility_type_inferred: inferredFacilityType,
        facility_type_override: normalizedOverride,
        facility_type_effective: normalizedOverride ?? inferredFacilityType,
      },
    },
  });

  revalidatePath("/admin/facilities");
  return { success: true };
}

export async function toggleFacilityAdmin(id: string): Promise<{ error?: string; success?: boolean; is_admin?: boolean }> {
  const session = await requireActiveFacilitySession();
  if (!session?.is_admin) return { error: "غير مصرح لك بهذه العملية" };
  if (id === session.id) return { error: "لا يمكن تغيير صلاحياتك الخاصة" };

  const facility = await prisma.facility.findUnique({
    where: { id },
    select: { is_admin: true, name: true, username: true, deleted_at: true, role: true, facility_type: true },
  });
  if (!facility || facility.deleted_at) return { error: "المرفق غير موجود" };
  if (facility.role !== "FACILITY" && facility.role !== "ADMIN") {
    return { error: "يمكن ترقية/إرجاع حسابات المرافق فقط" };
  }

  const newIsAdmin = !facility.is_admin;
  const nextRole = newIsAdmin ? "ADMIN" : "FACILITY";
  const nextPermissions = newIsAdmin
    ? getAllPermissionsEnabled()
    : getDefaultFacilityPermissions(facility.facility_type);

  await prisma.facility.update({ 
    where: { id }, 
    data: { 
      is_admin: newIsAdmin,
      is_manager: false,
      is_employee: false,
      role: nextRole,
      manager_permissions: nextPermissions as unknown as Record<string, boolean>,
    } 
  });

  await prisma.auditLog.create({
    data: {
      facility_id: session.id,
      user: session.username,
      action: "UPDATE_FACILITY",
      metadata: { facility_id: id, name: facility.name, username: facility.username, set_is_admin: newIsAdmin },
    },
  });

  revalidatePath("/admin/facilities");
  return { success: true, is_admin: newIsAdmin };
}

export async function deleteFacility(id: string): Promise<{ error?: string; success?: boolean }> {
  const session = await requireActiveFacilitySession();
  if (!session?.is_admin) return { error: "غير مصرح لك بهذه العملية" };
  if (!id) return { error: "معرّف المرفق غير صالح" };
  if (id === session.id) return { error: "لا يمكن حذف الحساب الحالي" };

  const facility = await prisma.facility.findUnique({
    where: { id },
    select: { id: true, role: true, deleted_at: true },
  });
  if (!facility) return { error: "المرفق غير موجود" };
  if (facility.role !== "FACILITY") {
    return { error: "لا يمكن حذف حساب غير مرفق من شاشة المرافق" };
  }
  if (facility.deleted_at) {
    return { error: "المرفق محذوف بالفعل" };
  }

  // التحقق من وجود عمليات مرتبطة بهذا المرفق
  const txCount = await prisma.transaction.count({ where: { facility_id: id } });
  if (txCount > 0) {
    return { error: `لا يمكن حذف هذا المرفق لأنه يحتوي على ${txCount} عملية مسجّلة` };
  }

  // حذف ناعم — لا نحذف السجل فعلياً
  await prisma.facility.update({
    where: { id },
    data: { deleted_at: new Date() },
  });

  await prisma.auditLog.create({
    data: {
      facility_id: session.id,
      user: session.username,
      action: "DELETE_FACILITY",
      metadata: { deleted_facility_id: id },
    },
  });

  revalidatePath("/admin/facilities");
  return { success: true };
}

export async function restoreFacility(id: string): Promise<{ error?: string; success?: boolean }> {
  const session = await requireActiveFacilitySession();
  if (!session?.is_admin) return { error: "غير مصرح لك بهذه العملية" };
  if (!id) return { error: "معرّف المرفق غير صالح" };

  const facility = await prisma.facility.findUnique({
    where: { id },
    select: { id: true, deleted_at: true, name: true, role: true },
  });
  if (!facility) return { error: "المرفق غير موجود" };
  if (facility.role !== "FACILITY") {
    return { error: "لا يمكن استعادة حساب غير مرفق من شاشة المرافق" };
  }
  if (!facility.deleted_at) return { error: "المرفق غير محذوف" };

  await prisma.facility.update({
    where: { id },
    data: { deleted_at: null },
  });

  await prisma.auditLog.create({
    data: {
      facility_id: session.id,
      user: session.username,
      action: "RESTORE_FACILITY",
      metadata: { restored_facility_id: id, name: facility.name },
    },
  });

  revalidatePath("/admin/facilities");
  return { success: true };
}

export async function permanentlyDeleteFacility(id: string): Promise<{ error?: string; success?: boolean }> {
  const session = await requireActiveFacilitySession();
  if (!session?.is_admin) return { error: "غير مصرح لك بهذه العملية" };
  if (!id) return { error: "معرّف المرفق غير صالح" };

  const facility = await prisma.facility.findUnique({
    where: { id },
    select: {
      id: true,
      deleted_at: true,
      name: true,
      role: true,
      _count: { select: { transactions: true } },
    },
  });

  if (!facility) return { error: "المرفق غير موجود" };
  if (facility.role !== "FACILITY") {
    return { error: "لا يمكن حذف حساب غير مرفق من شاشة المرافق" };
  }
  if (!facility.deleted_at) return { error: "يجب حذف المرفق حذفا ناعما أولا" };
  if (facility._count.transactions > 0) {
    return { error: `لا يمكن الحذف النهائي — يوجد ${facility._count.transactions} معاملات مرتبطة` };
  }

  const deleted = await prisma.facility.deleteMany({ where: { id } });
  if (deleted.count === 0) {
    return { error: "تعذر تنفيذ الحذف النهائي" };
  }

  await prisma.auditLog.create({
    data: {
      facility_id: session.id,
      user: session.username,
      action: "PERMANENT_DELETE_FACILITY",
      metadata: { facility_id: id, name: facility.name },
    },
  });

  revalidatePath("/admin/facilities");
  return { success: true };
}

export async function importFacilitiesFromExcel(formData: FormData): Promise<{
  created?: number;
  skipped?: number;
  errors?: string[];
  error?: string;
}> {
  const session = await requireActiveFacilitySession();
  if (!session) {
    return { error: "غير مصرح" };
  }

  const file = formData.get("file") as File | null;
  if (!file) return { error: "لم يتم اختيار ملف" };

  if (!hasPermission(session, "add_facility")) {
    return { error: "غير مصرح لك باستيراد المرافق" };
  }

  if (!file.name.match(/\.(xlsx|xls)$/i)) {
    return { error: "يجب أن يكون الملف بصيغة Excel (.xlsx أو .xls)" };
  }

  if (file.size > 10 * 1024 * 1024) {
    return { error: "حجم الملف يتجاوز الحد المسموح (10 ميجابايت)" };
  }

  const arrayBuffer = await file.arrayBuffer();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(arrayBuffer);

  const sheet = workbook.worksheets[0];
  if (!sheet) return { error: "الملف فارغ أو لا يحتوي على بيانات" };

  // استخراج رؤوس الأعمدة من الصف الأول
  const headerRow = sheet.getRow(1);
  const headers: Record<number, string> = {};
  headerRow.eachCell((cell, colNum) => {
    const val = String(cell.value ?? "").trim().toLowerCase();
    headers[colNum] = val;
  });

  // دعم رؤوس عربية وإنجليزية
  const findCol = (keys: string[]) =>
    Object.entries(headers).find(([, v]) => keys.some((k) => v.includes(k)))?.[0];

  const nameColStr = findCol(["name", "اسم المرفق", "الاسم", "مرفق"]);
  const usernameColStr = findCol(["username", "اسم المستخدم", "المستخدم", "user"]);

  if (!nameColStr || !usernameColStr) {
    return {
      error:
        "لم يتم العثور على الأعمدة المطلوبة. يجب أن يحتوي الملف على عمودي: اسم المرفق + اسم المستخدم",
    };
  }

  const nameCol = Number(nameColStr);
  const usernameCol = Number(usernameColStr);

  // ── 1. استخراج وتحقق من جميع الصفوف أولاً ──────────────────────────────
  const validRows: { name: string; username: string }[] = [];
  const rowErrors: string[] = [];

  for (let r = 2; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const name = String(row.getCell(nameCol).value ?? "").trim();
    const username = String(row.getCell(usernameCol).value ?? "")
      .trim()
      .toLowerCase();

    if (!name && !username) continue; // صف فارغ — تخطّ
    if (!name || !username) {
      rowErrors.push(`الصف ${r}: بيانات ناقصة (الاسم أو اسم المستخدم)`);
      continue;
    }

    if (!/^[a-z0-9_]+$/.test(username)) {
      rowErrors.push(
        `الصف ${r}: اسم المستخدم "${username}" غير صالح (أحرف إنجليزية صغيرة وأرقام وشرطة سفلية فقط)`
      );
      continue;
    }

    validRows.push({ name, username });
  }

  if (validRows.length === 0 && rowErrors.length === 0) {
    return { error: "الملف لا يحتوي على صفوف قابلة للاستيراد" };
  }

  // ── 2. فحص المستخدمين الموجودين بـ استعلام واحد (batch) ─────────────────
  const usernamesToCheck = validRows.map((r) => r.username);
  const existingFacilities = await prisma.facility.findMany({
    where: { username: { in: usernamesToCheck } },
    select: { username: true },
  });
  const existingUsernames = new Set(existingFacilities.map((f) => f.username));

  const newFacilities = validRows.filter((r) => !existingUsernames.has(r.username));
  const skipped = validRows.length - newFacilities.length;

  // ── 3. كلمة مرور افتراضية (123456) لكل مرفق جديد — يُجبر على تغييرها ──
  const defaultPasswordHash = await bcrypt.hash("123456", 10);
  const facilityData = newFacilities.map((f) => ({
    name: f.name,
    username: f.username,
    password_hash: defaultPasswordHash,
    is_admin: false,
    is_manager: false,
    is_employee: false,
    must_change_password: true,
    role: "FACILITY",
    facility_type: inferFacilityTypeFromText(f.name, f.username),
    manager_permissions: getDefaultFacilityPermissions(inferFacilityTypeFromText(f.name, f.username)) as unknown as Record<string, boolean>,
  }));

  // ── 4. إدراج دفعي (createMany) ──────────────────────────────────────────
  let created = 0;
  if (facilityData.length > 0) {
    const result = await prisma.facility.createMany({
      data: facilityData,
      skipDuplicates: true,
    });
    created = result.count;
  }

  const errors = rowErrors;

  await prisma.auditLog.create({
    data: {
      facility_id: session.id,
      user: session.username,
      action: "IMPORT_FACILITIES",
      metadata: { created, skipped, errors: errors.length },
    },
  });

  revalidatePath("/admin/facilities");
  return { created, skipped, errors };
}

export type FacilityTypeImportResult = {
  error?: string;
  applied?: boolean;
  changes?: Array<{ username: string; name: string; from: FacilityType | null; to: FacilityType }>;
  unchanged?: number;
  notFound?: string[];
  errors?: string[];
};

/**
 * تحديث نوع المرافق الموجودة من ملف Excel (أعمدة: اسم المستخدم + نوع المرفق، بالاسم العربي أو الرمز).
 * بلا apply يعرض ما سيتغير فقط؛ مع apply=1 يطبّقه ويسجّله في سجل التدقيق. لا يمسّ أي حقل آخر.
 */
export async function importFacilityTypesFromExcel(formData: FormData): Promise<FacilityTypeImportResult> {
  const session = await requireActiveFacilitySession();
  if (!session || !hasPermission(session, "edit_facility")) return { error: "غير مصرح لك بتعديل المرافق" };

  const file = formData.get("file") as File | null;
  if (!file) return { error: "لم يتم اختيار ملف" };
  if (!file.name.match(/\.xlsx$/i)) return { error: "يجب أن يكون الملف بصيغة Excel (.xlsx)" };
  if (file.size > 10 * 1024 * 1024) return { error: "حجم الملف يتجاوز الحد المسموح (10 ميجابايت)" };
  const apply = formData.get("apply") === "1";

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.worksheets[0];
  if (!sheet) return { error: "الملف فارغ أو لا يحتوي على بيانات" };

  const headers: Record<number, string> = {};
  sheet.getRow(1).eachCell((cell, col) => { headers[col] = String(cell.value ?? "").trim().toLowerCase(); });
  const findCol = (keys: string[]) => Object.entries(headers).find(([, v]) => keys.some((k) => v === k))?.[0];
  const userCol = Number(findCol(["اسم المستخدم", "username"]));
  const typeCol = Number(findCol(["نوع المرفق", "facility_type", "type"]));
  if (!userCol || !typeCol) return { error: "يجب أن يحتوي الملف على عمودي: اسم المستخدم + نوع المرفق" };

  const byLabel = new Map<string, FacilityType>(FACILITY_TYPES.map((type) => [getFacilityTypeLabel(type), type]));
  const errors: string[] = [];
  const wanted = new Map<string, FacilityType>();
  for (let r = 2; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const username = String(row.getCell(userCol).value ?? "").trim().toLowerCase();
    const rawType = String(row.getCell(typeCol).value ?? "").trim();
    if (!username && !rawType) continue;
    const type = byLabel.get(rawType) ?? normalizeFacilityTypeOverride(rawType);
    if (!username || !type) { errors.push(`الصف ${r}: ${!username ? "اسم المستخدم ناقص" : `نوع غير معروف «${rawType}»`}`); continue; }
    if (wanted.has(username) && wanted.get(username) !== type) { errors.push(`الصف ${r}: «${username}» مكرر بنوعين مختلفين`); continue; }
    wanted.set(username, type);
  }
  if (wanted.size === 0) return { error: errors[0] ?? "الملف لا يحتوي على صفوف قابلة للاستيراد", errors };

  const facilities = await prisma.facility.findMany({
    where: { username: { in: [...wanted.keys()] }, deleted_at: null, role: "FACILITY", is_admin: false, is_manager: false, is_employee: false },
    select: { id: true, name: true, username: true, facility_type: true },
  });
  const found = new Map(facilities.map((facility) => [facility.username, facility]));
  const notFound = [...wanted.keys()].filter((username) => !found.has(username));
  const changes = facilities.flatMap((facility) => {
    const to = wanted.get(facility.username)!;
    const from = normalizeFacilityTypeOverride(facility.facility_type);
    return from === to ? [] : [{ id: facility.id, username: facility.username, name: facility.name, from, to }];
  });
  const publicChanges = changes.map(({ username, name, from, to }) => ({ username, name, from, to }));
  const base = { changes: publicChanges, unchanged: facilities.length - changes.length, notFound, errors };
  if (!apply) return { ...base, applied: false };

  await prisma.$transaction(async (tx) => {
    for (const change of changes) {
      await tx.facility.update({ where: { id: change.id }, data: { facility_type: change.to } });
    }
    await tx.auditLog.create({
      data: {
        facility_id: session.id,
        user: session.username,
        action: "IMPORT_FACILITY_TYPES",
        metadata: { changed: changes.length, changes: changes.map(({ id, from, to }) => ({ id, from, to })) },
      },
    });
  }, { timeout: 60_000 });
  revalidatePath("/admin/facilities");
  return { ...base, applied: true };
}

export async function bulkUpdateFacilityPermission(input: {
  facilityType: FacilityType | "ALL";
  permission: PermissionKey;
  operation: "GRANT" | "REVOKE";
}): Promise<{ success?: string; error?: string; matched?: number; changed?: number }> {
  const session = await requireActiveFacilitySession();
  if (!session || !hasPermission(session, "manage_users")) return { error: "غير مصرح بهذه العملية" };
  if (!PERMISSION_KEYS.includes(input.permission)) return { error: "الصلاحية المحددة غير صالحة" };
  if (!isPermissionAllowedForRole("FACILITY", input.permission)) return { error: "هذه الصلاحية غير متاحة لحسابات المرافق، فلا يمكن منحها جماعيًا" };
  if (input.facilityType !== "ALL" && !normalizeFacilityTypeOverride(input.facilityType)) return { error: "نوع المرفق غير صالح" };

  const enabled = input.operation === "GRANT";
  const result = await prisma.$transaction(async (tx) => {
    const facilities = await tx.facility.findMany({
      where: { deleted_at: null, role: "FACILITY", is_admin: false, is_manager: false, is_employee: false },
      select: { id: true, name: true, username: true, facility_type: true, manager_permissions: true },
    });
    // النوع المحفوظ صراحةً فقط: تخمين النوع من الاسم يعتبر أي اسم غير واضح «مشفى» فيمنح صلاحيات لمرافق ليست منه.
    const targets = input.facilityType === "ALL"
      ? facilities
      : facilities.filter((facility) => normalizeFacilityTypeOverride(facility.facility_type) === input.facilityType);
    const changedRows = targets.map((facility) => {
      const before = normalizeManagerPermissionsForRole("FACILITY", facility.manager_permissions);
      const after = normalizeManagerPermissionsForRole("FACILITY", { ...before, [input.permission]: enabled });
      return { facility, after, changed: before[input.permission] !== after[input.permission] };
    }).filter((item) => item.changed);

    for (const item of changedRows) {
      await tx.facility.update({
        where: { id: item.facility.id },
        data: { manager_permissions: item.after as unknown as Record<string, boolean> },
      });
    }
    await tx.auditLog.create({
      data: {
        facility_id: session.id,
        user: session.username,
        action: "BULK_UPDATE_FACILITY_PERMISSION",
        metadata: {
          facility_type: input.facilityType,
          permission: input.permission,
          operation: input.operation,
          matched_count: targets.length,
          changed_count: changedRows.length,
          facility_ids: changedRows.map((item) => item.facility.id),
        },
      },
    });
    return { matched: targets.length, changed: changedRows.length };
  }, { isolationLevel: "Serializable", timeout: 60_000 });

  revalidatePath("/admin/facilities");
  return {
    success: `تم ${enabled ? "منح" : "سحب"} الصلاحية ${enabled ? "لـ" : "من"} ${result.changed.toLocaleString("ar-LY")} مرفق`,
    matched: result.matched,
    changed: result.changed,
  };
}

