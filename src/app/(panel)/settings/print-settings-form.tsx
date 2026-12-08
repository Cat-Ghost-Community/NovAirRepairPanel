'use client';
import {useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {useToast} from '@/components/ui';
import {postFinancial} from '@/lib/financial-client';
import {DocumentBrand,DocumentSections} from '@/components/document-print';
import {parsePrintSettings,PRINT_DOCUMENTS,PRINT_LOGO_LIMIT,PRINT_NUMERIC_RANGES,printProfile,printSettingError,readPrintProfiles,type PrintDocument,type PrintOverrides,type PrintSettingKey} from '@/lib/print-settings';
import {DocumentTemplateEditor} from './document-template-editor';
import {documentTemplate,orderedDocumentFields} from '@/lib/document-template';

const selects:Partial<Record<PrintSettingKey,Array<[string,string]>>>= {
 print_paper:[['a4','A4'],['a5','A5'],['a3','A3'],['letter','Letter'],['legal','Legal'],['custom','ابعاد سفارشی']],print_receipt_paper:[['a5','A5'],['a4','A4'],['roll','رول ۸۰ میلی‌متر'],['custom','ابعاد سفارشی']],
 print_density:[['standard','معمولی'],['compact','فشرده']],print_header_align:[['right','راست‌چین'],['center','وسط‌چین'],['left','چپ‌چین']],print_show_signature:[['1','نمایش'],['0','مخفی']],print_orientation:[['portrait','عمودی'],['landscape','افقی']],print_show_logo:[['1','نمایش'],['0','مخفی']],
};
const fields:Array<[keyof PrintOverrides,string]>=[['print_paper','کاغذ فاکتور، برآورد و صورت‌حساب'],['print_receipt_paper','کاغذ پیش‌فرض رسید پذیرش'],['print_orientation','جهت کاغذ'],['print_font_size','اندازهٔ قلم چاپ (۹ تا ۱۴ پوینت)'],['print_margin','حاشیهٔ کاغذ (۵ تا ۲۰ میلی‌متر)'],['print_density','فاصلهٔ ردیف‌ها'],['print_accent','رنگ سربرگ'],['print_header_align','چینش سربرگ'],['print_show_signature','محل امضای دستی و مهر'],['print_brand','نام نمایشی روی اسناد'],['print_registration','شناسهٔ ثبت یا اطلاعات حقوقی'],['print_show_logo','نمایش نشان شرکت'],['print_logo_width','پهنای نشان شرکت (میلی‌متر)'],['business_phone','تلفن روی اسناد'],['business_address','نشانی روی اسناد'],['print_footer','متن پایانی روی اسناد']];
const pageFields:Array<[keyof PrintOverrides,string]>=[
 ['print_page_width','عرض کاغذ سفارشی (میلی‌متر)'],['print_page_height','ارتفاع کاغذ سفارشی (میلی‌متر)'],
 ['print_margin_top','حاشیهٔ بالا'],['print_margin_right','حاشیهٔ راست'],['print_margin_bottom','حاشیهٔ پایین'],['print_margin_left','حاشیهٔ چپ'],
];
export function PrintSettingsForm({values,name}:{values:Record<string,string>;name:string}){
 const [form,setForm]=useState(()=>parsePrintSettings(values)),[profiles,setProfiles]=useState(()=>readPrintProfiles(form.print_profiles)??{}),[document,setDocument]=useState<PrintDocument|''>(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const lock=useRef(false),logoRead=useRef(0),router=useRouter(),toast=useToast();
 const [readingLogo,setReadingLogo]=useState(false);
 const profilesJson=JSON.stringify(profiles),active=document?{...printProfile({...form,print_profiles:'{}'},document),...profiles[document]}:form;
 const errors=Object.fromEntries([...fields,...pageFields].map(([key])=>[key,printSettingError(key,active[key])]));
 const profileError=printSettingError('print_profiles',profilesJson);
 const invalid=Object.values(errors).some(Boolean)||!!profileError,preview=parsePrintSettings(active);
 const sampleKind=document||'invoice',sampleFields=orderedDocumentFields(sampleKind,documentTemplate(preview.print_template,sampleKind)).filter(field=>!field.hidden);
 const visibleFields=fields.filter(([key])=>!document||(['receipt','group-receipt'].includes(document)?key!=='print_paper':key!=='print_receipt_paper'));
 function update(key:keyof PrintOverrides,value:string){
  if(document)setProfiles(previous=>({...previous,[document]:{...previous[document],[key]:value}}));
  else setForm(previous=>({...previous,[key]:value}));
 }
 function resetProfile(){
  if(!document)return;
  setProfiles(previous=>{const next={...previous};delete next[document];return next;});
 }
 function changeLogo(file?:File){
  if(!file)return;
  const revision=++logoRead.current;
  setError('');
  if(file.type!=='image/png'||file.size>24_576){setReadingLogo(false);setError('نشان شرکت باید PNG و حداکثر ۲۴ کیلوبایت باشد.');return;}
  setReadingLogo(true);
  const reader=new FileReader();
  reader.onloadend=()=>{
   if(revision!==logoRead.current)return;
   setReadingLogo(false);
   if(typeof reader.result!=='string'||reader.result.length>PRINT_LOGO_LIMIT){setError('خواندن تصویر نشان شرکت انجام نشد.');return;}
   setForm(previous=>({...previous,print_logo:String(reader.result)}));
  };
  reader.readAsDataURL(file);
 }
 async function save(event:React.FormEvent){
  event.preventDefault();if(lock.current||invalid||readingLogo)return;lock.current=true;setBusy(true);setError('');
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
  <fieldset disabled={busy} className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">{visibleFields.map(([key,label])=>{
   const range=Object.hasOwn(PRINT_NUMERIC_RANGES,key)?PRINT_NUMERIC_RANGES[key as keyof typeof PRINT_NUMERIC_RANGES]:undefined;
   return <label key={key} className={['business_address','print_footer'].includes(key)?'min-w-0 sm:col-span-2':'min-w-0'}><span className="label">{label}</span>
   {selects[key]?<select aria-label={label} className="input" value={active[key]} onChange={event=>update(key,event.target.value)}>{selects[key]?.map(([value,text])=><option key={value} value={value}>{text}</option>)}</select>:
    ['business_address','print_footer'].includes(key)?<textarea aria-label={label} className="input min-h-20" maxLength={600} value={active[key]} onChange={event=>update(key,event.target.value)}/>:
    <input aria-label={label} className={key==='print_accent'?'input h-10':'input'} type={key==='print_accent'?'color':range?'number':'text'} min={range?.[0]} max={range?.[1]} step={1} maxLength={key==='business_phone'?80:160} dir={key==='print_brand'||key==='print_registration'?'auto':'ltr'} value={active[key]} aria-invalid={!!errors[key]} onChange={event=>update(key,event.target.value)}/>}
   {errors[key]&&<span className="mt-1 block text-xs text-red-600" role="alert">{errors[key]}</span>}
  </label>;})}</fieldset>
  <details className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-700">
   <summary className="cursor-pointer text-sm font-semibold">ابعاد سفارشی و حاشیهٔ جداگانه</summary>
   <p className="mt-2 text-xs text-zinc-500">مقادیر به میلی‌متر است. هر حاشیهٔ خالی از حاشیهٔ عمومی سند استفاده می‌کند.</p>
   <fieldset disabled={busy} className="mt-3 grid gap-3 sm:grid-cols-2">
    {pageFields.map(([key,label])=>{
     const [min,max]=PRINT_NUMERIC_RANGES[key as keyof typeof PRINT_NUMERIC_RANGES];
     return <label className="min-w-0" key={key}><span className="label">{label}</span>
      <input className="input" type="number" dir="ltr" min={min} max={max} step={1} value={active[key]} aria-invalid={!!errors[key]} onChange={event=>update(key,event.target.value)}/>
      {errors[key]&&<span className="text-xs text-red-600" role="alert">{errors[key]}</span>}
     </label>;
    })}
   </fieldset>
  </details>
  {!document&&<div className="flex flex-wrap items-end gap-3">
   <label className="min-w-0 flex-1"><span className="label">نشان شرکت (PNG، حداکثر ۲۴ کیلوبایت)</span>
    <input className="input" type="file" accept="image/png" disabled={busy} onChange={event=>{changeLogo(event.target.files?.[0]);event.target.value='';}}/>
   </label>
   {(form.print_logo||readingLogo)&&<button type="button" className="btn-secondary" disabled={busy} onClick={()=>{
    ++logoRead.current;setReadingLogo(false);setForm(previous=>({...previous,print_logo:''}));
   }}>حذف نشان</button>}
  </div>}
  {document&&<fieldset disabled={busy} className="min-w-0"><DocumentTemplateEditor kind={document} value={active.print_template} onChange={value=>update('print_template',value)}/></fieldset>}
  <p className="text-xs leading-6 text-zinc-500">در رسید رول ۸۰ میلی‌متری، قلم ۱۰ پوینت و حاشیهٔ ۳ میلی‌متر برای حفظ فضای مفید و خوانایی ثابت است.</p>
  <section aria-label="پیش‌نمایش نمونهٔ سند" className="document-sheet template-preview rounded-lg border border-zinc-200 bg-white p-3 wrap-anywhere text-zinc-900 sm:p-5" style={{fontSize:Number(preview.print_font_size)+'pt','--document-header-align':preview.print_header_align,'--document-accent':preview.print_accent,'--document-logo-width':preview.print_logo_width+'mm'} as React.CSSProperties}>
   <p className="mb-4 text-xs text-zinc-500">پیش‌نمایش نمونه؛ سند مالی نیست. صفحه‌بندی نهایی در پیش‌نمایش چاپ دیده می‌شود.</p>
   <DocumentSections kind={sampleKind} settings={preview} blocks={{
    header:<div style={{color:preview.print_accent}}><DocumentBrand name={name||'نام کسب‌وکار'} settings={preview}/></div>,
    party:<p className="text-sm">مشتری نمونه · شماره ۰۰۰۱</p>,
    items:sampleFields.length?<div className="overflow-x-auto"><table className="mt-2 w-full text-sm"><thead><tr>{sampleFields.map(field=><th key={field.id} className="p-1 text-start" scope="col">{field.title}</th>)}</tr></thead>
      <tbody><tr>{sampleFields.map(field=><td key={field.id} className="p-1">{['quantity','sequence'].includes(field.id)?'۱':['unitPrice','lineTotal','paid'].includes(field.id)?'۱٬۲۵۰٬۰۰۰':'نمونه'}</td>)}</tr></tbody></table></div>:<p className="py-2 text-sm">اقلام نمونهٔ سند</p>,
    totals:<p className="mt-2 text-sm font-bold">جمع قابل پرداخت: طبق سند</p>,
    signature:preview.print_show_signature==='1'?<div className="mt-6 flex flex-wrap justify-between gap-3 text-sm"><span>امضای مشتری</span><span>مهر و امضای تعمیرگاه</span></div>:null,
    terms:<p className="text-sm">شرایط پیش‌فرض سند</p>,
    content:<p className="py-2 text-sm">محتوای نمونهٔ سند</p>,
   }}/>
  </section>
  {(error||profileError)&&<p role="alert" className="text-sm text-red-600">{error||profileError}</p>}
  <button className="btn-primary" type="submit" disabled={busy||invalid||readingLogo}>{busy?'در حال ذخیره…':'ذخیره تنظیمات چاپ'}</button>
 </form>;
}
