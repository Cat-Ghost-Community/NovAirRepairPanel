"use client";

import { SearchableSelect } from "@/components/searchable-select";


import { useState,useRef } from "react";
import { useRouter } from "next/navigation";
import { useToast, Modal, Field } from "@/components/ui";

type Customer = { id: number; first_name: string; last_name: string; mobile: string };

export function SendMessageButton({ customers,templates=[] }: { customers: Customer[];templates?:Array<{id:number;name:string|null;event:string|null;body:string}> }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [channel, setChannel] = useState("sms");
  const [text, setText] = useState("");
  const [templateId,setTemplateId]=useState(''),[ticketNumber,setTicketNumber]=useState('');
  const lock=useRef(false),keys=useRef(new Map<string,string>());

  const submit = async () => {
    if (!customerId || (!templateId&&!text.trim())) { toast("مشتری و متن پیام الزامی است.", "error"); return; }
    if(lock.current)return;lock.current=true;
    setBusy(true);
    const payload=JSON.stringify({customer_id:Number(customerId),body:text.trim(),channel,template_id:templateId?Number(templateId):undefined,ticket_number:ticketNumber.trim()||undefined});let key=keys.current.get(payload);if(!key){key=crypto.randomUUID();keys.current.set(payload,key);}
    try {
      const res = await fetch("/api/messages/send", {
        method: "POST",
        headers: { "content-type": "application/json",'Idempotency-Key':key },
        body: payload,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      toast("پیام در صف ارسال قرار گرفت");
      keys.current.delete(payload);
      setOpen(false);
      setCustomerId(""); setText("");setTemplateId('');setTicketNumber('');
      router.refresh();
    } catch (e: any) {
      toast(e.message ?? "ارسال ناموفق بود", "error");
    } finally {
      lock.current=false;
      setBusy(false);
    }
  };

  return (
    <>
      <button className="btn-primary btn-sm" onClick={() => setOpen(true)}>+ ارسال پیام دستی</button>
      <Modal open={open} onClose={() => setOpen(false)} title="ارسال پیام به مشتری">
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="مشتری *">
              <SearchableSelect className="input w-full" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                <option value="">— انتخاب مشتری —</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.first_name} {c.last_name} {c.mobile ? `· ${c.mobile}` : ""}</option>)}
              </SearchableSelect>
            </Field>
            <Field label="کانال">
              <SearchableSelect className="input w-full" value={channel} onChange={(e) => setChannel(e.target.value)}>
                <option value="sms">پیامک</option>
              </SearchableSelect>
            </Field>
          </div>
          <Field label="متن پیام *">
            <textarea className="input w-full min-h-24" maxLength={2000} readOnly={!!templateId} value={templateId?templates.find(t=>String(t.id)===templateId)?.body??'':text} onChange={(e) => setText(e.target.value)} placeholder="پیام خود را بنویسید…" />
          </Field>
          <label className="block"><span className="label">قالب پیام دستی</span><select aria-label="قالب پیام دستی" className="input" value={templateId} onChange={e=>setTemplateId(e.target.value)}><option value="">متن آزاد</option>{templates.map(t=><option value={t.id} key={t.id}>{t.name||t.event||t.id}</option>)}</select></label><label className="block"><span className="label">شمارهٔ پذیرش (برای قالب مرتبط با دستگاه)</span><input className="input" dir="ltr" maxLength={80} value={ticketNumber} onChange={e=>setTicketNumber(e.target.value)}/></label>
          <div className="flex gap-2 justify-end pt-2">
            <button className="btn-secondary btn-sm" onClick={() => setOpen(false)}>انصراف</button>
            <button className="btn-primary btn-sm" disabled={busy} onClick={submit}>{busy ? "در حال ارسال…" : "ارسال"}</button>
          </div>
        </div>
      </Modal>
    </>
  );
}
