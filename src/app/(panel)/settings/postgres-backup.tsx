"use client";
import {useEffect,useState} from 'react';
import {useFinancialResource} from '@/lib/use-financial-resource';
import {postFinancial} from '@/lib/financial-client';
import {toFaDigits} from '@/lib/format';

type Action='create'|'check'|'scrub'|'rehearse';
type Job={id:number;action:Action;state:string;requester_name:string;created_at:string;heartbeat_at:string|null;finished_at:string|null;operator_reference:string|null;result:Record<string,string|boolean|number>|null};
type History={jobs:Job[];active_job:{id:number;state:string;action:Action}|null;hasMore:boolean};
const actions:Record<Action,string>={create:'تهیهٔ نسخهٔ رمزنگاری‌شده',check:'بررسی تازگی نسخه',scrub:'بررسی کامل مخزن',rehearse:'آزمایش بازیابی در محیط جدا'};
const states:Record<string,string>={queued:'منتظر اجرای کارگزار لینوکس',running:'در حال اجرا',completed:'تکمیل‌شده با مدرک اجرا',needs_review:'نتیجه نامطمئن؛ بررسی اپراتور لازم است',cancelled:'لغوشده به علت تغییر دسترسی درخواست‌دهنده',reviewed:'بررسی اپراتور ثبت شد؛ موفقیت پشتیبان تأیید نشده است'};
export function PostgresBackup(){
 const [refresh,setRefresh]=useState(0),[cursors,setCursors]=useState<number[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const before=cursors.at(-1)??0,resource=useFinancialResource<History>('/api/backup?before='+before,refresh),data=resource.data,activeId=data?.active_job?.id,activeState=data?.active_job?.state;
 useEffect(()=>{if(!activeId||!['queued','running'].includes(activeState??''))return;const timer=setInterval(()=>setRefresh(value=>value+1),5000);return()=>clearInterval(timer);},[activeId,activeState]);
 const request=async(action:Action)=>{if(busy)return;setBusy(true);setError('');try{await postFinancial('/api/backup',{action});setCursors([]);setRefresh(value=>value+1);}catch(error){setError(error instanceof Error?error.message:'ثبت درخواست انجام نشد.');}finally{setBusy(false);}};
 return <div className="space-y-4" aria-label="کنترل پشتیبان PostgreSQL">
  <p className="text-sm leading-7">نسخهٔ رمزنگاری‌شده شامل دیتابیس، فایل‌های خصوصی و کلیدهای بازیابی است. آزمایش بازیابی در دیتابیس و مسیر جدا انجام می‌شود؛ سامانهٔ اصلی جایگزین نمی‌شود.</p>
  <div className="flex flex-wrap gap-2">{(Object.keys(actions) as Action[]).map(action=><button key={action} className="btn-secondary" disabled={busy||resource.loading||!!data?.active_job||!!resource.error} onClick={()=>request(action)}>{actions[action]}</button>)}<button className="btn-ghost" disabled={busy} onClick={()=>setRefresh(value=>value+1)}>بررسی دوباره</button></div>
  {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
  {resource.error?<p role="alert" className="text-sm text-red-600">{resource.error}</p>:resource.loading&&!data?<p role="status">در حال دریافت سوابق…</p>:data&&<>
   {data.active_job&&<p role="status" className="rounded-xl bg-amber-50 p-3 text-sm leading-7 text-amber-900 dark:bg-amber-950 dark:text-amber-200">درخواست {toFaDigits(data.active_job.id)}: {states[data.active_job.state]??data.active_job.state}. {data.active_job.state==='needs_review'?'اپراتور باید وضعیت اجرا و قفل بازیابی را روی سرور بررسی کند؛ تکرار خودکار انجام نمی‌شود.':'این صفحه نتیجهٔ اجرا را خودکار بررسی می‌کند؛ ثبت در صف به معنی تکمیل پشتیبان نیست.'}</p>}
   <div className="space-y-2">{data.jobs.length?data.jobs.map(job=><article key={job.id} className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800"><div className="flex flex-wrap justify-between gap-2"><strong className="text-sm">{actions[job.action]} · {toFaDigits(job.id)}</strong><span className="text-xs">{states[job.state]??job.state}</span></div><p className="mt-2 break-words text-xs text-zinc-500">درخواست‌دهنده: {job.requester_name} · <bdi>{job.created_at}</bdi></p>{job.heartbeat_at&&job.state==='running'&&<p className="mt-1 text-xs">آخرین تماس کارگزار: <bdi>{job.heartbeat_at}</bdi></p>}{job.result&&job.state==='completed'&&<div className="mt-2 space-y-1 text-sm leading-7">{job.action==='create'&&<p>بایت‌های آرشیو رمزنگاری‌شده بررسی شد؛ این نتیجه به‌تنهایی تأیید بازیابی یا نگهداری خارج از سرور نیست.</p>}{job.action==='check'&&<p>تازگی و مدرک نسخه بررسی شد؛ آزمون بازیابی جداگانه است.</p>}{job.action==='scrub'&&<p>داده‌های مخزن بررسی شد؛ آزمون بازیابی دیتابیس جداگانه است.</p>}{job.action==='rehearse'&&<p>بازیابی دیتابیس و فایل‌های مرجع در محیط جدا و دفترکل بررسی شد؛ سامانهٔ اصلی تغییر نکرد.</p>}{typeof job.result.snapshot==='string'&&<p className="break-all text-xs"><span>شناسهٔ نسخه: </span><bdi>{job.result.snapshot}</bdi></p>}</div>}{job.operator_reference&&<p className="mt-2 break-words text-xs">مرجع بررسی: {job.operator_reference}</p>}</article>):<p className="text-sm text-zinc-500">هنوز درخواست پشتیبان از پنل ثبت نشده است. نگهداری دوره‌ای نسخه‌ها و کارگزار باید روی سرور لینوکس تنظیم و آزمایش شوند.</p>}</div>
   <div className="flex gap-2"><button className="btn-secondary btn-sm" disabled={!cursors.length||busy} onClick={()=>setCursors(value=>value.slice(0,-1))}>جدیدتر</button><button className="btn-secondary btn-sm" disabled={!data.hasMore||busy} onClick={()=>{const last=data.jobs.at(-1);if(last)setCursors(value=>[...value,last.id]);}}>قدیمی‌تر</button></div>
  </>}
 </div>;
}
