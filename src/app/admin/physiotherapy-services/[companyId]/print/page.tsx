import { ServiceCompanyPrintPage } from "../../../_service-company/print-page";
import { PHYSIOTHERAPY_CONFIG } from "../../../_service-company/configs";

export default function PhysiotherapyCompanyPrintPage(props: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ q?: string; from?: string; to?: string; facility?: string }>;
}) {
  return <ServiceCompanyPrintPage cfg={PHYSIOTHERAPY_CONFIG} params={props.params} searchParams={props.searchParams} />;
}
