/** هوية كل خدمة (رمزها ومسارها وتسمياتها) — مصدر واحد تستعمله صفحات الشركة والحركات والاستيراد. */
export type ServiceSlug = "dental" | "optics" | "physiotherapy" | "equestrian";

export type ServiceIdentity = {
  /** رمز نوع الحركة/السياسة في قاعدة البيانات. */
  code: "DENTAL" | "OPTICS" | "PHYSIOTHERAPY" | "EQUESTRIAN";
  /** جزء المسارات: /admin/{slug}-services و/api/{slug}-export و/admin/{slug}-transactions. */
  slug: ServiceSlug;
  /** العنوان الافتراضي للخدمة (يمكن تبديله بمسمّى الشركة عبر getServiceAlias). */
  title: string;
  /** اسم الخدمة داخل الجمل («لا توجد حركات … »). */
  policyNoun: string;
  /** وحدة الرصيد: «د.ل» أو «جلسة». */
  unitLabel: string;
  /** الرصيد بالجلسات (العلاج الطبيعي): الجداول تعرض عدد الجلسات بدل القيمة والحصص. */
  sessions: boolean;
};

export const SERVICE_IDENTITIES: Record<ServiceSlug, ServiceIdentity> = {
  dental: { code: "DENTAL", slug: "dental", title: "خدمات الأسنان", policyNoun: "أسنان", unitLabel: "د.ل", sessions: false },
  optics: { code: "OPTICS", slug: "optics", title: "خدمات البصريات", policyNoun: "بصريات", unitLabel: "د.ل", sessions: false },
  physiotherapy: { code: "PHYSIOTHERAPY", slug: "physiotherapy", title: "خدمات العلاج الطبيعي", policyNoun: "علاج طبيعي", unitLabel: "جلسة", sessions: true },
  equestrian: { code: "EQUESTRIAN", slug: "equestrian", title: "خدمات الفروسية", policyNoun: "فروسية", unitLabel: "د.ل", sessions: false },
};

/** اسم الخدمة بلا كلمة «خدمات»: الأسنان، البصريات، ... */
export const serviceLabel = (service: ServiceIdentity) => service.title.replace(/^خدمات\s*/, "");
