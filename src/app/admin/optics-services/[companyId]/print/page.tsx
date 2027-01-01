import { ServiceCompanyPrintPage } from "../../../_service-company/print-page";
import { OPTICS_CONFIG } from "../../../_service-company/configs";

export default function OpticsCompanyPrintPage(props: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ q?: string; from?: string; to?: string; facility?: string }>;
}) {
  return <ServiceCompanyPrintPage cfg={OPTICS_CONFIG} params={props.params} searchParams={props.searchParams} />;
}
