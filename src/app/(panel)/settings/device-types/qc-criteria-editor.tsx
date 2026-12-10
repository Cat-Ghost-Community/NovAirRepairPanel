'use client';

import {Icon} from '@/components/icon';
import {MAX_QC_CRITERIA,QC_KINDS,QC_NOTE_RULES,type QcCriterion} from '@/lib/device-qc';

export function QcCriteriaEditor({label,criteria,onChange}:{label:string;criteria:QcCriterion[];onChange:(items:QcCriterion[])=>void}){
 const update=(id:string,patch:Partial<QcCriterion>)=>onChange(criteria.map(item=>item.id===id?{...item,...patch}:item));
 const move=(index:number,offset:number)=>{
  const next=criteria.slice(),target=index+offset;
  [next[index],next[target]]=[next[target],next[index]];
  onChange(next);
 };
 return <div className="space-y-4">
  <div className="flex flex-wrap items-start justify-between gap-3">
   <div><h2 className="font-semibold">معیارهای کنترل کیفیت {label}</h2>
    <p className="mt-1 text-sm leading-6 text-zinc-500">بازرس برای هر معیار، انجام بررسی و نتیجه را ثبت می‌کند. ترتیب این فهرست در پرونده اعمال می‌شود.</p></div>
   <button type="button" className="btn-secondary" disabled={criteria.length>=MAX_QC_CRITERIA} onClick={()=>
    onChange([...criteria,{id:'qc_'+crypto.randomUUID().replaceAll('-',''),label:'',instructions:'',kind:'checkbox',noteRule:'fault'}])}>
    <Icon name="plus" size={16}/> افزودن معیار
   </button>
  </div>
  {criteria.length===0&&<p className="rounded-xl border border-dashed border-zinc-300 p-4 text-sm text-zinc-500 dark:border-zinc-700">برای این نوع دستگاه هنوز معیاری تعریف نشده است.</p>}
  <ol className="space-y-3">
   {criteria.map((criterion,index)=><li className="min-w-0 space-y-3 rounded-xl border border-zinc-200 p-3 sm:p-4 dark:border-zinc-800" key={criterion.id}>
    <div className="flex flex-wrap items-center justify-between gap-2">
     <span className="min-w-0 font-semibold wrap-anywhere">{criterion.label.trim()||'معیار جدید'}</span>
     <div className="flex flex-wrap gap-1">
      <button type="button" className="btn-ghost btn-sm" aria-label="انتقال معیار به بالا" disabled={index===0} onClick={()=>move(index,-1)}>↑</button>
      <button type="button" className="btn-ghost btn-sm" aria-label="انتقال معیار به پایین" disabled={index===criteria.length-1} onClick={()=>move(index,1)}>↓</button>
      <button type="button" className="btn-ghost btn-sm text-red-600" onClick={()=>onChange(criteria.filter(item=>item.id!==criterion.id))}>حذف معیار</button>
     </div>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
     <label className="min-w-0"><span className="label">عنوان معیار</span><input className="input" placeholder="مثلاً درگاه USB" maxLength={80} required value={criterion.label} onChange={event=>update(criterion.id,{label:event.target.value})}/></label>
     <label className="min-w-0"><span className="label">نوع ورودی معیار</span><select className="input" value={criterion.kind} onChange={event=>update(criterion.id,{kind:event.target.value as QcCriterion['kind']})}>{Object.entries(QC_KINDS).map(([id,title])=><option key={id} value={id}>{title}</option>)}</select></label>
     <label className="min-w-0"><span className="label">الزام توضیح بازرس</span><select className="input" value={criterion.noteRule} onChange={event=>update(criterion.id,{noteRule:event.target.value as QcCriterion['noteRule']})}>{Object.entries(QC_NOTE_RULES).map(([id,title])=><option key={id} value={id}>{title}</option>)}</select></label>
     <label className="min-w-0"><span className="label">راهنمای انجام بررسی</span><textarea rows={2} className="input" maxLength={300} value={criterion.instructions} onChange={event=>update(criterion.id,{instructions:event.target.value})}/></label>
     {criterion.kind==='select'&&<label className="min-w-0 sm:col-span-2"><span className="label">گزینه‌های معیار، هر گزینه در یک خط</span><textarea rows={3} className="input" maxLength={1620} value={(criterion.options??[]).join('\n')} onChange={event=>update(criterion.id,{options:event.target.value.split('\n')})}/></label>}
    </div>
   </li>)}
  </ol>
 </div>;
}
