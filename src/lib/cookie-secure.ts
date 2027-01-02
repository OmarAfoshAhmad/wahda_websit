/**
 * خاصية Secure لكوكي الجلسة: مفعّلة في الإنتاج دائماً.
 * الاستثناء الوحيد مرشح الاختبار (deploy-candidate.sh يضبط INSECURE_COOKIES=true) لأنه يُفتح على http://IP:PORT،
 * والمتصفح يرفض تخزين كوكي Secure على HTTP فيعيد الدخول لصفحة تسجيل الدخول في حلقة. لا يُضبط هذا المتغير للإنتاج.
 */
export function secureCookies(): boolean {
  return process.env.NODE_ENV === "production" && process.env.INSECURE_COOKIES !== "true";
}
