import {RepairOrdersPage} from "@/components/repair-orders-page";
export const dynamic="force-dynamic";
export default function RepairsPage(props:{searchParams:Promise<Record<string,string|undefined>>}){return <RepairOrdersPage {...props}/>;}
