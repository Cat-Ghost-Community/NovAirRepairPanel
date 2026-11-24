'use client';
import {useRef,useState,useTransition,type ReactNode} from 'react';
import {useRouter} from 'next/navigation';
import {postFinancial} from '@/lib/financial-client';
import {statusFa} from '@/lib/status-fa';
import {useToast} from '@/components/ui';
export function RepairStatusTransitions({ticketId,version,statuses,children}:{ticketId:number;version?:number;statuses:Array<{id:number;name:string;color:string}>;children?:ReactNode}){
 const [submitting,setSubmitting]=useState(false),[refreshing,startRefresh]=useTransition(),inFlight=useRef(false),router=useRouter(),toast=useToast();
 const busy=submitting||refreshing;
 async function transfer(status:string){
  if(inFlight.current||busy)return;
  inFlight.current=true;setSubmitting(true);
  try{
   await postFinancial(`/api/repairs/${ticketId}/status`,{status,...(version==null?{}:{expected_work_version:version})});
   toast('وضعیت ثبت شد');
   // Keep the whole bar disabled until the server returns the next permitted stages.
   startRefresh(()=>router.refresh());
  }catch(error){toast(error instanceof Error?error.message:'ثبت وضعیت ناموفق بود','error');}
  finally{inFlight.current=false;setSubmitting(false);}
 }
 return <fieldset disabled={busy} aria-busy={busy} aria-label="انتقال وضعیت پذیرش" className="mt-4 pt-3 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center gap-1.5">
  <span className="text-xs uppercase tracking-wide text-zinc-400 mr-1">انتقال به:</span>
  {statuses.map(status=><form key={status.id} action={`/api/repairs/${ticketId}/status`} method="post" onSubmit={event=>{event.preventDefault();void transfer(status.name);}}>
   <input type="hidden" name="status" value={status.name}/>
   <button type="submit" className="btn-secondary btn-sm" style={status.color?{borderColor:status.color+'88'}:undefined}>{statusFa(status.name)}</button>
  </form>)}
  {children}
 </fieldset>;
}
