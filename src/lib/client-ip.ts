/**
 * عنوان العميل خلف nginx. X-Real-IP يضبطه nginx من عنوان الاتصال الفعلي فلا يتحكم به العميل،
 * أما X-Forwarded-For فيُلحق nginx عنوان الاتصال بآخره بعد ما أرسله العميل نفسه، لذلك نقرأ آخر عنصر
 * لا أوله (الأول يغيّره المهاجم في كل طلب ليتجاوز حدّ المحاولات).
 */
export function clientIpFrom(headers: Pick<Headers, "get">): string | null {
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real;
  const forwarded = headers.get("x-forwarded-for")?.split(",").map((part) => part.trim()).filter(Boolean);
  return forwarded?.length ? forwarded[forwarded.length - 1] : null;
}
