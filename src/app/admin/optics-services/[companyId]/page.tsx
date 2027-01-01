import { ServiceCompanyPage } from "../../_service-company/service-company-page";
import { OPTICS_CONFIG } from "../../_service-company/configs";

export default function OpticsCompanyPage(props: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  return <ServiceCompanyPage cfg={OPTICS_CONFIG} params={props.params} searchParams={props.searchParams} />;
}
