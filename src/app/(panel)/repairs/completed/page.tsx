import {RepairOrdersPage} from "@/components/repair-orders-page";
export const dynamic="force-dynamic";
export default function CompletedOrdersPage(props:{searchParams:Promise<Record<string,string|undefined>>}){return <RepairOrdersPage {...props} completed/>;}
