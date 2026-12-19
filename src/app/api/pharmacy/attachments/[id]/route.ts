import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { hasPermission, requireActiveFacilitySession } from "@/lib/session-guard";
import { getPharmacyCompanyIds } from "@/lib/pharmacy/company-access";
import { checkRateLimit } from "@/lib/rate-limit";
import { renderPdfPageWebp } from "@/lib/pharmacy/attachment-conversion";

const STORAGE_ROOT = path.join(/* turbopackIgnore: true */ process.cwd(), "storage", "pharmacy-prescriptions");

/** يعرض مرفق صرف (بطاقة أو وصفة) لمن يملك صلاحية الصيدلية وضمن نطاق شركة المستفيد فقط. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireActiveFacilitySession();
  if (!session) return new NextResponse("Unauthorized", { status: 401 });
  if (!hasPermission(session, "pharmacy_services") && !hasPermission(session, "view_pharmacy_beneficiaries")) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const rateLimitError = await checkRateLimit(`api:${session.id}`, "api");
  if (rateLimitError) return NextResponse.json({ error: rateLimitError }, { status: 429 });

  const { id } = await params;
  const attachment = await prisma.pharmacyDispenseAttachment.findUnique({
    where: { id },
    select: {
      file_name: true,
      mime_type: true,
      storage_path: true,
      prescription: { select: { company_id: true } },
      dispense: { select: { company_id: true } },
    },
  });
  const companyId = attachment?.prescription?.company_id ?? attachment?.dispense?.company_id;
  if (!attachment || !companyId) return new NextResponse("Not found", { status: 404 });
  try {
    const allowedCompanyIds = await getPharmacyCompanyIds(session);
    if (!allowedCompanyIds.includes(companyId) || (attachment.dispense && !allowedCompanyIds.includes(attachment.dispense.company_id))) {
      return new NextResponse("Forbidden", { status: 403 });
    }
  } catch {
    return new NextResponse("Forbidden", { status: 403 });
  }

  // المسار المخزن يجب أن يبقى داخل مجلد المرفقات؛ أي مسار خارجه يُرفض.
  const absolutePath = path.resolve(/* turbopackIgnore: true */ process.cwd(), attachment.storage_path);
  if (!absolutePath.startsWith(STORAGE_ROOT + path.sep)) return new NextResponse("Not found", { status: 404 });

  let bytes: Buffer;
  try {
    const [resolvedRoot, resolvedFile] = await Promise.all([realpath(STORAGE_ROOT), realpath(absolutePath)]);
    if (!resolvedFile.startsWith(resolvedRoot + path.sep)) return new NextResponse("Not found", { status: 404 });
    bytes = await readFile(resolvedFile);
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }

  // ?page=N: صفحة واحدة من PDF صورةً، لتُطبع داخل الفاتورة نفسها.
  const page = Number(_request.nextUrl.searchParams.get("page"));
  if (page && attachment.mime_type === "application/pdf") {
    const image = Number.isInteger(page) ? await renderPdfPageWebp(bytes, page).catch(() => null) : null;
    if (!image) return new NextResponse("Not found", { status: 404 });
    return new NextResponse(new Uint8Array(image), {
      headers: { "Content-Type": "image/webp", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  }

  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": attachment.mime_type,
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(attachment.file_name)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
