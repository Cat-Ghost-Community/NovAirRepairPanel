'use client';

import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {Icon} from '@/components/icon';
import {toFaDigits} from '@/lib/format';
import {QC_NOTE_LIMIT,QC_VALUE_LIMIT,qcAnswerError,qcNoteRequired,type QcAnswer,type QcCriterion} from '@/lib/device-qc';

const emptyAnswer:QcAnswer={checked:false,result:'',value:'',note:''};
type Props={
 ticketId:number;criteria:QcCriterion[];catalogRevision:number;busy:boolean;canQc:boolean;
 submit:(body:{result:'pass'|'fail';notes:string;catalog_revision:number;criteria:Record<string,QcAnswer>})=>Promise<unknown>;
};
export function QcInspection({ticketId,criteria,catalogRevision,busy,canQc,submit}:Props){
 const router=useRouter();
 const [answers,setAnswers]=useState<Record<string,QcAnswer>>({}),[notes,setNotes]=useState('');
 const entries=criteria.map(criterion=>{
  const answer=answers[criterion.id]??emptyAnswer;
  return {criterion,answer,complete:!qcAnswerError(criterion,answer)};
 });
 const completed=entries.filter(item=>item.complete).length,faults=entries.filter(item=>item.answer.checked&&item.answer.result==='fail').length;
 const ready=completed===criteria.length&&!!notes.trim();
 function edit(id:string,patch:Partial<QcAnswer>){
  setAnswers(previous=>({...previous,[id]:{...(previous[id]??emptyAnswer),...patch}}));
 }
 async function decide(result:'pass'|'fail'){
  if(!ready||busy||result==='pass'&&faults>0)return;
  const saved=await submit({result,notes:notes.trim(),catalog_revision:catalogRevision,criteria:answers});
  if(saved){setNotes('');setAnswers({});}
 }
 if(!canQc)return null;
 return <fieldset disabled={busy} className="min-w-0 space-y-4">
  {criteria.length>0&&<>
   <div className="rounded-xl border border-brand-200 bg-brand-50/60 p-3 dark:border-brand-800 dark:bg-brand-950/25">
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><strong>پیشرفت چک‌لیست</strong>
     <span role="status">{toFaDigits(completed)} از {toFaDigits(criteria.length)} تکمیل شده{faults>0&&<span className="ms-2 text-red-700 dark:text-red-300">· معیوب {toFaDigits(faults)}</span>}</span>
    </div>
    <progress className="mt-2 h-2 w-full accent-brand-600" aria-label="پیشرفت چک‌لیست کنترل کیفیت" value={completed} max={criteria.length}/>
   </div>
   <div className="grid gap-3 xl:grid-cols-2">{entries.map(({criterion,answer,complete})=>{
    const id=`qc-${ticketId}-${criterion.id}`,requiredNote=qcNoteRequired(criterion,answer.result);
    return <fieldset key={criterion.id} className={`min-w-0 space-y-3 rounded-xl border p-3 sm:p-4 ${answer.checked&&answer.result==='fail'?'border-red-300 dark:border-red-800':'border-zinc-200 dark:border-zinc-800'}`}>
     <legend className="max-w-full px-1 text-sm font-bold wrap-anywhere">{criterion.label}{complete&&<span className="ms-2 text-xs font-medium text-zinc-500">ثبت شده</span>}</legend>
     {criterion.instructions&&<p className="text-sm leading-6 text-zinc-600 whitespace-pre-wrap wrap-anywhere dark:text-zinc-300">{criterion.instructions}</p>}
     <label className="flex w-fit items-center gap-2 text-sm"><input type="checkbox" checked={answer.checked} onChange={event=>edit(criterion.id,{checked:event.target.checked})}/> بررسی شد</label>
     <fieldset disabled={!answer.checked} className="min-w-0 space-y-3 disabled:opacity-60">
      <div className="flex flex-wrap gap-2">
       {([['pass','سالم'],['fail','معیوب']] as const).map(([result,label])=><label key={result}
        className={`flex min-w-24 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${answer.result===result?(result==='pass'?'border-emerald-500 bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-100':'border-red-500 bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-100'):'border-zinc-200 dark:border-zinc-700'}`}>
        <input type="radio" name={id} checked={answer.result===result} onChange={()=>edit(criterion.id,{result})}/>{label}
       </label>)}
      </div>
      {criterion.kind!=='checkbox'&&<label className="block min-w-0"><span className="label">{criterion.kind==='number'?'مقدار اندازه‌گیری‌شده':'مشاهدهٔ ثبت‌شده'}</span>
       {criterion.kind==='select'?<select className="input" required value={answer.value} onChange={event=>edit(criterion.id,{value:event.target.value})}><option value="">انتخاب کنید</option>{criterion.options?.map(option=><option key={option}>{option}</option>)}</select>:
        <input className="input" required inputMode={criterion.kind==='number'?'decimal':undefined} dir={criterion.kind==='number'?'ltr':'auto'} maxLength={QC_VALUE_LIMIT} value={answer.value} onChange={event=>edit(criterion.id,{value:event.target.value})}/>}
      </label>}
      <label className="block min-w-0"><span className="label">{requiredNote?'توضیح معیار (الزامی)':'توضیح معیار (اختیاری)'}</span>
       <textarea className="input" rows={2} maxLength={QC_NOTE_LIMIT} required={requiredNote} value={answer.note} onChange={event=>edit(criterion.id,{note:event.target.value})}/>
      </label>
      {answer.result&&<p className="text-xs text-zinc-500">{qcAnswerError(criterion,answer)}</p>}
     </fieldset>
    </fieldset>;
   })}</div>
  </>}
  <div>
   <label className="label" htmlFor="qc-notes">نظر مسئول کنترل کیفیت (الزامی)</label>
   <textarea id="qc-notes" className="input min-h-20" required maxLength={10000} value={notes} onChange={event=>setNotes(event.target.value)}/>
  </div>
  {faults>0&&<p className="text-sm text-red-700 dark:text-red-300">وجود معیار معیوب فقط اجازهٔ رد پرونده را می‌دهد.</p>}
  <div className="flex flex-wrap gap-2">
   <button type="button" className="btn-primary btn-sm" disabled={!ready||faults>0} onClick={()=>void decide('pass')}>تأیید</button>
   <button type="button" className="btn-secondary btn-sm" disabled={!ready} onClick={()=>void decide('fail')}><Icon name="ban" size={14}/> رد</button>
   <button type="button" className="btn-ghost btn-sm" onClick={()=>router.refresh()}>تازه‌سازی معیارها</button>
  </div>
 </fieldset>;
}
