import type { NextConfig } from "next";

const isProduction = process.env.NODE_ENV === "production";

const securityHeaders = [
  { key: "X-DNS-Prefetch-Control", value: "on" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self)" },
  // تشديد سياسة HSTS وتأمين ملفات الارتباط (CSRF Protection)
  { 
    key: "Strict-Transport-Security", 
    value: "max-age=63072000; includeSubDomains; preload" 
  },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  serverExternalPackages: ["sharp", "pdfjs-dist", "@napi-rs/canvas", "exceljs"],
  // رفع حد Server Actions لمنع أخطاء 502 على الطلبات الكبيرة
  experimental: {
    serverActions: {
      // صرف المزمن يرسل البطاقة والوصفة معًا (حتى 8 ميجابايت لكل ملف PDF).
      bodySizeLimit: "18mb",
    },
  },
  compiler: {
    removeConsole: isProduction ? {
      exclude: ["error"], // نحتفظ بالأخطاء فقط لأغراض التتبع إذا حدثت مشكلة حرجة
    } : false,
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
