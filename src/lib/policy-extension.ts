/**
 * إضافة أشهر إلى تاريخ نهاية وثيقة (YYYY-MM-DD) مع الحفاظ على «آخر يوم في الشهر» إن كانت النهاية كذلك
 * (30 نوفمبر + 3 أشهر = 28 فبراير، و28 فبراير + 1 شهر = 31 مارس)، وإلا بقي اليوم نفسه بسقف آخر الشهر.
 */
export function addMonthsKeepingMonthEnd(isoDate: string, months: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const lastDayOf = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m: 1..12
  const wasMonthEnd = day === lastDayOf(year, month);
  const total = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = (total % 12) + 1;
  const targetLast = lastDayOf(targetYear, targetMonth);
  const targetDay = wasMonthEnd ? targetLast : Math.min(day, targetLast);
  return `${String(targetYear).padStart(4, "0")}-${String(targetMonth).padStart(2, "0")}-${String(targetDay).padStart(2, "0")}`;
}
