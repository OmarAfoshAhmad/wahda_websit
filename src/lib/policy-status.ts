import prisma from "@/lib/prisma";
import { isCompanyClosedToFacility, todayInTripoli } from "@/lib/company-scope";
import type { Session } from "@/lib/permissions";

export type PolicyStatus = {
  periodName: string | null;
  startsOn: string | null; // YYYY-MM-DD
  endsOn: string | null;
  /** انتهت نهاية الوثيقة النشطة (بتوقيت طرابلس). */
  expired: boolean;
  /** مُنع هذا الحساب من الخصم الجديد على هذه الشركة (مرفق + إغلاق يدوي أو انتهاء مع تفعيل الإيقاف). */
  blocked: boolean;
};

/** حالة وثيقة الشركة كما تُعرض قبل الخصم: تواريخ الوثيقة، وهل انتهت، وهل يُمنع هذا الحساب. */
export async function getPolicyStatus(session: Session, companyId: string | null | undefined): Promise<PolicyStatus> {
  if (!companyId) return { periodName: null, startsOn: null, endsOn: null, expired: false, blocked: false };
  const period = await prisma.policyPeriod.findFirst({
    where: { company_id: companyId, status: "ACTIVE" },
    select: { name: true, starts_on: true, ends_on: true },
  });
  const endsOn = period ? period.ends_on.toISOString().slice(0, 10) : null;
  return {
    periodName: period?.name ?? null,
    startsOn: period ? period.starts_on.toISOString().slice(0, 10) : null,
    endsOn,
    expired: endsOn !== null && endsOn < todayInTripoli(),
    blocked: await isCompanyClosedToFacility(session, companyId),
  };
}
