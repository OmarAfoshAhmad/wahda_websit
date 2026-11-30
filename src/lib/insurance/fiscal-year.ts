import { getEndOfDayTripoli, getStartOfDayTripoli } from "@/lib/datetime";

/**
 * السنة المالية = السنة الميلادية بتوقيت طرابلس، لا بتوقيت الخادم.
 * الخادم في الحاوية يعمل بـUTC، فحركة 1 يناير 01:00 بطرابلس كانت تُحسب على السنة السابقة.
 */
export function getFiscalYear(date: Date): number {
  return Number(
    new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Tripoli", year: "numeric" }).format(date),
  );
}

export function getFiscalYearBounds(fiscalYear: number): { start: Date; end: Date } {
  return {
    start: getStartOfDayTripoli(`${fiscalYear}-01-01`),
    end: getEndOfDayTripoli(`${fiscalYear}-12-31`),
  };
}

type PeriodReader = { policyPeriod: { findFirst: (args: any) => Promise<{ starts_on: Date; ends_on: Date } | null> } };

/**
 * نافذة سقوف الخدمات المعزولة (أسنان، بصريات، علاج طبيعي، فروسية) لجهة:
 * إن كانت وثيقتها النشطة مُجدَّدة (فُتحت بعد أرشفة وثيقة سابقة) فالنافذة هي مدة الوثيقة،
 * وإلا فالسنة الميلادية كما كانت.
 */
export async function getCappedWindow(db: PeriodReader, companyId: string | null | undefined, fiscalYear: number): Promise<{ start: Date; end: Date }> {
  if (companyId) {
    const period = await db.policyPeriod.findFirst({
      where: { company_id: companyId, status: "ACTIVE", company: { policy_periods: { some: { status: "ARCHIVED" } } } },
      select: { starts_on: true, ends_on: true },
    });
    if (period) {
      return {
        start: getStartOfDayTripoli(period.starts_on.toISOString().slice(0, 10)),
        end: getEndOfDayTripoli(period.ends_on.toISOString().slice(0, 10)),
      };
    }
  }
  return getFiscalYearBounds(fiscalYear);
}
