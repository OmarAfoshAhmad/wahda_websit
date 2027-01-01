import { ServiceCompanyPrintPage } from "../../../_service-company/print-page";
import { DENTAL_CONFIG } from "../../../_service-company/configs";

export default function DentalCompanyPrintPage(props: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ q?: string; from?: string; to?: string; facility?: string }>;
}) {
  return <ServiceCompanyPrintPage cfg={DENTAL_CONFIG} params={props.params} searchParams={props.searchParams} />;
}
