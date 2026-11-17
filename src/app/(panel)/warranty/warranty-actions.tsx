"use client";

import { SearchableSelect } from "@/components/searchable-select";


import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast, Modal, Field } from "@/components/ui";
import {postFinancial} from '@/lib/financial-client';
import { toFaDigits,parseMoneyInput } from "@/lib/format";
import {JalaliDatePicker} from '@/components/jalali-date-picker';

type Customer = { id: number; first_name: string; last_name: string };
type Ticket = { id: number; number: string; customer_id: number };
type WarrantyRow = { id: number; ticket_number: string | null; customer: string; kind: string; end_date: string };

type EditableWarranty={id:number;version:number;status:string;deleted_at:string|null;deletion_reason:string|null;start_date?:string|null;end_date?:string|null;terms?:string|null;covered?:string|null;excluded?:string|null;reason?:string|null;resolution?:string|null;cost?:number};
const CLAIM_STATUSES={open:'باز',investigating:'در حال بررسی',resolved:'تأیید و انجام شد',rejected:'رد شد'};

export function WarrantyRecordActions({record,isClaim=false}:{record:EditableWarranty;isClaim?:boolean}){
 const router=useRouter(),toast=useToast();
 const [mode,setMode]=useState<'edit'|'delete'|'restore'|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [start,setStart]=useState(''),[end,setEnd]=useState(''),[status,setStatus]=useState(''),[terms,setTerms]=useState(''),[covered,setCovered]=useState(''),[excluded,setExcluded]=useState(''),[reason,setReason]=useState(''),[resolution,setResolution]=useState(''),[cost,setCost]=useState('0');
 const noun=isClaim?'درخواست گارانتی':'گارانتی';
 function open(next:NonNullable<typeof mode>){setStart(record.start_date??'');setEnd(record.end_date??'');setStatus(record.status);setTerms(record.terms??'');setCovered(record.covered??'');setExcluded(record.excluded??'');setReason(next==='edit'?record.reason??'':'');setResolution(record.resolution??'');setCost(String(record.cost??0));setError('');setMode(next);}
 async function submit(){
  if(busy||!mode)return;setBusy(true);setError('');
  try{
   const base={...(isClaim?{claim_id:record.id}:{id:record.id}),version:record.version};
   const body=mode==='delete'?{...base,reason}:mode==='restore'?{...base,action:'restore'}:isClaim?{...base,reason,status,resolution,cost:Number(cost)}:{...base,start_date:start,end_date:end,status,terms,covered,excluded};
   await postFinancial('/api/warranties'+(isClaim?'/claims':''),body,mode==='delete'?'DELETE':'PATCH');setMode(null);toast(noun+' به‌روزرسانی شد');router.refresh();
  }catch(cause){setError(cause instanceof Error?cause.message:'ثبت تغییر انجام نشد.');}finally{setBusy(false);}
 }
 return <><div className="flex flex-wrap gap-2">{record.deleted_at?<button className="btn-secondary btn-sm" onClick={()=>open('restore')}>بازیابی {noun}</button>:<><button className="btn-secondary btn-sm" onClick={()=>open('edit')}>ویرایش {noun}</button><button className="btn-ghost btn-sm text-red-600" onClick={()=>open('delete')}>حذف {noun}</button></>}</div><Modal open={mode!==null} onClose={()=>{if(!busy)setMode(null);}} title={(mode==='delete'?'حذف':mode==='restore'?'بازیابی':'ویرایش')+' '+noun+' '+toFaDigits(record.id)}>
  <form className="space-y-4" onSubmit={event=>{event.preventDefault();void submit();}}><fieldset className="space-y-3" disabled={busy}>
   {mode==='delete'?<><p className="text-sm leading-7">این رکورد از فهرست جاری حذف می‌شود؛ سوابق، ارجاع‌ها و مدارک باقی می‌مانند و بازیابی ممکن است. گارانتی دارای درخواست باز قابل حذف نیست.</p><Field label="دلیل حذف *"><textarea className="input" required minLength={3} maxLength={1000} aria-label="دلیل حذف *" value={reason} onChange={event=>setReason(event.target.value)}/></Field></>:mode==='restore'?<><p className="text-sm leading-7">رکورد با همان تاریخ‌ها و وضعیت قبلی بازیابی می‌شود؛ بازیابی به معنی تمدید گارانتی نیست.</p>{record.deletion_reason&&<p className="text-sm">دلیل حذف قبلی: {record.deletion_reason}</p>}</>:isClaim?<><Field label="دلیل درخواست *"><textarea className="input" required minLength={3} maxLength={4000} aria-label="دلیل درخواست *" value={reason} onChange={event=>setReason(event.target.value)}/></Field><Field label="وضعیت درخواست"><select aria-label={isClaim?'وضعیت درخواست':'وضعیت'} className="input" value={status} onChange={event=>setStatus(event.target.value)}>{Object.entries(CLAIM_STATUSES).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></Field><Field label="نتیجه رسیدگی"><textarea className="input" required={['resolved','rejected'].includes(status)} maxLength={4000} aria-label="نتیجه رسیدگی" value={resolution} onChange={event=>setResolution(event.target.value)}/></Field><Field label="هزینه درخواست (ریال)"><input className="input" type="number" required min={0} step={1} value={cost} onChange={event=>setCost(event.target.value)}/></Field></>:<><p className="text-xs leading-6 text-zinc-500">مشتری و اسناد مبنا برای حفظ سابقه قابل جابه‌جایی نیستند. برای صدور مستقل، گارانتی تازه بسازید.</p><div className="grid gap-3 sm:grid-cols-2"><Field label="شروع پوشش"><JalaliDatePicker value={start} onChange={setStart}/></Field><Field label="پایان پوشش"><JalaliDatePicker value={end} onChange={setEnd}/></Field></div><Field label="وضعیت"><select aria-label={isClaim?'وضعیت درخواست':'وضعیت'} className="input" value={status} onChange={event=>setStatus(event.target.value)}><option value="active">فعال</option><option value="cancelled">لغو پوشش</option></select></Field><Field label="شرایط"><textarea className="input" maxLength={4000} aria-label="شرایط" value={terms} onChange={event=>setTerms(event.target.value)}/></Field><Field label="موارد تحت پوشش"><textarea className="input" maxLength={4000} aria-label="موارد تحت پوشش" value={covered} onChange={event=>setCovered(event.target.value)}/></Field><Field label="موارد خارج از پوشش"><textarea className="input" maxLength={4000} aria-label="موارد خارج از پوشش" value={excluded} onChange={event=>setExcluded(event.target.value)}/></Field></>}
   {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}<div className="flex flex-wrap justify-end gap-2"><button type="button" className="btn-secondary" onClick={()=>setMode(null)}>انصراف</button><button type="submit" className={mode==='delete'?'btn-danger':'btn-primary'}>{busy?'در حال ذخیره…':mode==='delete'?'تأیید حذف':mode==='restore'?'تأیید بازیابی':'ذخیره تغییرات'}</button></div>
  </fieldset></form>
 </Modal></>;
}

const KIND_FA: Record<string, string> = { repair: "گارانتی تعمیر", part: "گارانتی قطعه", sale: "گارانتی فروش" };

export function NewWarrantyButton({ customers, tickets }: { customers: Customer[]; tickets: Ticket[] }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState("repair");
  const [customerId, setCustomerId] = useState("");
  const [ticketId, setTicketId] = useState("");
  const [days, setDays] = useState("90");
  const [terms, setTerms] = useState("گارانتی تعمیر مطابق شرایط استاندارد شرکت");

  const submit = async () => {
    if (!customerId) { toast("انتخاب مشتری الزامی است.", "error"); return; }
    setBusy(true);
    try {
      await postFinancial('/api/warranties',{kind,customer_id:Number(customerId),ticket_id:ticketId?Number(ticketId):null,days:Number(days),terms});
      toast("گارانتی صادر شد");
      setOpen(false);
      router.refresh();
    } catch (e: any) {
      toast(e.message ?? "صدور گارانتی ناموفق بود", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button className="btn-primary btn-sm" onClick={() => setOpen(true)}>+ صدور گارانتی دستی</button>
      <Modal open={open} onClose={() => setOpen(false)} title="صدور گارانتی">
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="نوع گارانتی">
              <SearchableSelect className="input w-full" value={kind} onChange={(e) => setKind(e.target.value)}>
                {Object.entries(KIND_FA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </SearchableSelect>
            </Field>
            <Field label="مدت (روز)">
              <input type="number" className="input w-full" value={days} min={1} onChange={(e) => setDays(e.target.value)} />
            </Field>
          </div>
          <Field label="مشتری *">
            <SearchableSelect className="input w-full" value={customerId} onChange={(e) => { setCustomerId(e.target.value); setTicketId(""); }}>
              <option value="">— انتخاب مشتری —</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.first_name} {c.last_name}</option>)}
            </SearchableSelect>
          </Field>
          <Field label="پذیرش مرتبط (اختیاری)">
            <SearchableSelect className="input w-full" value={ticketId} onChange={(e) => setTicketId(e.target.value)}>
              <option value="">— بدون پذیرش —</option>
              {(customerId ? tickets.filter((t) => t.customer_id === Number(customerId)) : tickets).map((t) => (
                <option key={t.id} value={t.id}>{t.number}</option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label="شرایط گارانتی">
            <textarea className="input w-full min-h-20" value={terms} onChange={(e) => setTerms(e.target.value)} />
          </Field>
          <div className="flex gap-2 justify-end pt-2">
            <button className="btn-secondary btn-sm" onClick={() => setOpen(false)}>انصراف</button>
            <button className="btn-primary btn-sm" disabled={busy} onClick={submit}>{busy ? "در حال ثبت…" : "صدور گارانتی"}</button>
          </div>
        </div>
      </Modal>
    </>
  );
}

export function ClaimButton({ warranties }: { warranties: WarrantyRow[] }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [warrantyId, setWarrantyId] = useState("");
  const [reason, setReason] = useState("");
  const [cost, setCost] = useState("0");

  const submit = async () => {
    if (!warrantyId || !reason.trim()) { toast("انتخاب گارانتی و نوشتن دلیل الزامی است.", "error"); return; }
    setBusy(true);
    try {
      await postFinancial('/api/warranties/claims',{warranty_id:Number(warrantyId),reason:reason.trim(),cost:parseMoneyInput(cost||'0',undefined,true)});
      toast("درخواست گارانتی ثبت شد");
      setOpen(false);
      setWarrantyId(""); setReason(""); setCost("0");
      router.refresh();
    } catch (e: any) {
      toast(e.message ?? "ثبت درخواست ناموفق بود", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button className="btn-secondary btn-sm" onClick={() => setOpen(true)}>+ ثبت درخواست گارانتی</button>
      <Modal open={open} onClose={() => setOpen(false)} title="ثبت درخواست گارانتی">
        <div className="space-y-3">
          <Field label="گارانتی *">
            <SearchableSelect className="input w-full" value={warrantyId} onChange={(e) => setWarrantyId(e.target.value)}>
              <option value="">— انتخاب گارانتی فعال —</option>
              {warranties.map((w) => (
                <option key={w.id} value={w.id}>
                  #{toFaDigits(String(w.id))} · {KIND_FA[w.kind] ?? w.kind} · {w.customer}{w.ticket_number ? ` · ${w.ticket_number}` : ""}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label="دلیل درخواست *">
            <textarea className="input w-full min-h-20" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثلاً: همان ایراد قبلی بعد از یک هفته برگشت…" />
          </Field>
          <Field label="هزینه برآوردی (تومان)" hint="اگر ایراد مشمول گارانتی نباشد، این مبلغ از مشتری گرفته می‌شود.">
            <input type="number" className="input w-full" value={cost} min={0} onChange={(e) => setCost(e.target.value)} />
          </Field>
          <div className="flex gap-2 justify-end pt-2">
            <button className="btn-secondary btn-sm" onClick={() => setOpen(false)}>انصراف</button>
            <button className="btn-primary btn-sm" disabled={busy} onClick={submit}>{busy ? "در حال ثبت…" : "ثبت درخواست"}</button>
          </div>
        </div>
      </Modal>
    </>
  );
}
