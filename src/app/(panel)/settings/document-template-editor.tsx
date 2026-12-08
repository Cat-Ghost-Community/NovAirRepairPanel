"use client";

import {documentTemplate,orderedDocumentBlocks,orderedDocumentFields,type DocumentTemplate} from '@/lib/document-template';
import type {PrintDocument} from '@/lib/print-settings';

export function DocumentTemplateEditor({kind,value,onChange}:{kind:PrintDocument;value:string;onChange:(value:string)=>void}){
 const template=documentTemplate(value,kind),blocks=orderedDocumentBlocks(kind,template),fields=orderedDocumentFields(kind,template);
 const update=(patch:Partial<DocumentTemplate>)=>onChange(JSON.stringify({...template,...patch}));
 return <fieldset className="min-w-0 space-y-4 rounded-xl border border-zinc-200 p-3 sm:p-4 dark:border-zinc-700">
  <legend className="px-2 font-semibold">چیدمان سند</legend>
  <div className="grid gap-3 sm:grid-cols-2">
   <label className="min-w-0"><span className="label">طرح سند</span>
    <select className="input" aria-label="طرح سند" value={template.variant} onChange={event=>update({variant:event.target.value as DocumentTemplate['variant']})}>
     <option value="corporate">سازمانی</option><option value="classic">رسمی کلاسیک</option><option value="minimal">مینیمال</option>
    </select>
   </label>
   <label className="min-w-0"><span className="label">ظاهر جدول‌ها</span>
    <select className="input" aria-label="ظاهر جدول‌ها" value={template.table} onChange={event=>update({table:event.target.value as DocumentTemplate['table']})}>
     <option value="banded">ردیف‌های یکی‌درمیان</option><option value="grid">خط‌کشی کامل</option><option value="ruled">خطوط افقی</option>
    </select>
   </label>
   <label className="min-w-0"><span className="label">متن واترمارک</span>
    <input className="input" value={template.watermark} maxLength={80} onChange={event=>update({watermark:event.target.value})}/>
   </label>
   {kind!=='labels'&&<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={template.pageNumbers} onChange={event=>update({pageNumbers:event.target.checked})}/>شماره‌گذاری صفحات</label>}
  </div>
  <p className="text-sm leading-6 text-zinc-500">بخش‌ها را جابه‌جا کنید یا برای آن‌ها عنوان بنویسید. بخش‌های الزامی و امضای ثبت‌شده در چاپ باقی می‌مانند.</p>
  <Arrangement entries={blocks} hidden={template.hidden} titles={template.titles}
   onOrder={order=>update({order})} onHidden={hidden=>update({hidden})} onTitles={titles=>update({titles})}/>
  {fields.length>0&&<details className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-700">
   <summary className="cursor-pointer text-sm font-semibold">ستون‌ها و فیلدهای جزئیات</summary>
   <Arrangement entries={fields} hidden={template.hiddenFields} titles={template.fieldTitles}
    onOrder={fieldOrder=>update({fieldOrder})} onHidden={hiddenFields=>update({hiddenFields})} onTitles={fieldTitles=>update({fieldTitles})}/>
  </details>}
  <label className="block"><span className="label">متن سفارشی سند</span>
   <textarea className="input min-h-20" maxLength={1200} value={template.customText} onChange={event=>update({customText:event.target.value})}/>
  </label>
  {blocks.some(block=>block.id==='terms')&&<label className="block"><span className="label">متن شرایط اختصاصی</span>
   <textarea className="input min-h-20" maxLength={1500} placeholder="خالی بگذارید تا متن پیش‌فرض چاپ شود." value={template.terms} onChange={event=>update({terms:event.target.value})}/>
  </label>}
 </fieldset>;
}

function Arrangement<Id extends string>({entries,hidden,titles,onOrder,onHidden,onTitles}:{
 entries:{id:Id;label:string;required:boolean}[];
 hidden:Id[];
 titles:Partial<Record<Id,string>>;
 onOrder:(ids:Id[])=>void;
 onHidden:(ids:Id[])=>void;
 onTitles:(titles:Partial<Record<Id,string>>)=>void;
}){
 function move(index:number,step:number){
  const order=entries.map(entry=>entry.id);
  const position=index+step;
  if(position<0||position>=order.length)return;
  [order[index],order[position]]=[order[position],order[index]];
  onOrder(order);
 }
 return <ol className="divide-y divide-zinc-200 dark:divide-zinc-700">
  {entries.map((entry,index)=><li className="grid min-w-0 gap-2 py-2 sm:grid-cols-[minmax(8rem,1fr)_minmax(8rem,1.3fr)_auto] sm:items-center" key={entry.id}>
   {entry.required?<span className="text-sm font-medium">{entry.label} <span className="text-xs text-zinc-500">· الزامی</span></span>:
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!hidden.includes(entry.id)}
     onChange={()=>onHidden(hidden.includes(entry.id)?hidden.filter(id=>id!==entry.id):[...hidden,entry.id])}/>{entry.label}</label>}
   <input className="input" aria-label={'عنوان '+entry.label} placeholder={entry.label} maxLength={100}
    value={titles[entry.id]??''} onChange={event=>onTitles({...titles,[entry.id]:event.target.value})}/>
   <div className="flex flex-wrap gap-1">
    <button type="button" className="btn-secondary btn-sm" aria-label={'بالا بردن '+entry.label} disabled={index===0} onClick={()=>move(index,-1)}>↑</button>
    <button type="button" className="btn-secondary btn-sm" aria-label={'پایین بردن '+entry.label} disabled={index===entries.length-1} onClick={()=>move(index,1)}>↓</button>
   </div>
  </li>)}
 </ol>;
}
