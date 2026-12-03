"use client";
import {postAttachment,postFinancial,FinancialRequestError} from '@/lib/financial-client';
import {customerDisplayName} from '@/lib/customer-identity';

import { SearchableSelect } from "@/components/searchable-select";

import { useEffect, useState, useRef, type SetStateAction } from "react";
import { useRouter } from "next/navigation";
import { useToast, Modal } from "@/components/ui";
import { CameraCapture } from "@/components/camera-capture";
import { JalaliDatePicker } from "@/components/jalali-date-picker";
import { Check } from "lucide-react";
import { Icon } from "@/components/icon";
import { PatternLock } from "@/components/pattern-lock";
import { toFaDigits,parseMoneyInput,currencyUnitLabel } from "@/lib/format";
import {DeviceRegistrationFields,useDeviceCatalog} from '@/components/device-registration-fields';
import {deviceFormPayload,deviceTypeLabel} from '@/lib/device-catalog';
import { customerTypeFa, customerTypeBadge } from "@/lib/customer-type";
import { CustomerForm, EMPTY_CUSTOMER_FORM } from "@/components/customer-form";

/** گزینه‌های سوال چندگزینه‌ای — پشتیبانی از JSON، «،» فارسی، «,» انگلیسی و «؛» */
function parseOptions(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      // اگر هر عضو یک رشته با جداکننده است، بشکن
      return [...new Set(arr.flatMap((s: string) => splitOpts(String(s))))].filter(Boolean);
    }
  } catch {
    return splitOpts(raw);
  }
  return [];
}
function splitOpts(s: string): string[] {
  return s.split(/[،,؛]/).map((x) => x.trim()).filter(Boolean);
}

type Customer = { salutation?:string|null; id: number; first_name: string; last_name: string; company: string; mobile: string; email: string; code: string; is_vip: number; is_blacklisted: number; blacklist_reason: string | null; nickname: string | null; customer_type?: string; organization_name?: string | null };
import {emptyIntakeDraft,intakeRegistration,intakeDeviceComplete,type IntakeDraft,type IntakeDevice as Device} from '@/lib/intake-draft';
type Technician = { id: number; name: string; role: string; branch_id: number | null };
type Template = { id: number; name: string; device_type: string | null; brand: string | null; model: string | null; repair_type: string | null; problem: string | null; est_cost: number | null };
type CustomQuestion = { id: number; label: string; type: string; options: string; is_required: number };

const STEPS = ["مشتری", "دستگاه", "ایراد", "چک‌این", "بررسی"];

const PRIORITY_FA: Record<string, string> = { low: "کم", normal: "معمولی", high: "زیاد", urgent: "فوری" };

const SECURITY_TYPE_FA: Record<string, string> = {
  passcode: "رمز عددی (PIN)", password: "گذرواژه", pattern: "الگوی قفل", pin: "رمز عددی (PIN)", none: "بدون قفل",
};

export default function NewRepairPage() {
  const router = useRouter();
  const toast = useToast();
  const {catalog,error:catalogError,retry:retryCatalog}=useDeviceCatalog();
  const [step, setStep] = useState(0);

  // customer
  const [custQuery, setCustQuery] = useState("");
  const [custResults, setCustResults] = useState<Customer[]>([]);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [newCust, setNewCust] = useState<any>({ ...EMPTY_CUSTOMER_FORM });
  const [custDupes, setCustDupes] = useState<any[] | null>(null);

  // device
  const [devices, setDevices] = useState<Device[]>([]);
  const [intake,setIntake]=useState<IntakeDraft[]>(()=>[emptyIntakeDraft(1)]);
  const [activeDevice,setActiveDevice]=useState(0),[removeIndex,setRemoveIndex]=useState<number|null>(null);
  const nextDeviceKey=useRef(2),inflight=useRef(false);
  const draft=intake[activeDevice];
  const previousCustomer=useRef<number|null>(null);
  function selectCustomer(next:Customer){if(previousCustomer.current!==null&&previousCustomer.current!==next.id){setIntake(rows=>rows.map(row=>({...row,device:null})));toast('مشتری تغییر کرد؛ دستگاه‌های ثبت‌شده را برای مشتری تازه دوباره انتخاب کنید.');}previousCustomer.current=next.id;setCustomer(next);setCustResults([]);}

  function change<K extends keyof IntakeDraft>(key:K,value:SetStateAction<IntakeDraft[K]>){setIntake(rows=>rows.map((row,index)=>index===activeDevice?{...row,[key]:typeof value==='function'?(value as (previous:IntakeDraft[K])=>IntakeDraft[K])(row[key]):value}:row));}
  const device=draft.device, setDevice=(value:SetStateAction<IntakeDraft['device']>)=>change('device',value);
  const deviceDraft=draft.registration, setNewDev=(value:SetStateAction<IntakeDraft['registration']>)=>change('registration',value);
  const problem=draft.problem, setProblem=(value:SetStateAction<IntakeDraft['problem']>)=>change('problem',value);
  const repairType=draft.repairType, setRepairType=(value:SetStateAction<IntakeDraft['repairType']>)=>change('repairType',value);
  const source=draft.source, setSource=(value:SetStateAction<IntakeDraft['source']>)=>change('source',value);
  const conditionNotes=draft.conditionNotes, setConditionNotes=(value:SetStateAction<IntakeDraft['conditionNotes']>)=>change('conditionNotes',value);
  const accessories=draft.accessories, setAccessories=(value:SetStateAction<IntakeDraft['accessories']>)=>change('accessories',value);
  const securityType=draft.securityType, setSecurityType=(value:SetStateAction<IntakeDraft['securityType']>)=>change('securityType',value);
  const securityValue=draft.securityValue, setSecurityValue=(value:SetStateAction<IntakeDraft['securityValue']>)=>change('securityValue',value);
  const securityHint=draft.securityHint, setSecurityHint=(value:SetStateAction<IntakeDraft['securityHint']>)=>change('securityHint',value);
  const inspection=draft.inspection, setInspection=(value:SetStateAction<IntakeDraft['inspection']>)=>change('inspection',value);
  const customAnswers=draft.customAnswers, setCustomAnswers=(value:SetStateAction<IntakeDraft['customAnswers']>)=>change('customAnswers',value);
  const priority=draft.priority, setPriority=(value:SetStateAction<IntakeDraft['priority']>)=>change('priority',value);
  const technicianId=draft.technicianId, setTechnicianId=(value:SetStateAction<IntakeDraft['technicianId']>)=>change('technicianId',value);
  const diagnosticFee=draft.diagnosticFee, setDiagnosticFee=(value:SetStateAction<IntakeDraft['diagnosticFee']>)=>change('diagnosticFee',value);
  const estCompletion=draft.estCompletion, setEstCompletion=(value:SetStateAction<IntakeDraft['estCompletion']>)=>change('estCompletion',value);
  const photos=draft.photos, setPhotos=(value:SetStateAction<IntakeDraft['photos']>)=>change('photos',value);
  const newDev=intakeRegistration(catalog,deviceDraft);
  const [cashConfirmed,setCashConfirmed]=useState(false),[cashReference,setCashReference]=useState('');
  const [devDupes, setDevDupes] = useState<any[] | null>(null);
  const [devBlacklisted, setDevBlacklisted] = useState<{ serial: string; imei: string; reason: string } | null>(null);
  const [serialWarn, setSerialWarn] = useState<string | null>(null);

  // problem
  const [templates, setTemplates] = useState<Template[]>([]);

  // check-in
  const [customQuestions, setCustomQuestions] = useState<CustomQuestion[]>([]);

  // review
  const [canAssign,setCanAssign]=useState(false);
  const [assignmentError,setAssignmentError]=useState('');
  const [technicians, setTechnicians] = useState<Technician[]>([]);
  const [deposit, setDeposit] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setCustResults([]);
    if (customer || !custQuery.trim()) return;
    const controller=new AbortController();
    const t = setTimeout(async () => {
      try{
        const res = await fetch(`/api/customers?q=${encodeURIComponent(custQuery)}`,{signal:controller.signal});
        if(!res.ok)throw Error('Customer search failed');
        const data = await res.json();
        if(!controller.signal.aborted)setCustResults(data.customers ?? []);
      }catch{if(!controller.signal.aborted)toast('جستجوی مشتری ممکن نشد. دوباره تلاش کنید.','error');}
    }, 200);
    return () => {clearTimeout(t);controller.abort();};
  }, [custQuery,customer,toast]);

  useEffect(() => {
    setDevices([]);
    if (!customer) return;
    const controller=new AbortController();
    fetch(`/api/devices?customer_id=${customer.id}`,{signal:controller.signal}).then((r) => {
      if(!r.ok)throw Error('Device search failed');
      return r.json();
    }).then((d) => {if(!controller.signal.aborted)setDevices(d.devices ?? []);})
      .catch(() => {if(!controller.signal.aborted)toast('دستگاه‌های ثبت‌شدهٔ مشتری دریافت نشدند.','error');});
    return ()=>controller.abort();
  }, [customer,toast]);

  useEffect(() => {
    const controller=new AbortController();
    fetch('/api/repairs/workflow',{signal:controller.signal}).then(r=>{if(!r.ok)throw Error('Workflow unavailable');return r.json();}).then(caps=>{setCanAssign(caps.can_assign);if(caps.can_assign)return fetch('/api/repairs/technicians',{signal:controller.signal}).then(r=>r.json()).then(d=>setTechnicians((d.technicians??[]).filter((u:{branch_id:number})=>u.branch_id===caps.branch_id)));}).catch(error=>{if(error.name!=='AbortError'){setCanAssign(false);setAssignmentError('بررسی اختیار ارجاع ممکن نشد. پذیرش بدون تعمیرکار قابل ثبت است؛ برای ارجاع صفحه را تازه کنید.');}});
    fetch("/api/repair-templates").then((r) => r.json()).then((d) => setTemplates(d.templates ?? [])).catch(() => {});
    fetch("/api/intake-questions").then((r) => r.json()).then((d) => setCustomQuestions(d.questions ?? [])).catch(() => {});
    return ()=>controller.abort();
  }, []);

  /** هشدار سریال/IMEI تکراری در حین تایپ */
  useEffect(() => {
    const s = String(newDev.serial ?? "").trim();
    const im = String(newDev.imei ?? "").trim();
    if (s.length < 4 && im.length < 8) { setSerialWarn(null); setDevBlacklisted(null); return; }
    const controller=new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/devices/check?serial=${encodeURIComponent(s)}&imei=${encodeURIComponent(im)}`,{signal:controller.signal});
        const d = await res.json();
        if(controller.signal.aborted)return;
        setSerialWarn(d.exists ? "دستگاهی با این سریال/IMEI قبلاً پذیرش شده است" : null);
        setDevBlacklisted(d.blacklisted ? d.blacklisted : null);
      } catch {}
    }, 300);
    return () => {clearTimeout(t);controller.abort();};
  }, [newDev.serial, newDev.imei, activeDevice]);

  const INSPECTION_AREAS = ["صفحه‌نمایش", "درب پشت", "فریم", "دوربین", "سوکت شارژ", "دکمه‌ها", "اسپیکر", "کیبورد", "تاچ‌پد", "لولاها", "پورت‌ها", "بدنه"];
  const toggleArea = (a: string) => setInspection((s) => ({ ...s, [a]: !s[a] }));

  const applyTemplate = (tpl: Template) => {
    if (tpl.device_type) setNewDev((d) => ({ ...d, type: tpl.device_type! }));
    if (tpl.brand) setNewDev((d) => ({ ...d, brand: tpl.brand! }));
    if (tpl.model) setNewDev((d) => ({ ...d, model: tpl.model! }));
    if (tpl.repair_type) setRepairType(tpl.repair_type);
    if (tpl.problem) setProblem(tpl.problem);
    toast(`الگوی «${tpl.name}» اعمال شد`);
  };

  const submit = async () => {
    if(inflight.current)return;
    if(!catalog||!intake.every(row=>intakeDeviceComplete(catalog,row))){setStep(1);toast('اطلاعات همهٔ دستگاه‌ها را کامل کنید.','error');return;}
    if(!intake.every(row=>row.problem.trim().length>3)){setStep(2);toast('شرح ایراد هر دستگاه الزامی است.','error');return;}
    if(!intake.every(row=>customQuestions.filter(q=>q.is_required).every(q=>(row.customAnswers[q.id]??'').trim()))){setStep(3);toast('پرسش‌های الزامی هر دستگاه را کامل کنید.','error');return;}
    let amount:number;try{amount=parseMoneyInput(deposit||'0',undefined,true);}catch(error){toast(error instanceof Error?error.message:'مبلغ معتبر نیست.','error');return;}
    if(intake.length>1&&amount>0&&(!cashConfirmed||cashReference.trim().length<5)){toast('دریافت نقدی و مرجع مستند آن را تأیید کنید.','error');return;}
    inflight.current=true;setSubmitting(true);let completed=false;
    try {
      let customerId=customer?.id;
      if(!customerId){
        const data=await postFinancial<{id:number}>('/api/customers',{...newCust,force:!!custDupes});customerId=Number(data.id);previousCustomer.current=customerId;setCustomer({...newCust,id:customerId});
      }
      const records=intake.map(row=>{
        const values=intakeRegistration(catalog,row.registration);
        return {...(row.device?{device_id:row.device.id}:deviceFormPayload(catalog,values.type,values)),repair_type:row.repairType,problem:row.problem,source:row.source,condition_notes:row.conditionNotes,accessories:row.accessories,security_type:row.securityType,security_value:row.securityValue||undefined,security_hint:row.securityHint,inspection:row.inspection,priority:row.priority,technician_id:canAssign&&row.technicianId?Number(row.technicianId):null,diagnostic_fee:row.diagnosticFee?parseMoneyInput(row.diagnosticFee,undefined,true):undefined,estimated_completion:row.estCompletion||undefined,custom_answers:row.customAnswers};
      });
      let endpoint='/api/repairs/bulk',body:Record<string,unknown>={customer_id:customerId,devices:records,...(amount>0?{cash_receipt:{amount,method:'cash',confirmed:cashConfirmed,reference:cashReference.trim()}}:{})};
      if(intake.length===1){
        let deviceId=intake[0].device?.id;
        if(!deviceId){
          const data=await postFinancial<{id:number}>('/api/devices',{...deviceFormPayload(catalog,newDev.type,newDev),customer_id:customerId});deviceId=Number(data.id);setDevice({id:deviceId,type:newDev.type,brand:String(newDev.brand??''),model:String(newDev.model??''),serial:String(newDev.serial??''),imei:String(newDev.imei??'')});
        }
        const record:Record<string,unknown>=records[0];endpoint='/api/repairs';body={...Object.fromEntries(['repair_type','problem','source','condition_notes','accessories','security_type','security_value','security_hint','inspection','priority','technician_id','diagnostic_fee','estimated_completion','custom_answers'].filter(field=>record[field]!==undefined).map(field=>[field,record[field]])),customer_id:customerId,device_id:deviceId,deposit:amount};
      }
      const result=await postFinancial<{id:number;number:string;group_id:string;tickets:Array<{id:number;number:string}>}>(endpoint,body,'POST',{persistIdentity:!records.some(row=>row.security_value)});
      const tickets:Array<{id:number;number:string}>=intake.length===1?[result]:result.tickets;
      let failedPhotos=0;
      for(let index=0;index<tickets.length;index++)for(const photo of intake[index].photos){const form=new FormData();form.append('file',photo,photo instanceof File?photo.name:'intake-photo.jpg');form.append('phase','before');try{await postAttachment('/api/repairs/'+tickets[index].id+'/attachments',form);}catch{failedPhotos++;}}
      completed=true;toast(failedPhotos?'پذیرش ثبت شد؛ '+toFaDigits(failedPhotos)+' عکس بارگذاری نشد. عکس‌ها را از پروندهٔ دستگاه اضافه کنید.':toFaDigits(tickets.length)+' دستگاه پذیرش شد',failedPhotos?'error':'success');
      router.push(intake.length===1?'/repairs/'+tickets[0].id:'/repairs/group-receipt/'+result.group_id);
    }catch(error){if(error instanceof FinancialRequestError&&error.status===409&&error.data.duplicate===true&&Array.isArray(error.data.duplicates)){if(error.url==='/api/customers'){setCustDupes(error.data.duplicates);setStep(0);}else if(error.url==='/api/devices'){setDevDupes(error.data.duplicates);setStep(1);}}toast(error instanceof Error?error.message:'ثبت پذیرش انجام نشد؛ برای تکرار امن دوباره تلاش کنید.','error');}
    finally{if(!completed){inflight.current=false;setSubmitting(false);}}
  };

  const canNext = () => {
    if (step === 0) return customer ? !!customer.last_name?.trim() : !!newCust.last_name?.trim();
    if (step === 1) return intake.every(row=>intakeDeviceComplete(catalog,row))&&new Set(intake.flatMap(row=>row.device?[row.device.id]:[])).size===intake.filter(row=>row.device).length;
    if (step === 2) return intake.every(row=>row.problem.trim().length>3);
    if (step === 3) return intake.every(row=>customQuestions.filter(q=>q.is_required).every(q=>(row.customAnswers[q.id]??'').trim()!==''));
    return true;
  };

  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-6">
      <h1 className="text-xl font-bold tracking-tight">پذیرش جدید</h1>
      <p className="text-sm text-zinc-500 mt-0.5">پذیرش دستگاه در کمتر از یک دقیقه — فقط موارد ضروری الزامی است.</p>

      {step>0&&<section className="card card-pad mt-4 space-y-3" aria-label="دستگاه‌های این پذیرش"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">دستگاه‌های این پذیرش · {toFaDigits(intake.length)}</h2>{step===1&&<button type="button" className="btn-secondary btn-sm" disabled={submitting||intake.length>=100} onClick={()=>{const added=emptyIntakeDraft(nextDeviceKey.current++);setIntake(rows=>[...rows,added]);setActiveDevice(intake.length);setDevDupes(null);setSerialWarn(null);setDevBlacklisted(null);}}>+ افزودن دستگاه دیگر</button>}</div><div className="flex flex-wrap gap-2" role="tablist" aria-label="انتخاب دستگاه پذیرش">{intake.map((row,index)=><div key={row.key} className="flex items-center gap-1"><button type="button" id={'intake-device-'+row.key} role="tab" aria-controls="intake-step-panel" tabIndex={activeDevice===index?0:-1} onKeyDown={event=>{const delta=event.key==='ArrowLeft'?1:event.key==='ArrowRight'?-1:0;if(delta||event.key==='Home'||event.key==='End'){event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?intake.length-1:(index+delta+intake.length)%intake.length;setActiveDevice(next);event.currentTarget.closest('[role=tablist]')?.querySelectorAll<HTMLElement>('[role=tab]')[next]?.focus();}}} aria-selected={activeDevice===index} disabled={submitting} className={activeDevice===index?'btn-primary btn-sm':'btn-secondary btn-sm'} onClick={()=>{setActiveDevice(index);setDevDupes(null);setSerialWarn(null);setDevBlacklisted(null);}}>دستگاه {toFaDigits(index+1)} · {row.device?.model||String(row.registration.model??'جدید')}</button>{step===1&&intake.length>1&&<button type="button" className="btn-ghost btn-sm" aria-label={'حذف دستگاه '+toFaDigits(index+1)+' از پذیرش'} disabled={submitting} onClick={()=>setRemoveIndex(index)}>حذف</button>}</div>)}</div><p className="text-xs text-zinc-500">ایراد، لوازم همراه، اطلاعات امنیتی، عکس‌ها و ارجاع هر دستگاه جداگانه ثبت می‌شود. در هر مرحله دستگاه موردنظر را انتخاب کنید.</p></section>}
      <Modal open={removeIndex!==null} onClose={()=>setRemoveIndex(null)} title="حذف دستگاه از پیش‌نویس"><p className="text-sm leading-7">اطلاعات واردشدهٔ این دستگاه از پیش‌نویس پذیرش حذف می‌شود. دستگاه ثبت‌شدهٔ مشتری حذف نخواهد شد.</p><div className="mt-4 flex flex-wrap gap-2"><button className="btn-secondary" onClick={()=>setRemoveIndex(null)}>انصراف</button><button className="btn-danger" onClick={()=>{if(removeIndex!==null){setIntake(rows=>rows.filter((_,index)=>index!==removeIndex));setActiveDevice(index=>index>removeIndex?index-1:Math.min(index,intake.length-2));setRemoveIndex(null);}}}>تأیید حذف از پیش‌نویس</button></div></Modal>
      {/* هشدار لیست سیاه دستگاه */}
      {devBlacklisted && (
        <div className="card card-pad border-red-400 bg-red-50 dark:bg-red-500/15 dark:border-red-500/40 mt-3">
          <div className="font-bold text-red-700 dark:text-red-300">این دستگاه در لیست سیاه است</div>
          <p className="text-sm text-red-600 dark:text-red-400 mt-1">دلیل: {devBlacklisted.reason}</p>
          <p className="text-xs text-red-500 mt-1">سریال: {devBlacklisted.serial || "—"} · IMEI: {devBlacklisted.imei || "—"}</p>
        </div>
      )}

      {/* هشدار مشتری لیست سیاه */}
      {customer?.is_blacklisted ? (
        <div className="card card-pad border-amber-400 bg-amber-50 dark:bg-amber-500/15 dark:border-amber-500/40 mt-3">
          <div className="font-bold text-amber-800 dark:text-amber-300">مشتری لیست سیاه</div>
          <p className="text-sm text-amber-700 dark:text-amber-400 mt-1">دلیل: {customer.blacklist_reason ?? "—"}</p>
        </div>
      ) : null}

      {/* Stepper */}
      <ol className="flex items-center gap-1.5 my-5" aria-label="پیشرفت">
        {STEPS.map((s, i) => (
          <li key={s} className="flex items-center gap-1.5 flex-1 last:flex-none">
            <button
              onClick={() => i <= step && setStep(i)}
              className={`flex min-w-8 items-center justify-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors sm:min-w-[auto] sm:justify-start ${
                i === step ? "bg-brand-600 text-white" : i < step ? "bg-brand-100 text-brand-700 dark:bg-brand-500/20 dark:text-brand-300" : "bg-zinc-100 text-zinc-400 dark:bg-zinc-800"
              }`}
              aria-current={i === step ? "step" : undefined}
            >
              <span>{i < step ? <Check size={13} strokeWidth={2.5} /> : toFaDigits(i + 1)}</span> <span className="hidden sm:inline">{s}</span>
            </button>
            {i < STEPS.length - 1 && <div className={`h-0.5 flex-1 ${i < step ? "bg-brand-500" : "bg-zinc-200 dark:bg-zinc-800"}`} />}
          </li>
        ))}
      </ol>

      {/* الگوهای پذیرش */}
      {templates.length > 0 && step <= 2 && (
        <div className="card card-pad mb-3">
          <div className="text-[13px] font-medium mb-2">پذیرش سریع با الگو</div>
          <div className="flex flex-wrap gap-1.5">
            {templates.map((tpl) => (
              <button key={tpl.id} onClick={() => applyTemplate(tpl)} className="btn-secondary btn-sm">
                {tpl.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <div id="intake-step-panel" role={step>0?'tabpanel':undefined} aria-labelledby={step>0?'intake-device-'+draft.key:undefined} className="card card-pad min-h-[380px]" inert={submitting}>
        {step === 0 && (
          <div className="space-y-4">
            <fieldset>
              <legend className="label">مشتری حضوری آمده یا دستگاه را ارسال کرده؟</legend>
              <div className="flex flex-wrap gap-2">
                {([["حضوری", "حضوری آمده"], ["ارسال شده", "ارسال کرده"]] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setSource(value)}
                    aria-pressed={source === value}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-4 py-1.5 text-sm transition ${source === value ? "border-brand-500 bg-brand-50 text-brand-700 font-medium dark:bg-brand-500/15 dark:text-brand-300" : "border-zinc-200 text-zinc-600 dark:border-zinc-700 dark:text-zinc-400"}`}
                  >
                    <Icon name={value === "حضوری" ? "store" : "truck"} size={14} className="opacity-70" />
                    {label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-zinc-400">
                {source === "حضوری" ? "مشتری خودش دستگاه را به تعمیرگاه آورده است." : "مشتری دستگاه را با پست یا پیک ارسال کرده است."}
              </p>
            </fieldset>
            <div>
              <label className="label" htmlFor="cust-search">جستجوی مشتری موجود</label>
              <input
                id="cust-search"
                className="input"
                placeholder="نام، تلفن، ایمیل، کد ملی…"
                value={customer ? customerDisplayName(customer) : custQuery}
                readOnly={Boolean(customer)}
                onChange={(e) => setCustQuery(e.target.value)}
              />
              {customer && <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                {customer.mobile && <bdi dir="ltr" className="text-sm text-zinc-500">{customer.mobile}</bdi>}
                <button type="button" className="btn-secondary btn-sm" onClick={() => {setCustomer(null);setCustQuery("");}}>تغییر مشتری</button>
              </div>}
              {custResults.length > 0 && !customer && (
                <div className="mt-1 border border-zinc-200 dark:border-zinc-800 rounded-lg divide-y divide-zinc-100 dark:divide-zinc-800 max-h-48 overflow-y-auto">
                  {custResults.map((c) => (
                    <button key={c.id} onClick={() => { selectCustomer(c); }} className="w-full text-right px-3 py-2 hover:bg-zinc-50 dark:hover:bg-zinc-800 flex items-center justify-between">
                      <span>
                        <span className="text-sm font-medium">{customerDisplayName(c)}</span>
                        {c.nickname && <span className="text-xs text-brand-600"> «{c.nickname}»</span>}
                        {c.company && <span className="text-xs text-zinc-400"> · {c.company}</span>}
                        <span className="block text-xs text-zinc-400">{c.mobile} · {c.code}</span>
                      </span>
                      <span className="flex gap-1">
                        <span className={customerTypeBadge(c.customer_type)}>{customerTypeFa(c.customer_type)}</span>
                        {c.is_vip ? <span className="badge-amber">VIP</span> : null}
                        {c.is_blacklisted ? <span className="badge-red">لیست سیاه</span> : null}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {customer&&!customer.last_name?.trim()&&<p role="alert" className="text-sm text-amber-700 dark:text-amber-300">نام خانوادگی برای پذیرش الزامی است. ابتدا <a className="underline" href={`/customers/${customer.id}`}>اطلاعات مشتری را تکمیل کنید</a>.</p>}
            {!customer && <><div className="relative">
              <div className="absolute inset-0 flex items-center" aria-hidden><div className="w-full border-t border-zinc-200 dark:border-zinc-800" /></div>
              <div className="relative flex justify-center"><span className="bg-white dark:bg-zinc-900 px-2 text-xs text-zinc-400">یا مشتری جدید</span></div>
            </div>
            <CustomerForm form={newCust} onChange={setNewCust} mode="inline" />
            </>}
            {!customer && custDupes && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10 p-3 text-sm">
                <p className="font-medium text-amber-800 dark:text-amber-300">مشتری مشابه پیدا شد:</p>
                <ul className="mt-1 text-amber-700 dark:text-amber-400 list-disc pr-5">
                  {custDupes.map((d) => <li key={d.id}>{d.first_name} {d.last_name} · {d.mobile ?? d.email}</li>)}
                </ul>
                <button className="btn-secondary btn-sm mt-2" onClick={() => setCustDupes(null)}>ثبت به عنوان مشتری جدید</button>
              </div>
            )}
          </div>
        )}

        {step === 1 && (
          <div className="space-y-4">
            {devices.length > 0 && (
              <div>
                <div className="label">دستگاه‌های {customer?.first_name}</div>
                <div className="grid sm:grid-cols-2 gap-2">
                  {devices.map((d) => (
                    <button key={d.id} onClick={() => { setDevice(d); setNewDev({ ...newDev, type: d.type }); }}
                      className={`card p-3 text-right hover:border-brand-400 ${device?.id === d.id ? "ring-2 ring-brand-500" : ""}`}>
                      <div className="text-sm font-medium">{d.brand} {d.model}</div>
                      <div className="text-xs text-zinc-400">{catalog?deviceTypeLabel(catalog,d.type):d.type}{d.imei ? ` · IMEI ${d.imei}` : d.serial ? ` · سریال ${d.serial}` : ""}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="relative">
              <div className="absolute inset-0 flex items-center" aria-hidden><div className="w-full border-t border-zinc-200 dark:border-zinc-800" /></div>
              <div className="relative flex justify-center"><span className="bg-white dark:bg-zinc-900 px-2 text-xs text-zinc-400">یا دستگاه جدید</span></div>
            </div>
            {catalogError&&<p role="alert" className="text-sm text-red-600">{catalogError} <button type="button" className="btn-ghost" onClick={retryCatalog}>تلاش دوباره</button></p>}
            {!catalog&&!catalogError&&<p role="status">در حال دریافت انواع دستگاه…</p>}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(catalog?.types.filter(t=>t.active)??[]).map((t) => (
                <button key={t.id} onClick={() => { setNewDev({ type:t.id,brand:newDev.brand,model:newDev.model }); setDevice(null); }}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-medium transition ${newDev.type === t.id && !device ? "border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300" : "border-zinc-200 hover:border-zinc-300 dark:border-zinc-800"}`}>
                  <Icon name={t.icon ?? "device"} size={14} className="opacity-70" />
                  {t.label}
                </button>
              ))}
            </div>
            {catalog&&<DeviceRegistrationFields catalog={catalog} type={String(newDev.type)} values={newDev} onChange={value=>{setNewDev(value);setDevice(null);}} prefix="dv"/>}
            {serialWarn && !devBlacklisted && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
                {serialWarn}
              </div>
            )}
            {devDupes && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10 p-3 text-sm">
                <p className="font-medium text-amber-800 dark:text-amber-300">دستگاهی با این IMEI/سریال قبلاً ثبت شده:</p>
                <ul className="mt-1 text-amber-700 dark:text-amber-400 list-disc pr-5">
                  {devDupes.map((d) => <li key={d.id}>{d.brand} {d.model}</li>)}
                </ul>
                <button className="btn-secondary btn-sm mt-2" onClick={() => setDevDupes(null)}>ثبت به هر حال</button>
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <div>
              <label className="label" htmlFor="problem">ایراد اعلام‌شده *</label>
              <textarea id="problem" className="input min-h-24" value={problem} onChange={(e) => setProblem(e.target.value)}
                placeholder="مثلاً صفحه شکسته از سقوط، لمس کار می‌کند" />
            </div>
            <div>
              <label className="label" htmlFor="rtype">نوع تعمیر (حدس اولیه)</label>
              <input id="rtype" className="input" list="rtype-list" value={repairType} onChange={(e) => setRepairType(e.target.value)} placeholder="مثلاً تعویض صفحه‌نمایش" />
              <datalist id="rtype-list">
                {["تعویض صفحه‌نمایش", "تعویض باتری", "تعمیر سوکت شارژ", "آسیب آب‌خوردگی", "عیب‌یابی", "ریکاوری اطلاعات", "نصب سیستم‌عامل", "تعویض کیبورد", "پاکسازی ویروس", "داغ‌کردن", "سایر"].map((x) => <option key={x} value={x} />)}
              </datalist>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="label" htmlFor="cond">وضعیت ظاهری</label>
                <input id="cond" className="input" value={conditionNotes} onChange={(e) => setConditionNotes(e.target.value)} placeholder="مثلاً خط و خش پشت، فرورفتگی کوچک گوشه" />
              </div>
              <div className="sm:col-span-2">
                <label className="label" htmlFor="acc">لوازم همراه دستگاه</label>
                <input id="acc" className="input" value={accessories} onChange={(e) => setAccessories(e.target.value)} placeholder="مثلاً شارژر، قاب، سوزن سیم‌کارت" />
              </div>
            </div>
            {/* عکس دستگاه با وبکم */}
            <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3">
              <div className="text-[13px] font-medium mb-2">عکس وضعیت دستگاه</div>
              <div className="flex flex-wrap items-center gap-2">
                <CameraCapture onCapture={(blob) => setPhotos((p) => [...p, blob])} label="عکس گرفتن با دوربین" />
                <label className="btn-secondary btn-sm cursor-pointer">
                  از فایل
                  <input type="file" accept="image/*" multiple className="hidden"
                    onChange={(e) => setPhotos((p) => [...p, ...Array.from(e.target.files ?? [])])} />
                </label>
                {photos.length > 0 && (
                  <button type="button" className="text-xs text-red-500 hover:underline" onClick={() => setPhotos([])}>
                    حذف {toFaDigits(photos.length)} عکس
                  </button>
                )}
              </div>
              {photos.length > 0 && (
                <div className="flex flex-wrap gap-2 mt-2">
                  {photos.map((b, i) => (
                    <IntakePhoto key={i} photo={b} index={i}/>
                  ))}
                </div>
              )}
            </div>

            <fieldset>
              <legend className="label">علامت‌گذاری آسیب‌های ظاهری / ایرادات قبلی</legend>
              <div className="flex flex-wrap gap-1.5">
                {INSPECTION_AREAS.map((a) => (
                  <button key={a} type="button" onClick={() => toggleArea(a)}
                    className={`rounded-full border px-2.5 py-1 text-xs transition ${inspection[a] ? "border-red-400 bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300" : "border-zinc-200 text-zinc-600 dark:border-zinc-700 dark:text-zinc-400"}`}
                    aria-pressed={!!inspection[a]}>
                    {a}
                  </button>
                ))}
              </div>
            </fieldset>

            {/* سوالات سفارشی پذیرش */}
            {customQuestions.length > 0 && (
              <fieldset className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3 space-y-3">
                <legend className="label px-1">سوالات تکمیلی</legend>
                {customQuestions.map((q) => (
                  <div key={q.id}>
                    <label className="label" htmlFor={`cq-${q.id}`}>{q.label}{q.is_required ? " *" : ""}</label>
                    {q.type === "select" ? (
                      <SearchableSelect id={`cq-${q.id}`} className="input" value={customAnswers[q.id] ?? ""} onChange={(e) => setCustomAnswers({ ...customAnswers, [q.id]: e.target.value })}>
                        <option value="">انتخاب کنید…</option>
                        {parseOptions(q.options).map((o) => <option key={o} value={o}>{o}</option>)}
                      </SearchableSelect>
                    ) : q.type === "boolean" ? (
                      <div className="flex gap-2">
                        {["بله", "خیر"].map((v) => (
                          <button key={v} type="button" onClick={() => setCustomAnswers({ ...customAnswers, [q.id]: customAnswers[q.id] === v ? "" : v })}
                            className={`rounded-lg border px-4 py-1.5 text-sm transition ${customAnswers[q.id] === v ? "border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300 font-medium" : "border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400"}`}
                            aria-pressed={customAnswers[q.id] === v}>
                            {v}
                          </button>
                        ))}
                      </div>
                    ) : q.type === "date" ? (
                      <JalaliDatePicker value={customAnswers[q.id] ?? ""} onChange={(iso) => setCustomAnswers({ ...customAnswers, [q.id]: iso })} id={`cq-${q.id}`} />
                    ) : q.type === "textarea" ? (
                      <textarea id={`cq-${q.id}`} className="input min-h-16" value={customAnswers[q.id] ?? ""} onChange={(e) => setCustomAnswers({ ...customAnswers, [q.id]: e.target.value })} />
                    ) : (
                      <input id={`cq-${q.id}`} type={q.type === "number" ? "number" : "text"} className="input" value={customAnswers[q.id] ?? ""} onChange={(e) => setCustomAnswers({ ...customAnswers, [q.id]: e.target.value })} />
                    )}
                  </div>
                ))}
              </fieldset>
            )}

            <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3 space-y-3">
              <div className="text-[13px] font-medium">اطلاعات امنیتی دستگاه (رمزگذاری‌شده و کنترل‌شده)</div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor="sec-type">نوع</label>
                  <SearchableSelect id="sec-type" className="input" value={securityType} onChange={(e) => setSecurityType(e.target.value)}>
                    <option value="">ندارد</option>
                    <option value="passcode">رمز عددی (PIN)</option>
                    <option value="password">گذرواژه</option>
                    <option value="pattern">الگو</option>
                  </SearchableSelect>
                </div>
                {securityType && (
                  <>
                    {securityType === "pattern" ? (
                      <div className="col-span-2">
                        <label className="label">الگوی قفل دستگاه (۳×۳) — با کشیدن روی نقاط رسم کنید</label>
                        <PatternLock value={securityValue} onChange={setSecurityValue} />
                      </div>
                    ) : (
                      <div>
                        <label className="label" htmlFor="sec-val">مقدار</label>
                        <input id="sec-val" type="password" className="input" value={securityValue} onChange={(e) => setSecurityValue(e.target.value)} autoComplete="off" />
                      </div>
                    )}
                    <div className="col-span-2">
                      <label className="label" htmlFor="sec-hint">راهنما (قابل مشاهده برای تعمیرکار)</label>
                      <input id="sec-hint" className="input" value={securityHint} onChange={(e) => setSecurityHint(e.target.value)} />
                    </div>
                  </>
                )}
              </div>
              <p className="text-xs text-zinc-400">رمزگذاری‌شده ذخیره می‌شود. فقط با اقدام صریح نمایش داده می‌شود و هر نمایش در گزارش رخدادها ثبت می‌گردد.</p>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor="prio">اولویت</label>
                <SearchableSelect id="prio" className="input" value={priority} onChange={(e) => setPriority(e.target.value)}>
                  <option value="low">کم</option>
                  <option value="normal">معمولی</option>
                  <option value="high">زیاد</option>
                  <option value="urgent">فوری</option>
                </SearchableSelect>
              </div>
              <div>
                <label className="label" htmlFor="tech">ارجاع به تعمیرکار</label>
                <SearchableSelect id="tech" className="input" disabled={!canAssign} value={technicianId} onChange={(e) => setTechnicianId(e.target.value)}>
                  <option value="">ارجاع‌نشده (نوبت میز کار)</option>
                  {technicians.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </SearchableSelect>
                {!canAssign&&<p className="mt-1 text-xs leading-6 text-zinc-500">{assignmentError||'تعیین تعمیرکار با مدیر یا سرپرست است؛ پذیرش را بدون ارجاع ثبت کنید.'}</p>}
              </div>
              <div>
                <label className="label" htmlFor="est">تاریخ تخمینی تحویل</label>
                <JalaliDatePicker
                  value={estCompletion}
                  onChange={(iso) => setEstCompletion(iso)}
                  placeholder="انتخاب تاریخ تحویل (شمسی)"
                  clearable
                />
              </div>
              <div>
                <label className="label" htmlFor="dfee">هزینه عیب‌یابی ({currencyUnitLabel()})</label>
                <input id="dfee" className="input num" dir="ltr" placeholder="پیش‌فرض از تنظیمات" value={diagnosticFee} onChange={(e) => setDiagnosticFee(e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="dep">{intake.length>1?'بیعانهٔ کل پذیرش':'بیعانه'} ({currencyUnitLabel()})</label>
                <input id="dep" className="input num" dir="ltr" placeholder="۰" value={deposit} onChange={(e) => setDeposit(e.target.value)} />
              </div>
            </div>
            {intake.length>1&&<section className="space-y-3" aria-label="خلاصهٔ همهٔ دستگاه‌ها">{intake.map((row,index)=><div key={row.key} className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-700"><h3 className="font-semibold">دستگاه {toFaDigits(index+1)} · {row.device?.model||String(row.registration.model??'')}</h3><p className="mt-2 whitespace-pre-wrap break-words text-sm">{row.problem}</p><p className="mt-2 text-xs text-zinc-500">اولویت: {PRIORITY_FA[row.priority]} · {row.accessories||'بدون لوازم همراه'} · {row.photos.length?toFaDigits(row.photos.length)+' عکس':'بدون عکس'} · {row.securityType?'اطلاعات امنیتی جداگانه و رمزگذاری‌شده':'بدون اطلاعات امنیتی'}</p></div>)}{deposit.trim()!==''&&deposit.trim()!=='0'&&<div className="rounded-xl border border-amber-300 p-3 space-y-3"><label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={cashConfirmed} onChange={event=>setCashConfirmed(event.target.checked)}/>دریافت واقعی این وجه نقد را تأیید می‌کنم؛ یک رسید مشترک و بدون تقسیم خودکار بین دستگاه‌ها ثبت شود.</label><label><span className="label">مرجع مستند دریافت نقدی</span><input className="input" minLength={5} maxLength={500} value={cashReference} onChange={event=>setCashReference(event.target.value)}/></label></div>}</section>}
            <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-100 dark:divide-zinc-800 text-sm">
              <ReviewRow label="مشتری" value={customer ? customerDisplayName(customer) : customerDisplayName(newCust)+" (جدید)"} />
              <ReviewRow label="دستگاه" value={device ? `${device.brand} ${device.model}` : `${newDev.brand} ${newDev.model} (جدید)`} />
              <ReviewRow label="روش دریافت" value={source === "حضوری" ? "حضوری آمده" : "ارسال کرده"} />
              <ReviewRow label="ایراد" value={problem} />
              {repairType && <ReviewRow label="نوع تعمیر" value={repairType} />}
              {conditionNotes && <ReviewRow label="وضعیت" value={conditionNotes} />}
              {accessories && <ReviewRow label="لوازم همراه" value={accessories} />}
              {Object.values(inspection).some(Boolean) && <ReviewRow label="آسیب علامت‌گذاری شد" value={Object.entries(inspection).filter(([, v]) => v).map(([k]) => k).join("، ")} />}
              {photos.length > 0 && <ReviewRow label="عکس دستگاه" value={`${toFaDigits(photos.length)} عکس ثبت شد`} />}
              {securityType && <ReviewRow label="اطلاعات امنیتی" value={`${SECURITY_TYPE_FA[securityType] ?? securityType} (رمزگذاری‌شده)`} />}
              {customQuestions.filter((q) => customAnswers[q.id]).map((q) => <ReviewRow key={q.id} label={q.label} value={customAnswers[q.id]} />)}
            </div>
          </div>
        )}
      </div>

      {intake.length>1&&step>0&&step<4&&!canNext()&&<p role="status" className="mt-3 text-sm text-amber-700 dark:text-amber-300">اطلاعات این مرحله را برای تمام دستگاه‌ها کامل کنید. هر دستگاه ثبت‌شده فقط یک‌بار قابل انتخاب است.</p>}
      <div className="sticky bottom-4 mt-4 flex items-center justify-between card card-pad shadow-lg">
        <button className="btn-secondary" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={submitting||step === 0}>→ قبلی</button>
        <div className="flex gap-2">
          {step < STEPS.length - 1 ? (
            <button className="btn-primary" onClick={() => setStep((s) => s + 1)} disabled={submitting||!canNext()}>بعدی ←</button>
          ) : (
            <button type="button" className="btn-primary btn-lg min-w-36" onClick={submit} disabled={submitting} aria-busy={submitting}>
              {submitting ? "در حال ثبت…" : "ثبت پذیرش"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-3 px-3 py-2">
      <span className="w-28 shrink-0 text-zinc-400 text-xs pt-0.5">{label}</span>
      <span className="text-[13px]">{value}</span>
    </div>
  );
}

function IntakePhoto({photo,index}:{photo:Blob;index:number}){
 const image=useRef<HTMLImageElement>(null);
 useEffect(()=>{const url=URL.createObjectURL(photo),element=image.current;if(element)element.src=url;return()=>{if(element)element.removeAttribute('src');URL.revokeObjectURL(url);};},[photo]);
 // eslint-disable-next-line @next/next/no-img-element
 return <img ref={image} width={64} height={64} alt={'عکس '+toFaDigits(index+1)} className="h-16 w-16 object-cover rounded-lg border border-zinc-200 dark:border-zinc-700"/>;
}
