import { requirePageContext } from "@/lib/page-access";
import { AccountingClient } from "./accounting-client";
import {accountingDate} from "@/lib/accounting-date";
export const dynamic="force-dynamic";

function reportDate(value:unknown,fallback:string){
  try {return accountingDate(value);}catch {return fallback;}
}

export default async function AccountingPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const {scope,branches}=await requirePageContext("/finance/accounting");
  const q=await searchParams,today=new Date().toISOString().slice(0,10);
  const to=reportDate(q.to,today),from=reportDate(q.from,to.slice(0,4)+"-01-01");
  const section=typeof q.section==="string"?q.section:"";
  const eventSource=typeof q.event_source==="string"?q.event_source.slice(0,30):"";
  const eventId=typeof q.event_source_id==="string"&&/^\d{1,16}$/.test(q.event_source_id)?q.event_source_id:"";
  return <AccountingClient key={JSON.stringify([scope?.branchId,section,from,to,eventSource,eventId])}
    initialSection={section} initialFrom={from<=to?from:to} initialTo={to}
    branchName={branches.find(branch=>branch.id===scope?.branchId)?.name??"همهٔ شعب"}
    initialEventSource={eventSource} initialEventId={eventId}/>;
}
