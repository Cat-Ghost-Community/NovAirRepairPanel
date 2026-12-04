"use client";
import {useState} from 'react';
import Link from 'next/link';
import {statusFa} from '@/lib/status-fa';
import {JalaliDatePicker} from './jalali-date-picker';

export function OrderFilters({base,completed,sp,statuses}:{base:string;completed:boolean;sp:Record<string,string|undefined>;statuses:Array<{name:string}>}){
 const [from,setFrom]=useState(sp.from??''),[to,setTo]=useState(sp.to??'');
 const invalid=!!(from&&to&&from>to);
 const qc=!completed&&sp.view==='qc';
 return <form action={base} className="mt-4 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
  {qc&&<input type="hidden" name="view" value="qc"/>}
  <label className="min-w-0"><span className="label">جست‌وجوی سفارش</span><input name="q" className="input w-full" defaultValue={sp.q??''} maxLength={200} placeholder="شماره، مشتری، تلفن، دستگاه یا سریال"/></label>
  {completed?<>
   <div className="min-w-0"><label htmlFor="order-from" className="label">تحویل از تاریخ</label><JalaliDatePicker id="order-from" value={from} onChange={setFrom} clearable/><input type="hidden" name="from" value={from}/></div>
   <div className="min-w-0"><label htmlFor="order-to" className="label">تحویل تا تاریخ</label><JalaliDatePicker id="order-to" value={to} onChange={setTo} clearable/><input type="hidden" name="to" value={to}/></div>
  </>:!qc&&<label><span className="label">وضعیت پذیرش</span><select name="status" className="input" defaultValue={sp.status??''}><option value="">همهٔ وضعیت‌ها</option>{statuses.map(s=><option key={s.name} value={s.name}>{statusFa(s.name)}</option>)}</select></label>}
  <div className="flex flex-wrap items-center gap-3"><label className="inline-flex items-center gap-2 text-sm"><input type="checkbox" name="mine" value="1" defaultChecked={sp.mine==='1'}/>ارجاع‌شده به من</label><button className="btn-primary" type="submit" disabled={invalid}>اعمال فیلتر</button><Link href={qc?base+'?view=qc':base} className="text-sm text-zinc-500 underline">پاک‌کردن فیلترها</Link></div>
  {sp.delayed==='1'&&!completed&&<input type="hidden" name="delayed" value="1"/>}
  {invalid&&<p role="alert" className="text-sm text-red-600 sm:col-span-2 lg:col-span-4">تاریخ پایان نباید قبل از تاریخ شروع باشد.</p>}
 </form>;
}
