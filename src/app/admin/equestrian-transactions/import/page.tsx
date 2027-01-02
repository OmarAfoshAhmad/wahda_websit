import { ServiceTransactionsImportPage } from "../../_service-company/import-page";

export default function Page(props: { searchParams: Parameters<typeof ServiceTransactionsImportPage>[0]["searchParams"] }) {
  return <ServiceTransactionsImportPage service="equestrian" searchParams={props.searchParams} />;
}
