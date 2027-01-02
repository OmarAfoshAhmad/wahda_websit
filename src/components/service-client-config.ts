import { searchServiceBeneficiaries, getServiceBeneficiaryDetail } from "@/app/actions/service-beneficiaries";
import { searchCompanyBeneficiaries as searchEquestrian, getEquestrianBeneficiaryDetail } from "@/app/actions/equestrian";
import type { EquestrianCategory } from "@/lib/constants";
import type { PolicyStatusView } from "@/components/policy-status-banner";
import { SERVICE_IDENTITIES, serviceLabel, type ServiceIdentity, type ServiceSlug } from "@/app/admin/_service-company/service-identity";

/** مستفيد كما تعيده دوال التفاصيل (الحقول المشتركة بين الخدمات). */
export interface ServiceBeneficiary {
  id: string;
  card_number: string;
  name: string;
  remaining_balance: number | null;
  total_balance: number | null;
  status: string;
  hasCustomCeiling?: boolean;
  policy_status?: PolicyStatusView;
  company?: { id: string; name: string; code: string; logo?: string | null; dental_settings?: unknown; service_aliases?: unknown } | null;
}

export interface ServiceSuggestion {
  id: string;
  card_number: string;
  name: string;
  status: string;
  remaining_balance: number | null;
  total_balance: number | null;
  hasCustomCeiling?: boolean;
}

export type SearchFn = (query: string, companyId: string) => Promise<{ error?: string; items?: ServiceSuggestion[] }>;
export type DetailFn = (id: string, companyId: string) => Promise<{
  error?: string;
  beneficiary?: ServiceBeneficiary;
  yearlyConsumed?: number;
  /** الفروسية: الاستهلاك وسقف كل نوع خدمة. */
  consumptionByCategory?: Partial<Record<EquestrianCategory, number>>;
  categoryCeilings?: Record<EquestrianCategory, number>;
}>;

/** ما تحتاجه الواجهة (العميل) من كل خدمة: هويتها + دالتا البحث والتفاصيل. */
export type ServiceClient = ServiceIdentity & {
  /** الاسم داخل الجمل («الأسنان»). */
  label: string;
  /** اسم الخدمة الافتراضي حين لا تحدد الشركة مسمّى خاصاً («خدمات الأسنان»؛ للفروسية «الفروسية»). */
  defaultTitle: string;
  search: SearchFn;
  detail: DetailFn;
};

const client = (slug: ServiceSlug, search: SearchFn, detail: DetailFn, defaultTitle?: string): ServiceClient => ({
  ...SERVICE_IDENTITIES[slug],
  label: serviceLabel(SERVICE_IDENTITIES[slug]),
  defaultTitle: defaultTitle ?? SERVICE_IDENTITIES[slug].title,
  search,
  detail,
});

/** الأسنان والبصريات والعلاج الطبيعي تشترك في إجراءات القراءة؛ الفروسية لها إجراءاتها (أنواع الخدمة). */
const shared = (slug: "dental" | "optics" | "physiotherapy") => client(
  slug,
  ((query, companyId) => searchServiceBeneficiaries(slug, query, companyId)) as SearchFn,
  ((id, companyId) => getServiceBeneficiaryDetail(slug, id, companyId)) as DetailFn,
);

export const SERVICE_CLIENTS: Record<ServiceSlug, ServiceClient> = {
  dental: shared("dental"),
  optics: shared("optics"),
  physiotherapy: shared("physiotherapy"),
  equestrian: client("equestrian", searchEquestrian, getEquestrianBeneficiaryDetail as DetailFn, "الفروسية"),
};
