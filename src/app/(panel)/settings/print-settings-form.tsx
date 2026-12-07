'use client';
import {useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {useToast} from '@/components/ui';
import {postFinancial} from '@/lib/financial-client';
import {DocumentBrand,DocumentFooter} from '@/components/document-print';
import {parsePrintSettings,PRINT_DOCUMENTS,printProfile,printSettingError,readPrintProfiles,type PrintDocument,type PrintOverrides,type PrintSettingKey} from '@/lib/print-settings';

const selects:Partial<Record<PrintSettingKey,Array<[string,string]>>>= {
 print_paper:[['a4','A4'],['a5','A5']],print_receipt_paper:[['a5','A5'],['a4','A4'],['roll','رول ۸۰ میلی‌متر']],
 print_density:[['standard','معمولی'],['compact','فشرده']],print_header_align:[['right','راست‌چین'],['center','وسط‌چین']],print_show_signature:[['1','نمایش'],['0','مخفی']],print_orientation:[['portrait','عمودی'],['landscape','افقی']],
};
const fields:Array<[keyof PrintOverrides,string]>=[['print_paper','کاغذ فاکتور، برآورد و صورت‌حساب'],['print_receipt_paper','کاغذ پیش‌فرض رسید پذیرش'],['print_orientation','جهت کاغذ'],['print_font_size','اندازهٔ قلم چاپ (۹ تا ۱۴ پوینت)'],['print_margin','حاشیهٔ کاغذ (۵ تا ۲۰ میلی‌متر)'],['print_density','فاصلهٔ ردیف‌ها'],['print_accent','رنگ سربرگ'],['print_header_align','چینش سربرگ'],['print_show_signature','محل امضای دستی و مهر'],['print_brand','نام نمایشی روی اسناد'],['print_registration','شناسهٔ ثبت یا اطلاعات حقوقی'],['business_phone','تلفن روی اسناد'],['business_address','نشانی روی اسناد'],['print_footer','متن پایانی روی اسناد']];
export function PrintSettingsForm({values,name}:{values:Record<string,string>;name:string}){
 const [form,setForm]=useState(()=>parsePrintSettings(values)),[profiles,setProfiles]=useState(()=>readPrintProfiles(form.print_profiles)??{}),[document,setDocument]=useState<PrintDocument|''>(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const lock=useRef(false),router=useRouter(),toast=useToast();
 const profilesJson=JSON.stringify(profiles),active=document?{...printProfile({...form,print_profiles:'{}'},document),...profiles[document]}:form;
 const errors=Object.fromEntries(fields.map(([key])=>[key,printSettingError(key,active[key])]));
 const profileError=printSettingError('print_profiles',profilesJson);
 const invalid=Object.values(errors).some(Boolean)||!!profileError,preview=parsePrintSettings(active);
 const visibleFields=fields.filter(([key])=>!document||(['receipt','group-receipt'].includes(document)?key!=='print_paper':key!=='print_receipt_paper'));
 function update(key:keyof PrintOverrides,value:string){
  if(document)setProfiles(previous=>({...previous,[document]:{...previous[document],[key]:value}}));
  else setForm(previous=>({...previous,[key]:value}));
 }
 function resetProfile(){
  if(!document)return;
  setProfiles(previous=>{const next={...previous};delete next[document];return next;});
 }
 async function save(event:React.FormEvent){
  event.preventDefault();if(lock.current||invalid)return;lock.current=true;setBusy(true);setError('');
  try{
   await postFinancial('/api/settings',{values:{...form,print_profiles:profilesJson},expected_print_profiles:form.print_profiles});
   setForm(current=>({...current,print_profiles:profilesJson}));toast('تنظیمات چاپ ذخیره شد.');router.refresh();
  }catch(cause){setError(cause instanceof Error?cause.message:'ارتباط برقرار نشد؛ دوباره تلاش کنید.');}finally{lock.current=false;setBusy(false);}
 }
 return <form onSubmit={event=>void save(event)} className="space-y-5 px-4 py-4 sm:px-5"><p className="text-sm leading-7 text-zinc-500">تنظیمات ظاهر هنگام چاپ اعمال می‌شوند؛ مبلغ، شماره و سوابق مالی اسناد تغییر نمی‌کنند. تصویر امضای ثبت‌شده همیشه حفظ و نمایش داده می‌شود. برای PDF، در پنجرهٔ چاپ «Save as PDF» را انتخاب و سربرگ و پابرگ مرورگر را خاموش کنید.</p>
  <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
   <label className="min-w-0"><span className="label">پروفایل چاپ</span>
    <select aria-label="پروفایل چاپ" className="input" value={document} disabled={busy} onChange={event=>setDocument(event.target.value as PrintDocument|'')}>
     <option value="">پیش‌فرض شرکت</option>{Object.entries(PRINT_DOCUMENTS).map(([key,title])=><option key={key} value={key}>{title}</option>)}
    </select>
   </label>
   {document&&<button type="button" className="btn-secondary" disabled={busy||!profiles[document]} onClick={resetProfile}>بازگشت به پیش‌فرض شرکت</button>}
  </div>
  {document&&<p className="text-xs text-zinc-500">فقط فیلدهای تغییرکرده برای این سند جداگانه ذخیره می‌شوند.</p>}
  <fieldset disabled={busy} className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">{visibleFields.map(([key,label])=><label key={key} className={['business_address','print_footer'].includes(key)?'min-w-0 sm:col-span-2':'min-w-0'}><span className="label">{label}</span>
   {selects[key]?<select aria-label={label} className="input" value={active[key]} onChange={event=>update(key,event.target.value)}>{selects[key]?.map(([value,text])=><option key={value} value={value}>{text}</option>)}</select>:
    ['business_address','print_footer'].includes(key)?<textarea aria-label={label} className="input min-h-20" maxLength={600} value={active[key]} onChange={event=>update(key,event.target.value)}/>:
    <input aria-label={label} className={key==='print_accent'?'input h-10':'input'} type={key==='print_accent'?'color':['print_font_size','print_margin'].includes(key)?'number':'text'} min={key==='print_font_size'?9:5} max={key==='print_font_size'?14:20} step={1} maxLength={key==='business_phone'?80:160} dir={key==='print_brand'||key==='print_registration'?'auto':'ltr'} value={active[key]} aria-invalid={!!errors[key]} onChange={event=>update(key,event.target.value)}/>}
   {errors[key]&&<span className="mt-1 block text-xs text-red-600" role="alert">{errors[key]}</span>}
  </label>)}</fieldset>
  <p className="text-xs leading-6 text-zinc-500">در رسید رول ۸۰ میلی‌متری، قلم ۱۰ پوینت و حاشیهٔ ۳ میلی‌متر برای حفظ فضای مفید و خوانایی ثابت است.</p>
  <section aria-label="پیش‌نمایش نمونهٔ سند" className="document-sheet rounded-lg border border-zinc-200 bg-white p-3 wrap-anywhere text-zinc-900 sm:p-5" style={{fontSize:Number(preview.print_font_size)+'pt','--document-header-align':preview.print_header_align} as React.CSSProperties}>
   <p className="mb-4 text-xs text-zinc-500">پیش‌نمایش نمونه؛ سند مالی نیست. صفحه‌بندی نهایی در پیش‌نمایش چاپ دیده می‌شود.</p>
   <div style={{color:preview.print_accent}}><DocumentBrand name={name||'نام کسب‌وکار'} settings={preview}/></div><div className="my-3 border-t" style={{borderColor:preview.print_accent}}/>
   <div className="flex flex-wrap justify-between gap-3" style={{paddingBlock:preview.print_density==='compact'?'1.5mm':'2.5mm'}}><span>خدمات تعمیر — شرح عملیات</span><span>مبلغ طبق فاکتور</span></div>
   {preview.print_show_signature==='1'&&<div className="mt-6 flex flex-wrap justify-between gap-3 text-sm"><span>امضای مشتری</span><span>مهر و امضای تعمیرگاه</span></div>}<DocumentFooter settings={preview}/>
  </section>
  {(error||profileError)&&<p role="alert" className="text-sm text-red-600">{error||profileError}</p>}
  <button className="btn-primary" type="submit" disabled={busy||invalid}>{busy?'در حال ذخیره…':'ذخیره تنظیمات چاپ'}</button>
 </form>;
}
