/**
 * Content-Security-Policy بـ nonce لكل طلب (يُولَّد في proxy.ts).
 * - script-src: لا unsafe-inline؛ يُسمح فقط بالسكربتات التي تحمل الـnonce (سكربتات Next) وما تحمّله هي (strict-dynamic).
 * - style-src يبقى unsafe-inline: خصائص style="" التي يولّدها React لا تقبل nonce، وخطر حقن CSS محدود مقارنة بحقن السكربت.
 * - unsafe-eval في التطوير فقط (React يستعمله لتتبّع الأخطاء).
 * - upgrade-insecure-requests فقط عندما يصل الطلب عبر HTTPS: على http://IP:PORT (مرشح الاختبار) يحاول المتصفح جلب CSS وJS
 *   عبر https فيفشل وتظهر الصفحة بلا تنسيق.
 */
export function buildContentSecurityPolicy(nonce: string, isProduction: boolean, viaHttps: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isProduction ? "" : " 'unsafe-eval'"}`,
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    `connect-src 'self'${isProduction ? "" : " ws: wss:"}`,
    "frame-src 'none'",
    "manifest-src 'self'",
    "worker-src 'self' blob:",
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    ...(isProduction && viaHttps ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}
