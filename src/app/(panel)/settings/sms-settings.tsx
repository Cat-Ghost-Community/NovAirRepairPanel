'use client';

import Link from 'next/link';
import {useRef,useState} from 'react';
import {useToast} from '@/components/ui';
import {postFinancial} from '@/lib/financial-client';
import {fmtDateTime} from '@/lib/format';
import type {SmsAccountStatus} from '@/lib/sms-shared';

export function SmsSettings({values,keyConfigured,canEdit}:{values:Record<string,string>;keyConfigured:boolean;canEdit:boolean}){
 const [saved,setSaved]=useState({
  sms_provider:values.sms_provider||'none',
  sms_sender:values.sms_sender||'',
  sms_webhook_url:values.sms_webhook_url||'',
  sms_auto_send:values.sms_auto_send==='1'?'1':'0',
 });
 const [form,setForm]=useState(saved),[key,setKey]=useState(''),[hasKey,setHasKey]=useState(keyConfigured);
 const [busy,setBusy]=useState(false),[report,setReport]=useState<SmsAccountStatus|null>(null),[error,setError]=useState('');
 const lock=useRef(false),toast=useToast();
 const dirty=Boolean(key)||Object.keys(form).some(name=>form[name as keyof typeof form]!==saved[name as keyof typeof saved]);
 function update(name:keyof typeof form,value:string){setForm(current=>({...current,[name]:value}));setError('');setReport(null);}
 async function save(){
  if(lock.current)return;
  lock.current=true;setBusy(true);setError('');setReport(null);
  try{
   const next={...form,sms_sender:form.sms_sender.trim(),sms_webhook_url:form.sms_webhook_url.trim()};
   await postFinancial('/api/settings',{values:{...next,sms_api_key:key}},'POST',{persistIdentity:false});
   setForm(next);setSaved(next);if(key.trim())setHasKey(true);setKey('');toast('تنظیمات پیامک ذخیره شد');
  }catch(cause){setError(cause instanceof Error?cause.message:'ارتباط برقرار نشد.');}
  finally{lock.current=false;setBusy(false);}
 }
 async function check(){
  if(lock.current||dirty)return;
  lock.current=true;setBusy(true);setError('');setReport(null);
  try{
   const response=await fetch('/api/sms/account',{cache:'no-store'}),result=await response.json();
   if(!response.ok)throw Error(result.error??'درگاه در دسترس نیست.');
   setReport(result);
  }catch(cause){setError(cause instanceof Error?cause.message:'ارتباط برقرار نشد.');}
  finally{lock.current=false;setBusy(false);}
 }
 return <form className="space-y-4" onSubmit={event=>{event.preventDefault();void save();}}>
  <fieldset disabled={!canEdit||busy} className="min-w-0 space-y-4">
   <div className="grid gap-3 sm:grid-cols-2">
    <label className="min-w-0"><span className="label">درگاه پیامک</span><select aria-label="درگاه پیامک" className="input" value={form.sms_provider} onChange={event=>update('sms_provider',event.target.value)}>
     <option value="none">غیرفعال</option><option value="smsir">sms.ir</option><option value="kavenegar">کاوه‌نگار</option><option value="melipayamak">ملی‌پیامک</option><option value="ghasedak">قاصدک</option><option value="custom">وب‌هوک سفارشی</option>
    </select></label>
    <label className="min-w-0"><span className="label">شماره خط ارسال</span><input aria-label="شماره خط ارسال" className="input" dir="ltr" value={form.sms_sender} onChange={event=>update('sms_sender',event.target.value)}/></label>
   </div>
   <label className="block"><span className="label">کلید API پیامک</span><input className="input" type="password" autoComplete="new-password" value={key} onChange={event=>{setKey(event.target.value);setReport(null);setError('');}} placeholder={hasKey?'کلید ثبت شده؛ برای حفظ آن خالی بگذارید':'کلید خصوصی حساب درگاه'}/></label>
   {form.sms_provider==='custom'&&<label className="block"><span className="label">نشانی وب‌هوک مجاز</span><input className="input" type="url" value={form.sms_webhook_url} onChange={event=>update('sms_webhook_url',event.target.value)}/></label>}
   <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1" checked={form.sms_auto_send==='1'} onChange={event=>update('sms_auto_send',event.target.checked?'1':'0')}/><span>ارسال خودکار صف پیامک فعال باشد</span></label>
   <p className="text-xs leading-6 text-zinc-500">فعال‌سازی ارسال خودکار، پیام‌های موجود در صف را هم پردازش می‌کند. ابتدا تغییرات را ذخیره و اعتبار و خط ارسال را بررسی کنید.</p>
   <div className="flex flex-wrap gap-2">
    <button className="btn-primary">ذخیره تنظیمات پیامک</button>
    {form.sms_provider==='smsir'&&<button type="button" className="btn-secondary" disabled={dirty} onClick={()=>void check()}>بررسی اعتبار و خطوط sms.ir</button>}
   </div>
  </fieldset>
  {error&&<p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
  {report&&<div role="status" className="min-w-0 space-y-1 rounded-lg border p-3 text-sm">
   <p className="font-semibold">اتصال و کلید API تأیید شد</p>
   <p>اعتبار گزارش‌شده: {report.credit.toLocaleString('fa-IR')}</p>
   {report.credit===0&&<p className="text-amber-700 dark:text-amber-300">اعتبار حساب برای ارسال کافی نیست.</p>}
   <p className="wrap-anywhere">خطوط مجاز: {report.lines.length?report.lines.map(line=><bdi key={line} className="me-2" dir="ltr">{line}</bdi>):'خط ارسال فعال یافت نشد.'}</p>
   <p>{report.senderReady?'خط انتخابی برای ارسال متنی در فهرست مجاز است.':'برای ارسال متنی، یکی از خطوط مجاز را ذخیره کنید. ارسال قالب تأیید از شناسهٔ قالب استفاده می‌کند.'}</p>
   <p>ارسال خودکار صف: {report.automatic?'فعال':'غیرفعال'} · {fmtDateTime(report.checkedAt)}</p>
  </div>}
  <p className="text-xs leading-6 text-zinc-500">این بررسی پیام ارسال نمی‌کند. برای آزمون کامل، در مرکز ارتباطات به شمارهٔ آزمایشی خود پیام بفرستید و وضعیت تحویل را در صف بررسی کنید.</p>
  <Link className="btn-secondary btn-sm" href="/communication">قالب‌ها، رویدادها و صف پیامک</Link>
 </form>;
}
