'use client';

import {useRef,useState,useTransition} from 'react';
import {useRouter} from 'next/navigation';
import {postFinancial} from '@/lib/financial-client';

export function RepairAssignmentAcceptance({ticketId,assignmentVersion,workflowRevision,workVersion}:{
 ticketId:number;assignmentVersion:number;workflowRevision:number;workVersion:number;
}) {
 const [saving,setSaving]=useState(false),[refreshing,refresh]=useTransition(),[error,setError]=useState('');
 const lock=useRef(false),router=useRouter();
 async function accept(){
  if(lock.current||refreshing)return;
  lock.current=true;setSaving(true);setError('');
  try{
   await postFinancial(`/api/repairs/${ticketId}/start`,{
    version:assignmentVersion,workflow_revision:workflowRevision,expected_work_version:workVersion,
   });
   refresh(()=>router.refresh());
  }catch(cause){setError(cause instanceof Error?cause.message:'پذیرش ارجاع انجام نشد.');}
  finally{lock.current=false;setSaving(false);}
 }
 return <section className="card card-pad space-y-3">
  <h2 className="section-title">در انتظار پذیرش تعمیرکار</h2>
  <p className="text-sm text-zinc-500">پس از پذیرش ارجاع، ابزارهای کار فعال می‌شوند. زمان‌سنج را جداگانه شروع کنید.</p>
  {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
  <button type="button" className="btn-primary" disabled={saving||refreshing} onClick={()=>void accept()}>پذیرش ارجاع و شروع کار</button>
 </section>;
}
