import { NextResponse } from "next/server";
import { hasPermission, requireActiveFacilitySession } from "@/lib/session-guard";
import { getImportJobSnapshot } from "@/lib/import-jobs";
import { requireImportJobAccess, ScopeAccessError } from "@/lib/company-scope";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ jobId: string }> }
) {
  const session = await requireActiveFacilitySession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!hasPermission(session, "import_beneficiaries")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { jobId } = await params;
  try {
    await requireImportJobAccess(session, jobId);
  } catch (error) {
    const status = error instanceof ScopeAccessError ? error.status : 403;
    return NextResponse.json({ error: error instanceof Error ? error.message : "ممنوع" }, { status });
  }
  // المشرف يرى أي job — المرافق ترى فقط jobs حسابها
  const job = await getImportJobSnapshot(
    jobId,
    session.role_v2 === "SUPER_ADMIN" ? undefined : session.username
  );
  if (!job) {
    return NextResponse.json({ error: "Job not found" }, { status: 404 });
  }

  return NextResponse.json({ job });
}
