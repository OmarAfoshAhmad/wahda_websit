import { searchCompanyBeneficiaries as searchDental, getDentalBeneficiaryDetail } from "@/app/actions/dental";
import { searchCompanyBeneficiaries as searchOptics, getOpticsBeneficiaryDetail } from "@/app/actions/optics";
import { searchCompanyBeneficiaries as searchPhysiotherapy, getPhysiotherapyBeneficiaryDetail } from "@/app/actions/physiotherapy";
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

export const SERVICE_CLIENTS: Record<ServiceSlug, ServiceClient> = {
  dental: client("dental", searchDental, getDentalBeneficiaryDetail as DetailFn),
  optics: client("optics", searchOptics, getOpticsBeneficiaryDetail as DetailFn),
  physiotherapy: client("physiotherapy", searchPhysiotherapy, getPhysiotherapyBeneficiaryDetail as DetailFn),
  equestrian: client("equestrian", searchEquestrian, getEquestrianBeneficiaryDetail as DetailFn, "الفروسية"),
};
