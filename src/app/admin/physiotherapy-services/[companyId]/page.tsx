import { ServiceCompanyPage } from "../../_service-company/service-company-page";
import { PHYSIOTHERAPY_CONFIG } from "../../_service-company/configs";

export default function PhysiotherapyCompanyPage(props: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  return <ServiceCompanyPage cfg={PHYSIOTHERAPY_CONFIG} params={props.params} searchParams={props.searchParams} />;
}
