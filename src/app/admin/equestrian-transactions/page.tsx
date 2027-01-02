import { ServiceTransactionsPage } from "../_service-company/transactions-page";

export default function Page(props: { searchParams: Parameters<typeof ServiceTransactionsPage>[0]["searchParams"] }) {
  return <ServiceTransactionsPage service="equestrian" searchParams={props.searchParams} />;
}
