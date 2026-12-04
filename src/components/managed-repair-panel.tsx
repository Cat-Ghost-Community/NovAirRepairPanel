'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {MANAGED_STAGES,type ManagedStage} from '@/lib/managed-repair-shared';
import {fmtDateTime,fmtMoney,toFaDigits} from '@/lib/format';
import {usePanelLive} from './panel-live';
type Model={qcApproved:boolean;closed:boolean;mode:string;state:{stage:ManagedStage;version:number;internal_approved_at:string|null}|null;controller:boolean;technician:boolean;approver:boolean;open_timers:number;technicians:Array<{id:number;name:string}>;approvers:Array<{id:number;name:string}>;hasMoreTechnicians?:boolean;hasMoreApprovers?:boolean;hasMoreHistory?:boolean;estimate:{number:string;status:string;total:number|null}|null;approval_url:string|null;approval_issue?:string|null;history:Array<{id:number;actor_name:string|null;actor_id:number|null;recipient_name:string|null;recipient_role:string|null;action:string;to_stage:ManagedStage;note:string|null;created_at:string}>};
export function ManagedRepairPanel({ticketId}:{ticketId:number}){
 const [data,setData]=useState<Model|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[notes,setNotes]=useState({delivery:'',work:'',return:''}),[technician,setTechnician]=useState(''),[approver,setApprover]=useState(''),[pause,setPause]=useState(false);
 const lock=useRef(false),keys=useRef(new Map<string,string>()),router=useRouter();
 const load=useCallback((signal?:AbortSignal)=>fetch('/api/repairs/'+ticketId+'/handoff',{signal,cache:'no-store'}).then(async response=>{
  const result=await response.json();if(!response.ok)throw Error(result.error??'اطلاعات تحویل پرونده دریافت نشد.');if(!signal?.aborted){setData(result);setError('');}
 }).catch(cause=>{if(!signal?.aborted)setError(cause instanceof Error?cause.message:'ارتباط برقرار نشد.');}),[ticketId]);
 useEffect(()=>{const controller=new AbortController();void load(controller.signal);return()=>controller.abort();},[load]);
 usePanelLive('repairs',()=>{if(!lock.current)void load();});
 async function act(action:string){
  if(lock.current)return;lock.current=true;setBusy(true);setError('');
  const field=action==='finish_repair'?'work':['return_diagnosis','recall','reject_cost','request_revision'].includes(action)?'return':'delivery';
  const body={action,version:data?.state?.version,note:notes[field],technician_id:technician?Number(technician):undefined,approver_id:approver?Number(approver):undefined,pause_timers:pause},identity=JSON.stringify(body);let key=keys.current.get(identity);if(!key){key=crypto.randomUUID();keys.current.set(identity,key);}
  try{const response=await fetch('/api/repairs/'+ticketId+'/handoff',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},body:identity}),result=await response.json();if(!response.ok)throw Error(result.error??'تحویل پرونده انجام نشد.');keys.current.delete(identity);setNotes(previous=>previous[field]===notes[field]?{...previous,[field]:''}:previous);setPause(false);await load();router.refresh();}
  catch(cause){setError(cause instanceof Error?cause.message:'ارتباط برقرار نشد؛ دوباره تلاش کنید.');}finally{lock.current=false;setBusy(false);}
 }
 if(!data)return error?<section role="alert" className="card card-pad"><p>{error}</p><button className="btn-secondary mt-2" onClick={()=>void load()}>دریافت دوباره</button></section>:<p role="status" className="p-3 text-sm text-zinc-500">دریافت گردش تحویل پرونده…</p>;
 if(data.mode!=='managed'&&!data.state)return null;
 const stage=data.state?.stage;
 const noteFields=[
  {key:'delivery',label:'شرح تحویل',show:data.controller||data.technician&&stage==='diagnosis'||data.approver&&stage==='owner_review'},
  {key:'work',label:'کار انجام‌شده',show:data.technician&&stage==='repair'},
  {key:'return',label:'دلیل بازگشت',show:data.controller&&['manager_review','approved_queue','owner_review','customer_approval'].includes(stage??'')||data.approver&&stage==='owner_review'||data.technician&&stage==='repair'},
 ] as const;
 return <section className="card card-pad space-y-4" aria-label="گردش ارجاع و تأیید تعمیر"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">مسئولیت و تحویل پرونده</h2><button className="btn-ghost btn-sm" disabled={busy} onClick={()=>void load()}>تازه‌سازی مرحله</button></div>
  {data.closed&&<p className="text-sm text-zinc-500">این پرونده بسته است؛ آخرین مرحله و سابقه برای بررسی حفظ شده‌اند.</p>}{stage?<p className="rounded-lg border border-brand-200 p-3 text-sm dark:border-brand-800">مرحلهٔ فعلی: <strong>{MANAGED_STAGES[stage]}</strong></p>:<p className="text-sm leading-7 text-zinc-500">این پرونده پیش از مسیر جدید ثبت شده است. مدیر تعمیرات باید پس از بررسی وضعیت و سوابق، آن را صریحاً وارد مسیر جدید کند؛ تأییدهای گذشته حدس زده نمی‌شوند.</p>}
  {data.estimate&&<p className="text-sm">برآورد: <bdi dir="ltr">{data.estimate.number}</bdi> · {data.estimate.total==null?'مبلغ مخفی':fmtMoney(data.estimate.total)}</p>}
  {data.approval_issue&&<p role="alert" className="text-sm text-amber-700 dark:text-amber-300">{data.approval_issue}</p>}
  {(data.hasMoreTechnicians||data.hasMoreApprovers)&&<p role="status" className="text-sm text-amber-700 dark:text-amber-300">فهرست انتخاب به ۵۰۰ نفر محدود شده است. برای جست‌وجوی کارکنان بیشتر از کارتابل ارجاع استفاده کنید.</p>}
  {stage==='diagnosis'&&data.technician&&<p className="text-sm leading-7 text-zinc-500">عیب‌یابی و اقلام برآورد را در بخش‌های پرونده ثبت و پیش‌نویس برآورد بسازید؛ سپس پرونده را به مدیر تعمیرات تحویل دهید. قطعات در این مرحله از موجودی کسر نمی‌شوند.</p>}
  {stage==='customer_approval'&&<p className="text-sm leading-7">هزینه در داخل شرکت تأیید شده است. تا ثبت امضای مشتری، تعمیر و ارجاع برای انجام کار قفل است.</p>}
  {stage==='manager_review'&&data.controller&&<p className="text-sm leading-7 text-zinc-500">برای ادامهٔ برآورد، آن را به مسئول تأیید بفرستید. برای اصلاح یا تغییر تعمیرکار عیب‌یابی، ابتدا بازگشت برای اصلاح را ثبت کنید.</p>}
  {data.approval_url&&<div className="space-y-2"><label className="block"><span className="label">پیوند خصوصی تأیید مشتری؛ فقط برای خود مشتری ارسال شود</span><input className="input" dir="ltr" readOnly value={data.approval_url} onFocus={event=>event.target.select()}/></label><a className="btn-secondary btn-sm" href={data.approval_url} target="_blank" rel="noreferrer">باز کردن صفحهٔ تأیید مشتری</a></div>}
  {!data.closed&&noteFields.filter(field=>field.show).map(field=><div key={field.key}>
    <label className="label" htmlFor={`handoff-${ticketId}-${field.key}`}>{field.label}</label>
    <textarea id={`handoff-${ticketId}-${field.key}`} className="input min-h-20" dir="auto" maxLength={2000}
      value={notes[field.key]} onChange={event=>setNotes(previous=>({...previous,[field.key]:event.target.value}))}/>
  </div>)}
  <fieldset disabled={busy||data.closed} className="space-y-3">
   {data.controller&&['general','approved_queue','diagnosis','repair'].includes(stage??'')&&<div className="flex flex-wrap items-end gap-3"><label className="min-w-48 flex-1"><span className="label">تعمیرکار مسئول</span><select className="input" aria-label="تعمیرکار مسئول" value={technician} onChange={event=>setTechnician(event.target.value)}><option value="">انتخاب تعمیرکار همین شعبه…</option>{data.technicians.map(user=><option key={user.id} value={user.id}>{user.name}</option>)}</select></label><button className="btn-primary" disabled={!technician} onClick={()=>void act('assign')}>{stage==='approved_queue'?'ارجاع برای انجام تعمیر':'ثبت ارجاع تعمیرکار'}</button></div>}
   {data.controller&&stage==='manager_review'&&<label className="block"><span className="label">مسئول مستقل تأیید هزینه</span><select className="input" aria-label="مسئول مستقل تأیید هزینه" value={approver} onChange={event=>setApprover(event.target.value)}><option value="">انتخاب مالک یا تأییدکنندهٔ مجاز…</option>{data.approvers.map(user=><option key={user.id} value={user.id}>{user.name}</option>)}</select></label>}
   {data.open_timers>0&&<label className="flex items-start gap-3 text-sm"><input className="mt-1" type="checkbox" checked={pause} onChange={event=>setPause(event.target.checked)}/><span>توقف {toFaDigits(data.open_timers)} زمان‌سنج باز و تحویل کار را تأیید می‌کنم؛ مدت کار در سابقه ثبت می‌شود.</span></label>}
   <div className="flex flex-wrap gap-2">
    {!stage&&data.controller&&<button className="btn-primary" disabled={notes.delivery.trim().length<5} onClick={()=>void act('adopt')}>ورود کنترل‌شده به مسیر جدید</button>}
    {stage==='diagnosis'&&data.technician&&<button className="btn-primary" onClick={()=>void act('submit_estimate')}>برآورد آماده است؛ تحویل به مدیر تعمیرات</button>}
    {stage==='manager_review'&&data.controller&&<button className="btn-primary" disabled={!approver} onClick={()=>void act('forward')}>ارجاع برای تأیید هزینه</button>}
    {data.controller&&['owner_review','customer_approval'].includes(stage??'')&&<button className="btn-secondary" disabled={notes.return.trim().length<5} onClick={()=>void act('recall')}>بازپس‌گیری بررسی برای اصلاح / تغییر تأییدکننده</button>}
    {data.controller&&['manager_review','approved_queue'].includes(stage??'')&&<button className="btn-secondary" disabled={notes.return.trim().length<5} onClick={()=>void act('return_diagnosis')}>بازگشت برای اصلاح برآورد</button>}
    {stage==='owner_review'&&data.approver&&<><button className="btn-primary" onClick={()=>void act('approve_cost')}>تأیید داخلی و فعال‌سازی تأیید مشتری</button><button className="btn-secondary" disabled={notes.return.trim().length<5} onClick={()=>void act('reject_cost')}>رد هزینه و بازگشت به مدیر تعمیرات</button></>}
    {stage==='repair'&&data.technician&&<>
      {'qcApproved' in data&&data.qcApproved?<button className="btn-primary" disabled={notes.work.trim().length<5} onClick={()=>void act('finish_repair')}>تعمیر تمام شد؛ تحویل به پذیرش</button>:<p className="text-sm text-zinc-500">تحویل به پذیرش پس از تأیید کنترل کیفیت فعال می‌شود.</p>}
      <button className="btn-secondary" disabled={notes.return.trim().length<5} onClick={()=>void act('request_revision')}>درخواست بازبینی هزینه / کار اضافی</button>
    </>}
   </div>
  </fieldset>
  {stage==='reception'&&<p className="text-sm text-emerald-700 dark:text-emerald-400">دستگاه به صف پذیرش برای تحویل مشتری برگشته است. امضای دریافت دستگاه از صفحهٔ پیگیری ثبت می‌شود.</p>}
  {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
  <details className="border-t pt-3 text-sm"><summary className="cursor-pointer font-medium">سابقهٔ تحویل‌ها و بررسی‌ها</summary><ol className="mt-3 space-y-3">{data.history.map(item=><li key={item.id} className="border-r-2 border-zinc-200 pr-3 dark:border-zinc-700"><p>{MANAGED_STAGES[item.to_stage]} · ثبت‌کننده: {item.actor_name??(item.actor_id?'کاربر '+toFaDigits(item.actor_id):'مشتری / سیستم')}</p>{item.recipient_name&&<p className="text-xs text-zinc-500">گیرنده: {item.recipient_name}</p>}<p className="text-xs text-zinc-500">{fmtDateTime(item.created_at)}</p>{item.note&&<p className="whitespace-pre-wrap break-words text-xs leading-6">{item.note}</p>}</li>)}</ol>{data.history.length===50&&<p className="mt-2 text-xs text-zinc-500">۵۰ رویداد اخیر؛ سوابق کامل در پایگاه داده حفظ شده‌اند.</p>}</details>
 </section>;
}
