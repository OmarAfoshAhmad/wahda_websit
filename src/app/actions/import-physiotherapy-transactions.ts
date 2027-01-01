"use server";

import { getDefaultFacilityPermissions } from "@/lib/permission-catalog";
import { getCurrentInitialBalance } from "@/lib/initial-balance";

import { recordAudit } from "@/lib/audit";

import prisma from "@/lib/prisma";
import ExcelJS from "exceljs";
import { requireActiveFacilitySession } from "@/lib/session-guard";
import { getAllowedCompanyIds, resolveAllowedScope } from "@/lib/company-scope";
import { hasPermission } from "@/lib/permissions";
import { logger } from "@/lib/logger";
import { revalidatePath } from "next/cache";
import bcrypt from "bcryptjs";
import { updateImportedServiceTransactionDates } from "@/lib/service-transaction-date-update";
import { calculatePhysiotherapySessions, parsePhysiotherapySessionCount } from "@/lib/physiotherapy-sessions";
import { isSessionLimitExceeded } from "@/lib/insurance/ceiling-guard";
import { getCappedConsumption } from "@/lib/insurance/consumption";
import { getFiscalYear } from "@/lib/insurance/fiscal-year";

export type SkippedRowDetail = {
  rowNumber: number;
  name: string;
  card: string;
  facilityName: string;
  amount: number;
  reason: string;
};

export type SummaryGroup = {
  companyName: string;
  facilityName: string;
  count: number;
  totalAmount: number;
  isMatched: boolean;
  reason?: string;
};

export type ImportResult = {
  success: boolean;
  error?: string;
  totalRows: number;
  insertedCount: number;
  skippedCount: number;
  autoCreatedCount: number;
  autoCreatedFacilitiesCount: number;
  ceilingExceededCount?: number;
  ceilingExceededDetails?: SkippedRowDetail[];
  skippedDetails: SkippedRowDetail[];
  groups: SummaryGroup[];
  operationMode?: "import" | "update_dates";
  updatedCount?: number;
  alreadyCorrectCount?: number;
  missingExistingCount?: number;
  conflictCount?: number;
};

function normalizeCardNumber(card: any): string {
  if (!card) return "";
  return String(card).trim().toUpperCase();
}

function parseExcelDate(val: any): Date {
  const invalidDate = () => new Date(Number.NaN);
  if (!val) return invalidDate();
  
  // Helper to validate reasonable date range
  const isValidRange = (d: Date) => {
    if (isNaN(d.getTime())) return false;
    const y = d.getFullYear();
    return y >= 2000 && y <= 2100;
  };

  // 1. If it's already a JS Date object
  if (val instanceof Date) {
    if (isValidRange(val)) {
      return new Date(Date.UTC(val.getUTCFullYear(), val.getUTCMonth(), val.getUTCDate()));
    }
    return invalidDate();
  }

  // 2. If it's an object (like formula result or cell object)
  if (typeof val === "object") {
    if (val.result instanceof Date && isValidRange(val.result)) {
      return new Date(Date.UTC(val.result.getUTCFullYear(), val.result.getUTCMonth(), val.result.getUTCDate()));
    }
    if (val.result !== undefined && val.result !== null) {
      val = val.result;
    } else if (val.text !== undefined && val.text !== null) {
      val = val.text;
    } else if (val.value !== undefined && val.value !== null) {
      val = val.value;
    }
  }

  // 3. If it's a number (Excel date serial number)
  if (typeof val === "number" && !isNaN(val)) {
    // Excel date serial number (e.g. 45392 represents a date in 2024)
    // 25569 is the number of days between 1900-01-01 and 1970-01-01
    const date = new Date((val - 25569) * 86400 * 1000);
    if (isValidRange(date)) {
      return date;
    }
  }

  // 4. If it's a string
  if (typeof val === "string") {
    const cleaned = val.trim();
    if (!cleaned) return invalidDate();

    // Check DD/MM/YYYY or D/M/YYYY or with dashes
    const slashMatch = cleaned.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4,})$/);
    if (slashMatch) {
      const day = parseInt(slashMatch[1], 10);
      const month = parseInt(slashMatch[2], 10) - 1; // 0-indexed
      const year = parseInt(slashMatch[3], 10);
      const d = new Date(Date.UTC(year, month, day));
      if (isValidRange(d)) return d;
    }

    // Check YYYY/MM/DD or YYYY-MM-DD
    const isoMatch = cleaned.match(/^(\d{4,})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
    if (isoMatch) {
      const year = parseInt(isoMatch[1], 10);
      const month = parseInt(isoMatch[2], 10) - 1; // 0-indexed
      const day = parseInt(isoMatch[3], 10);
      const d = new Date(Date.UTC(year, month, day));
      if (isValidRange(d)) return d;
    }

    // Try native JS Date parser
    const parsed = new Date(cleaned);
    if (isValidRange(parsed)) {
      return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()));
    }
  }

  return invalidDate();
}

export async function importPhysiotherapyTransactionsAction(
  fileBase64: string,
  purgeOld: boolean = false,
  dryRun: boolean = true,
  companyId?: string,
  autoCreateMissing: boolean = true,
  autoCreateMissingFacilities: boolean = true,
  _deprecated?: boolean,
  updateExistingDates: boolean = false,
  sourceFileName?: string,
): Promise<ImportResult> {
  const session = await requireActiveFacilitySession();
  if (!session || !hasPermission(session, "physiotherapy_services")) {
    return { success: false, error: "غير مصرح — مخصص للمشرفين فقط", totalRows: 0, insertedCount: 0, skippedCount: 0, autoCreatedCount: 0, autoCreatedFacilitiesCount: 0, ceilingExceededCount: 0, ceilingExceededDetails: [], skippedDetails: [], groups: [] };
  }

  const companyScope = resolveAllowedScope(await getAllowedCompanyIds(session), companyId);
  const allowedCompanyIds = companyScope.allowedIds;

  try {
    const buffer = Buffer.from(fileBase64, "base64");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as any);
    const ws = workbook.getWorksheet(1) || workbook.worksheets[0];
    if (!ws) {
      return { success: false, error: "ملف Excel فارغ أو لا يحتوي على ورقة عمل صالحة.", totalRows: 0, insertedCount: 0, skippedCount: 0, autoCreatedCount: 0, autoCreatedFacilitiesCount: 0, ceilingExceededCount: 0, ceilingExceededDetails: [], skippedDetails: [], groups: [] };
    }

    const rawRows: any[] = [];
    const invalidDateRows: number[] = [];
    const invalidSessionRows: number[] = [];
    
    // Dynamically map columns based on header row (check row 1 and row 2)
    let headerRow = ws.getRow(1);
    const headerText = headerRow.values ? Object.values(headerRow.values).join(" ") : "";
    if (!headerText.includes("اسم") && !headerText.includes("تأمين") && !headerText.includes("مريض")) {
      headerRow = ws.getRow(2);
    }
    
    let nameCol = 1, cardCol = 2, approvalCol = 3, sessionsCol = -1, dateCol = 5, facilityCol = 6, notesCol = 7;
    
    headerRow.eachCell((cell, colNumber) => {
      const val = String(cell.value || "").trim();
      if (val.includes("اسم") || val.includes("المريض")) nameCol = colNumber;
      else if (val.includes("تأمين") || val.includes("تامين") || val.includes("بطاقة")) cardCol = colNumber;
      else if (val.includes("موافقة")) approvalCol = colNumber;
      else if (val.includes("جلسات") || val.includes("جلسة")) sessionsCol = colNumber;
      else if (val.includes("تاريخ")) dateCol = colNumber;
      else if (val.includes("مرفق") || val.includes("جهة") || val.includes("جيهة") || val.includes("مركز")) facilityCol = colNumber;
      else if (val.includes("ملاحظة") || val.includes("ملاحظات")) notesCol = colNumber;
    });

    ws.eachRow((row, rowNumber) => {
      if (rowNumber === 1 || (rowNumber === 2 && headerRow.number === 2)) return; // Skip Header rows

      const nameVal = row.getCell(nameCol).value;
      const cardVal = row.getCell(cardCol).value;
      const approvalVal = row.getCell(approvalCol).value;
      const sessionsVal = sessionsCol > 0 ? row.getCell(sessionsCol).value : null;
      const dateVal = row.getCell(dateCol).value;
      const facilityVal = row.getCell(facilityCol).value;
      const notesVal = row.getCell(notesCol).value;

      const card = normalizeCardNumber(cardVal);
      const name = nameVal ? String(nameVal).trim() : "";
      
      const notesString = notesVal ? String(notesVal).trim() : "";
      // Financial columns are intentionally ignored.
      const amount = parsePhysiotherapySessionCount(sessionsVal, notesString);

      // Skip completely empty rows or junk formula rows (e.g. auto-filled card prefixes with no data)
      if (amount === 0 && !name) return;

      if (!Number.isFinite(amount) || amount <= 0 || !Number.isInteger(amount)) {
        invalidSessionRows.push(rowNumber);
        return;
      }

      const parsedDate = parseExcelDate(dateVal);
      if (Number.isNaN(parsedDate.getTime())) {
        invalidDateRows.push(rowNumber);
        return;
      }

      rawRows.push({
        rowNumber,
        name,
        card,
        approval: approvalVal ? String(approvalVal).trim() : "",
        amount,
        date: parsedDate,
        notes: notesVal ? String(notesVal).trim() : "",
        facilityName: facilityVal ? String(facilityVal).trim() : "",
      });
    });

    const totalRows = rawRows.length;
    if (invalidSessionRows.length > 0) {
      const displayedRows = invalidSessionRows.slice(0, 20).join("، ");
      const remainingRows = invalidSessionRows.length > 20 ? ` و${invalidSessionRows.length - 20} صفوف أخرى` : "";
      return {
        success: false,
        error: `لا يوجد عدد جلسات صحيح وواضح في صفوف Excel: ${displayedRows}${remainingRows}. يجب وضع عدد صحيح في عمود الجلسات أو كتابة «10 جلسات» أو «10» في الملاحظات. عمود القيمة المالية لا يُستخدم. لم يتم إجراء أي تغيير.`,
        totalRows: totalRows + invalidSessionRows.length,
        insertedCount: 0,
        skippedCount: totalRows + invalidSessionRows.length,
        autoCreatedCount: 0,
        autoCreatedFacilitiesCount: 0,
        skippedDetails: [],
        groups: [],
        operationMode: updateExistingDates ? "update_dates" : "import",
        updatedCount: 0,
        alreadyCorrectCount: 0,
        missingExistingCount: 0,
        conflictCount: 0,
      };
    }
    if (invalidDateRows.length > 0) {
      const displayedRows = invalidDateRows.slice(0, 20).join("، ");
      const remainingRows = invalidDateRows.length > 20 ? ` و${invalidDateRows.length - 20} صفوف أخرى` : "";
      return {
        success: false,
        error: `توجد تواريخ فارغة أو غير صالحة في صفوف Excel: ${displayedRows}${remainingRows}. صححها قبل المتابعة؛ لم يتم إجراء أي تغيير.`,
        totalRows: totalRows + invalidDateRows.length,
        insertedCount: 0,
        skippedCount: totalRows + invalidDateRows.length,
        autoCreatedCount: 0,
        autoCreatedFacilitiesCount: 0,
        skippedDetails: [],
        groups: [],
        operationMode: updateExistingDates ? "update_dates" : "import",
        updatedCount: 0,
        alreadyCorrectCount: 0,
        missingExistingCount: 0,
        conflictCount: 0,
      };
    }
    if (totalRows === 0) {
      return { success: false, error: "لم يتم العثور على أي حركات صالحة في الملف.", totalRows: 0, insertedCount: 0, skippedCount: 0, autoCreatedCount: 0, autoCreatedFacilitiesCount: 0, ceilingExceededCount: 0, ceilingExceededDetails: [], skippedDetails: [], groups: [] };
    }

    if (updateExistingDates) {
      if (!companyId) {
        return {
          success: false,
          error: "يجب اختيار شركة التأمين قبل تحديث تواريخ الحركات.",
          totalRows,
          insertedCount: 0,
          skippedCount: totalRows,
          autoCreatedCount: 0,
          autoCreatedFacilitiesCount: 0,
          skippedDetails: [],
          groups: [],
          operationMode: "update_dates",
          updatedCount: 0,
          alreadyCorrectCount: 0,
          missingExistingCount: totalRows,
          conflictCount: 0,
        };
      }

      const dateUpdate = await updateImportedServiceTransactionDates({
        rows: rawRows,
        transactionType: "PHYSIOTHERAPY",
        keyPrefix: "import-physiotherapy-tx",
        companyId,
        actorId: session.id,
        actorUsername: session.username,
        sourceFileName,
        dryRun,
      });

      if (!dryRun) revalidatePath("/admin/physiotherapy-transactions");
      return {
        success: true,
        totalRows,
        insertedCount: dateUpdate.updatedCount,
        skippedCount: dateUpdate.alreadyCorrectCount + dateUpdate.missingCount + dateUpdate.conflictCount,
        autoCreatedCount: 0,
        autoCreatedFacilitiesCount: 0,
        ceilingExceededCount: 0,
        ceilingExceededDetails: [],
        skippedDetails: dateUpdate.issues,
        groups: [],
        operationMode: "update_dates",
        updatedCount: dateUpdate.updatedCount,
        alreadyCorrectCount: dateUpdate.alreadyCorrectCount,
        missingExistingCount: dateUpdate.missingCount,
        conflictCount: dateUpdate.conflictCount,
      };
    }

    // Sort chronologically by date
    rawRows.sort((a, b) => a.date.getTime() - b.date.getTime());

    // Gather unique card numbers to match beneficiaries
    const uniqueCards = Array.from(new Set(rawRows.map((r) => r.card).filter(Boolean)));
    
    const dbBeneficiaries = uniqueCards.length > 0 ? await prisma.beneficiary.findMany({
      where: {
        deleted_at: null,
        ...(companyId
          ? { company_id: companyId }
          : {
              company_id: { in: allowedCompanyIds },
              OR: uniqueCards.flatMap(c => {
                const base = c.replace(/[^A-Z0-9]/gi, "").slice(0, 10);
                if (base.length < 5) return [{ card_number: c }];
                return [
                  { card_number: { startsWith: base, mode: "insensitive" } },
                  { card_number: { mode: "insensitive", equals: c } }
                ];
              })
            }
        ),
      },
      select: {
        id: true,
        card_number: true,
        name: true,
        company_id: true,
        company: {
          select: {
            id: true,
            name: true,
          }
        },
        custom_ceilings: true,
      },
    }) : [];

    const resolveBeneficiary = (excelCard: string, excelName: string) => {
      if (!excelCard) return null;
      
      const normExcelCard = excelCard.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
      
      const normalizeName = (n: string) => 
        n.replace(/عبد /g, "عبد")
         .replace(/[أإآ]/g, "ا")
         .replace(/ى/g, "ي")
         .replace(/ة/g, "ه")
         .replace(/\s+/g, " ")
         .trim();
      const cleanExcelName = normalizeName(excelName);

      // Helper to calculate name similarity
      const nameMatch = (dbName: string, exName: string) => {
        const cleanDb = normalizeName(dbName);
        if (cleanDb === exName) return 1.0;
        
        const dbWords = cleanDb.split(" ").filter(Boolean);
        const exWords = exName.split(" ").filter(Boolean);
        
        if (cleanDb.includes(exName) || exName.includes(cleanDb)) {
          if (dbWords[0] === exWords[0]) return 0.8;
          if (dbWords[0] && exWords[0] && dbWords[0].replace(/^ال/, "") === exWords[0].replace(/^ال/, "")) return 0.8;
          return 0.3; // Cap below 0.4 to prevent child matching father
        }
        
        const intersection = dbWords.filter(w => exWords.includes(w));
        if (intersection.length >= 2) {
          if (dbWords[0] === exWords[0]) return 0.6;
          if (dbWords[0] && exWords[0] && dbWords[0].replace(/^ال/, "") === exWords[0].replace(/^ال/, "")) return 0.6;
          return 0.3;
        }
        
        return 0.0;
      };

      const getSuffix = (c: string) => {
        const match = c.match(/[MFWSDH]\d*$/);
        return match ? match[0] : "";
      };
      
      const getBase = (c: string) => {
        // Strip relation suffix (e.g. S1, D2, W1, H1 or single letter S, D, W, M, F, H at the end)
        const withoutSuffix = c.replace(/[MFWSDH]\d+$/, "").replace(/[MFWSDH]$/, "");
        // Normalize padding zeros after the year (e.g. 20250008 -> 20258)
        return withoutSuffix.replace(/(20\d{2})0+/, "$1");
      };
      
      const excelBase = getBase(normExcelCard);
      const excelSuffix = getSuffix(normExcelCard);

      const baseCandidates = dbBeneficiaries.filter(b => {
        const dbNorm = b.card_number.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
        // Strict suffix conflict check: if both have explicit suffixes and they don't match, they are different people
        const dbSuffix = getSuffix(dbNorm);
        if (excelSuffix && dbSuffix && excelSuffix !== dbSuffix) {
          return false;
        }
        return getBase(dbNorm) === excelBase;
      });

      if (baseCandidates.length > 0) {
        const scored = baseCandidates.map(c => {
          const dbNorm = c.card_number.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
          const isExactCard = dbNorm === normExcelCard;
          const score = nameMatch(c.name, cleanExcelName);
          return { candidate: c, isExactCard, score };
        });

        const exact = scored.find(s => s.isExactCard);
        if (exact) {
          return exact.candidate;
        }

        // If no exact match, rely on name score for the base candidates
        scored.sort((a, b) => b.score - a.score);
        const best = scored[0];
        
        if (best.score >= 0.4) {
          return best.candidate;
        }

        return null;
      }

      // 3. Fallback name match if unique
      const nameCandidates = dbBeneficiaries.filter(b => nameMatch(b.name, cleanExcelName) >= 0.8);
      if (nameCandidates.length === 1) {
        return nameCandidates[0];
      }

      return null;
    };

    // Get list of facilities to match
    const dbFacilities = await prisma.facility.findMany({
      where: { deleted_at: null },
      select: { id: true, name: true, username: true },
    });

    // Match helper
    const resolveFacility = (name: string): { id: string; name: string } | null => {
      if (!name) return null;
      const clean = name.trim();
      
      // 2. Exact match
      const exact = dbFacilities.find(f => f.name === clean);
      if (exact) return exact;

      // 3. Loose match
      const cleanLower = clean.replace(/\s+/g, "").toLowerCase();
      const loose = dbFacilities.find(f => {
        const cleanDb = f.name.replace(/\s+/g, "").toLowerCase();
        return cleanDb.includes(cleanLower) || cleanLower.includes(cleanDb);
      });
      return loose || null;
    };

    // Policy cache — نحمّل سياسة الشركة المستهدفة أولاً حتى تكون متاحة للمستفيدين الجدد
    const targetCompany = companyId
      ? await prisma.insuranceCompany.findUnique({
          where: { id: companyId, deleted_at: null, is_active: true },
        })
      : null;

    const startingBalance = !dryRun && autoCreateMissing && targetCompany
      ? Number(targetCompany.general_ceiling ?? await getCurrentInitialBalance())
      : 0;
    const extraIds = companyId ? [companyId] : [];
    const companyIds = Array.from(
      new Set([...dbBeneficiaries.map((b) => b.company_id).filter(Boolean), ...extraIds])
    ) as string[];

    const dbCompanies = await prisma.insuranceCompany.findMany({
      where: {
        id: { in: companyIds },
        is_active: true,
        deleted_at: null,
      },
      include: { service_policies: { include: { service_type: true } } }
    });

    const policyMap = new Map(
      dbCompanies.map((c) => {
        const physiotherapyPolicy = (c as any).service_policies?.find((p: any) => p.service_type?.code === "PHYSIOTHERAPY");
        return [
          c.id,
          {
            service_type: "PHYSIOTHERAPY",
            annual_ceiling: physiotherapyPolicy && physiotherapyPolicy.ceiling_amount !== null ? Number(physiotherapyPolicy.ceiling_amount) : null,
            copay_percentage: Math.max(0, 100 - (physiotherapyPolicy ? Number(physiotherapyPolicy.coverage_percent) : 100)),
            allow_partial_coverage: true,
          }
        ];
      })
    );

    // Grouping variables for preview stats
    // Key: companyName + ":::" + facilityName
    const groupStats = new Map<string, { companyName: string; facilityName: string; count: number; totalAmount: number; isMatched: boolean; reason?: string }>();

    const skippedDetails: SkippedRowDetail[] = [];
    const ceilingExceededDetails: SkippedRowDetail[] = [];
    let ceilingExceededCount = 0;
    let insertedCount = 0;
    let skippedCount = 0;

    // Running consumption cache
    const runningConsumption = new Map<string, number>();

    // If not dry-run and purgeOld is true, execute purge first
    if (!dryRun && purgeOld) {
      await prisma.transaction.deleteMany({
        where: {
          type: "PHYSIOTHERAPY",
          company_id: companyId ?? { in: allowedCompanyIds },
        }
      });
      logger.info("Purged previous physiotherapy transactions as requested.");
    }

    // عداد المستفيدين والمرافق الذين أُنشئوا تلقائياً
    let autoCreatedCount = 0;
    let autoCreatedFacilitiesCount = 0;

    // Process rows
    for (const r of rawRows) {
      let facility = resolveFacility(r.facilityName);

      // ── إنشاء المرفق تلقائياً إذا لم يكن موجوداً ──
      if (!facility && r.facilityName && autoCreateMissingFacilities) {
        const cleanFacName = r.facilityName.trim();
        if (dryRun) {
          const tempFac = { id: `__temp_fac__${cleanFacName}`, name: cleanFacName, username: `__temp_usr__${Date.now()}` };
          (dbFacilities as any[]).push(tempFac);
          facility = tempFac;
        } else {
          try {
            // تحقق ربما تم إنشاؤه للتو في صف سابق
            const exists = await prisma.facility.findFirst({ where: { name: cleanFacName, deleted_at: null }});
            if (exists) {
              facility = exists;
            } else {
              const defaultPasswordHash = await bcrypt.hash("123456", 10);
              const generatedUsername = `pt_${Date.now().toString().slice(-6)}_${Math.floor(Math.random() * 1000)}`;
              const newFac = await prisma.facility.create({
                data: {
                  name: cleanFacName,
                  username: generatedUsername,
                  password_hash: defaultPasswordHash,
                  facility_type: "PHYSIOTHERAPY",
                  manager_permissions: getDefaultFacilityPermissions("PHYSIOTHERAPY") as unknown as Record<string, boolean>,
                },
                select: { id: true, name: true, username: true }
              });
              (dbFacilities as any[]).push(newFac);
              facility = newFac;
              autoCreatedFacilitiesCount++;
              logger.info(`Auto-created facility: ${cleanFacName}`);
            }
          } catch (err) {
            logger.warn(`Failed to auto-create facility ${cleanFacName}:`, { error: String(err) });
          }
        }
      }

      let beneficiary = r.card ? resolveBeneficiary(r.card, r.name) : null;

      // ── إنشاء المستفيد تلقائياً إذا لم يكن موجوداً وكانت الشركة معروفة ──
      if (!beneficiary && r.card && companyId && targetCompany && autoCreateMissing) {
        if (dryRun) {
          // في وضع المعاينة: نُعامله كـ "سيُنشأ" ونضيفه للذاكرة المؤقتة
          const tempBen = {
            id: `__temp__${r.card}`,
            card_number: r.card,
            name: r.name,
            company_id: companyId,
            company: { id: companyId, name: targetCompany.name },
          };
          (dbBeneficiaries as any[]).push(tempBen);
          beneficiary = tempBen as any;
        } else {
          // في وضع الكتابة الفعلي: أنشئ المستفيد في قاعدة البيانات
          try {
            const newBen = await prisma.beneficiary.create({
              data: {
                card_number: r.card,
                name: r.name,
                company_id: companyId,
                total_balance: startingBalance,
                remaining_balance: startingBalance,
                status: startingBalance === 0 ? "FINISHED" : "ACTIVE",
              },
              select: {
                id: true,
                card_number: true,
                name: true,
                company_id: true,
                company: { select: { id: true, name: true } },
              },
            });
            // أضفه للذاكرة المؤقتة حتى تُحل الصفوف اللاحقة بنفس رقم البطاقة
            (dbBeneficiaries as any[]).push(newBen);
            beneficiary = newBen as any;
            autoCreatedCount++;
            logger.info(`Auto-created beneficiary: ${r.name} (${r.card}) for company ${targetCompany.name}`);
          } catch (createErr) {
            logger.warn(`Failed to auto-create beneficiary ${r.card}:`, { error: String(createErr) });
          }
        }
      }

      const companyName = beneficiary?.company?.name || "شركة غير مطابقة أو غير معروفة";
      const resolvedFacilityName = facility?.name || r.facilityName || "مرفق غير معروف";



      const groupKey = `${companyName}:::${resolvedFacilityName}`;
      if (!groupStats.has(groupKey)) {
        let isMatched = true;
        let reason = "";
        if (!beneficiary) {
          isMatched = false;
          reason = "المستفيد غير موجود";
        } else if (!facility) {
          isMatched = false;
          reason = "المرفق غير مطابق";
        }
        groupStats.set(groupKey, { companyName, facilityName: resolvedFacilityName, count: 0, totalAmount: 0, isMatched, reason });
      }

      const stats = groupStats.get(groupKey)!;
      stats.count++;
      stats.totalAmount += r.amount;

      // Validation check
      if (!r.card) {
        skippedCount++;
        skippedDetails.push({
          rowNumber: r.rowNumber,
          name: r.name,
          card: "",
          facilityName: r.facilityName,
          amount: r.amount,
          reason: "رقم التأمين فارغ",
        });
        continue;
      }

      if (!beneficiary) {
        // وصلنا هنا فقط إذا فشل الإنشاء التلقائي أو لم تُحدَّد شركة
        skippedCount++;
        skippedDetails.push({
          rowNumber: r.rowNumber,
          name: r.name,
          card: r.card,
          facilityName: r.facilityName,
          amount: r.amount,
          reason: companyId
            ? "فشل إنشاء المستفيد تلقائياً — تحقق من قاعدة البيانات"
            : "المستفيد غير موجود ولم تُحدَّد شركة تأمين لإنشائه تلقائياً",
        });
        continue;
      }

      if (!facility) {
        skippedCount++;
        skippedDetails.push({
          rowNumber: r.rowNumber,
          name: r.name,
          card: r.card,
          facilityName: r.facilityName,
          amount: r.amount,
          reason: `المرفق الصحي (${r.facilityName}) غير معروف أو غير مطابق في المنظومة`,
        });
        continue;
      }

      // Chronological consumption tracking
      const year = getFiscalYear(r.date);
      const consumptionKey = `${beneficiary.id}:${year}`;

      if (!runningConsumption.has(consumptionKey)) {
        runningConsumption.set(consumptionKey, await getCappedConsumption(prisma, {
          beneficiaryId: beneficiary.id,
          walletType: "PHYSIOTHERAPY",
          fiscalYear: year,
          before: r.date,
        }));
      }

      const currentConsumed = runningConsumption.get(consumptionKey) || 0;
      const policy = beneficiary.company_id ? policyMap.get(beneficiary.company_id) : null;

      let tpaData: any = {};
      if (policy) {
        let effectiveCeiling = policy.annual_ceiling === null ? null : Number(policy.annual_ceiling);

        if (beneficiary.custom_ceilings && typeof beneficiary.custom_ceilings === "object" && "PHYSIOTHERAPY" in (beneficiary.custom_ceilings as any)) {
          const cVal = (beneficiary.custom_ceilings as any).PHYSIOTHERAPY;
          effectiveCeiling = cVal === null ? null : Number(cVal);
        }

        const sessionResult = calculatePhysiotherapySessions({
          sessions: r.amount,
          consumedBefore: currentConsumed,
          limit: effectiveCeiling,
        });

        tpaData = {
          company_id: beneficiary.company_id,
          service_category: "PHYSIOTHERAPY",
          original_company_share: r.amount,
          original_patient_share: 0,
          actual_company_share: r.amount,
          actual_patient_share: 0,
          remaining_ceiling_before: sessionResult.remainingBefore,
          ceiling_consumed: sessionResult.sessions,
          remaining_ceiling_after: sessionResult.remainingAfter,
          consumed_before: sessionResult.consumedBefore,
          consumed_after: sessionResult.consumedAfter,
          policy_snapshot: JSON.parse(JSON.stringify(policy)),
          calc_metadata: {
            calculationUnit: "SESSION",
            financialCoverageApplied: false,
            sessionLimit: sessionResult.limit,
            exceededSessions: sessionResult.exceededSessions,
            notes: r.notes || `استيراد حركة سابقة - موافقة ${r.approval || "بدون"}`,
          },
        };

        // الصف المتجاوز يُرفض ولا يُدرج؛ ولا يُحدَّث الاستهلاك الجاري حتى تبقى
        // حسابات الصفوف التالية لنفس المستفيد صحيحة.
        if (isSessionLimitExceeded(sessionResult)) {
          ceilingExceededCount++;
          skippedCount++;
          ceilingExceededDetails.push({
            rowNumber: r.rowNumber,
            name: r.name,
            card: r.card,
            facilityName: r.facilityName,
            amount: r.amount,
            reason: `تجاوز عدد الجلسات — الصف مرفوض: المتبقي قبل الحركة ${sessionResult.remainingBefore ?? 0} جلسة، والمطلوب ${sessionResult.sessions} جلسة (تجاوز ${sessionResult.exceededSessions} جلسة).`,
          });
          continue;
        }

        runningConsumption.set(consumptionKey, sessionResult.consumedAfter);
      } else {
        tpaData = {
          company_id: beneficiary.company_id,
          service_category: "PHYSIOTHERAPY",
          calc_metadata: { 
            tpaApplied: false, 
            reason: "no_policy",
            notes: r.notes || `استيراد حركة سابقة - موافقة ${r.approval || "بدون"}`,
          },
        };
      }

      const dateStr = r.date.toISOString().slice(0, 10);
      const idempotencyKey = `import-physiotherapy-tx:${r.rowNumber}:${r.card}:${r.amount}:${dateStr}`;

      const existing = await prisma.transaction.findUnique({
        where: { idempotency_key: idempotencyKey },
      });

      const willBePurged = purgeOld && (!companyId || existing?.company_id === companyId);

      if (existing && !willBePurged) {
        skippedCount++;
        skippedDetails.push({
          rowNumber: r.rowNumber,
          name: r.name,
          card: r.card,
          facilityName: r.facilityName,
          amount: r.amount,
          reason: "تم استيراد هذه الحركة مسبقاً (مكررة)",
        });
        continue;
      }

      if (dryRun) {
        insertedCount++;
        continue;
      }

      await prisma.transaction.create({
        data: {
          beneficiary_id: beneficiary.id,
          facility_id: facility.id,
          amount: r.amount,
          type: "PHYSIOTHERAPY",
          is_cancelled: false,
          created_at: r.date,
          idempotency_key: idempotencyKey,
          ...tpaData,
        },
      });

      insertedCount++;
    }

    // Convert map to groups array
    if (!dryRun) {
      revalidatePath("/admin/physiotherapy-transactions");
    }

    if (!dryRun && autoCreatedCount > 0) {
      revalidatePath("/beneficiaries");
    }

    if (!dryRun) {
      await recordAudit(session, "IMPORT_PHYSIOTHERAPY_TRANSACTIONS", {
        total_rows: totalRows, inserted: insertedCount, skipped: skippedCount,
        auto_created_beneficiaries: autoCreatedCount, purge_old: purgeOld, company_scope: companyId ?? null,
        skipped_details: skippedDetails.slice(0, 200),
      }, { companyId: companyId ?? null });
    }

    return {
      success: true,
      totalRows,
      insertedCount,
      skippedCount,
      autoCreatedCount,
      autoCreatedFacilitiesCount,
      ceilingExceededCount,
      ceilingExceededDetails,
      skippedDetails,
      groups: Array.from(groupStats.values()),
      operationMode: "import",
    };
  } catch (err: any) {
    logger.error("Failed to import physiotherapy transactions:", { error: String(err), stack: err.stack });
    return {
      success: false,
      error: err.message || "حدث خطأ غير متوقع",
      totalRows: 0,
      insertedCount: 0,
      skippedCount: 0,
      autoCreatedCount: 0,
      autoCreatedFacilitiesCount: 0,
      ceilingExceededCount: 0,
      ceilingExceededDetails: [],
      skippedDetails: [],
      groups: [],
      operationMode: updateExistingDates ? "update_dates" : "import",
      updatedCount: 0,
      alreadyCorrectCount: 0,
      missingExistingCount: 0,
      conflictCount: 0,
    };
  }
}
