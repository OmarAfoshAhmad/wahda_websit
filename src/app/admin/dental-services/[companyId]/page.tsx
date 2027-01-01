import { ServiceCompanyPage } from "../../_service-company/service-company-page";
import { DENTAL_CONFIG } from "../../_service-company/configs";

export default function DentalCompanyPage(props: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  return <ServiceCompanyPage cfg={DENTAL_CONFIG} params={props.params} searchParams={props.searchParams} />;
}
