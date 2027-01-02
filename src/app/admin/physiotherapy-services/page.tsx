import { ServiceListPage } from "../_service-company/services-list-page";

export default function Page(props: { searchParams: Parameters<typeof ServiceListPage>[0]["searchParams"] }) {
  return <ServiceListPage service="physiotherapy" searchParams={props.searchParams} />;
}
