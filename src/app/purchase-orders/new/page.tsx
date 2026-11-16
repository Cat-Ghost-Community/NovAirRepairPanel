"use client";

import { SearchableSelect } from "@/components/searchable-select";


import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useToast, EmptyState } from "@/components/ui";
import { fmtMoney, toFaDigits, parseMoneyInput, moneyDisplayValue, getCurrencyUnit } from "@/lib/format";
import { multiplyRial, percentRial, sumRial } from "@/lib/money";
import { postFinancial } from "@/lib/financial-client";

export default function NewPOPage() {
  const router = useRouter();
  const sp = useSearchParams();
  const toast = useToast();
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [parts, setParts] = useState<any[]>([]);
  const [supplierId, setSupplierId] = useState(sp.get("supplier_id") ?? "");
  const [customSupplier,setCustomSupplier]=useState(''),[requesterName,setRequesterName]=useState(''),[urgency,setUrgency]=useState('normal'),[requirements,setRequirements]=useState('');
  const [expected, setExpected] = useState("");
  const [shipping, setShipping] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Array<{ part_id: string;name?:string; qty: number; unit_cost: number;unit_cost_input?:string }>>([]);
  const [busy, setBusy] = useState(false);
  const [taxRate, setTaxRate] = useState<number | null>(null);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError("");
    const get = async (url: string) => {
      const response = await fetch(url, { signal: controller.signal });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "بارگذاری اطلاعات خرید انجام نشد.");
      return body;
    };
    Promise.all([get("/api/suppliers"), get("/api/parts"), get("/api/invoices/config")])
      .then(([supplierData, partData, config]) => {
        if (controller.signal.aborted) return;
        setSuppliers(supplierData.suppliers ?? []);
        setParts(partData.parts ?? []);
        setTaxRate(config.tax_rate);
      }).catch(error => { if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : "بارگذاری اطلاعات خرید انجام نشد."); });
    return () => controller.abort();
  }, [reload]);

  const addLine = () => setLines([...lines, { part_id: "", qty: 1, unit_cost: 0 }]);
  const setLine = (i: number, patch: any) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const removeLine = (i: number) => setLines(lines.filter((_, j) => j !== i));

  let totals: { items: number; tax: number; shipping: number; total: number } | null = null;
  let pricedLines:typeof lines|null=null;
  try {
    pricedLines=lines.map(line=>({...line,unit_cost:line.unit_cost_input===undefined?line.unit_cost:parseMoneyInput(line.unit_cost_input||'0',undefined,true)}));
    const items = sumRial(pricedLines.map(line => multiplyRial(line.unit_cost, line.qty)));
    const tax = percentRial(items, taxRate ?? 0);
    const freight = parseMoneyInput(shipping||'0',undefined,true);
    totals = { items, tax, shipping: freight, total: sumRial([items, tax, freight]) };
  } catch { /* Invalid input is shown below and cannot be submitted. */ }

  const submit = async (send: boolean) => {
    if (taxRate == null || !totals || !pricedLines || loadError) { toast("اطلاعات مالی یا مبلغ سفارش معتبر نیست؛ ابتدا خطا را برطرف کنید.", "error"); return; }
    setBusy(true);
    try {
      const data = await postFinancial<{ id: number; number: string }>("/api/purchase-orders", {
          supplier_id: supplierId==='custom'?null:Number(supplierId),supplier_name:supplierId==='custom'?customSupplier.trim():undefined,requester_name:requesterName,urgency,requirements,
          expected_date: expected || null,
          shipping: totals.shipping,
          expected_total: totals.total,
          notes,
          send,
          items: pricedLines.map((l) => {
            const p = parts.find((x) => String(x.id) === l.part_id);
            return { part_id: l.part_id?Number(l.part_id):null, name: p?.name ?? l.name?.trim(), qty: l.qty, unit_cost: l.unit_cost };
          }),
      });
      toast(`${data.number} ثبت شد`);
      router.push(`/purchase-orders/${data.id}`);
    } catch (e: any) {
      toast(e.message, "error");
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl p-4 sm:p-6">
      <h1 className="text-xl font-bold tracking-tight">سفارش خرید جدید</h1>
      {loadError && <div role="alert" className="card card-pad mt-4 text-sm text-red-600">{loadError}<button type="button" className="btn-secondary btn-sm ms-2" onClick={() => setReload(value => value + 1)}>تلاش دوباره</button></div>}
      {taxRate == null && !loadError && <p role="status" className="mt-4 text-sm text-zinc-500">در حال بارگذاری اطلاعات خرید…</p>}
      <div className="card card-pad mt-4 space-y-4">
        <div className="grid sm:grid-cols-3 gap-3">
          <div>
            <label className="label" htmlFor="sup">تأمین‌کننده *</label>
            <SearchableSelect id="sup" className="input" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">انتخاب تأمین‌کننده…</option>
              <option value="custom">ورود نام تأمین‌کنندهٔ جدید…</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </SearchableSelect>
          </div>
          <div><label className="label" htmlFor="exp">تحویل مورد انتظار (اختیاری)</label><input id="exp" type="date" className="input" value={expected} onChange={(e) => setExpected(e.target.value)} /></div>
          <div><label className="label" htmlFor="ship">حمل و نقل ({getCurrencyUnit() === "toman" ? "تومان" : "ریال"})</label><input id="ship" type="number" min="0" step="0.1" className="input" value={shipping} onChange={(e) => setShipping(e.target.value)} /></div>
        </div>

        {supplierId==='custom'&&<label className="block"><span className="label">نام تأمین‌کنندهٔ جدید *</span><input aria-label="نام تأمین‌کنندهٔ جدید *" className="input" value={customSupplier} maxLength={200} onChange={e=>setCustomSupplier(e.target.value)}/><span className="text-xs text-zinc-500">همراه سفارش در فهرست تأمین‌کنندگان ذخیره می‌شود تا دریافت کالا و حسابداری به یک طرف حساب معتبر متصل بماند.</span></label>}
        <div className="grid gap-3 sm:grid-cols-2"><label><span className="label">نام درخواست‌کننده (اختیاری)</span><input aria-label="نام درخواست‌کننده (اختیاری)" className="input" maxLength={120} value={requesterName} onChange={e=>setRequesterName(e.target.value)} placeholder="پیش‌فرض: نام حساب واردشده"/><span className="text-xs text-zinc-500">حساب ثبت‌کننده مستقل از این نام، به‌صورت خودکار در سابقه حفظ می‌شود.</span></label><label><span className="label">فوریت سفارش</span><select aria-label="فوریت سفارش" className="input" value={urgency} onChange={e=>setUrgency(e.target.value)}><option value="normal">معمولی</option><option value="high">مهم</option><option value="urgent">فوری</option></select></label></div>
        <label className="block"><span className="label">شرح نیاز خرید</span><textarea aria-label="شرح نیاز خرید" className="input min-h-20" maxLength={4000} value={requirements} onChange={e=>setRequirements(e.target.value)} placeholder="مشخصات، کاربرد، مدل یا اقلامی که در کاتالوگ ثبت نشده‌اند…"/></label>
        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="label !mb-0">اقلام</span>
            <button className="btn-secondary btn-sm" onClick={addLine}>+ افزودن قلم</button>
          </div>
          <div className="space-y-2">
            {lines.length === 0 && <EmptyState title="قلمی انتخاب نشده است" body="با دکمهٔ افزودن قلم، کالای موردنظر را انتخاب کنید." />}
            {lines.map((l, i) => (
              <div key={i} className="flex flex-wrap gap-2 items-center min-w-0">
                <SearchableSelect className="input flex-1 min-w-0 min-[375px]:min-w-32" value={l.part_id} aria-label="قطعه"
                  onChange={(e) => {
                    const p = parts.find((x) => String(x.id) === e.target.value);
                    setLine(i, { part_id: e.target.value, unit_cost: p ? p.purchase_price || Math.round((p.avg_cost ?? 0)) : 0,unit_cost_input:undefined });
                  }}>
                  <option value="">قلم دستی؛ شرح را وارد کنید…</option>
                  {parts.map((p) => <option key={p.id} value={p.id}>{p.name} — موجودی {toFaDigits(p.stock)}</option>)}
                </SearchableSelect>
                {!l.part_id&&<input className="input flex-1 min-w-32" maxLength={200} aria-label="شرح قلم دستی" placeholder="شرح کالای خارج از فهرست *" value={l.name??''} onChange={e=>setLine(i,{name:e.target.value})}/>}
                <input type="number" min={1} className="input !w-20" value={l.qty} aria-label="تعداد" onChange={(e) => setLine(i, { qty: Number(e.target.value) })} />
                <input type="text" inputMode="decimal" className="input !w-28" value={l.unit_cost_input??moneyDisplayValue(l.unit_cost)} aria-label="قیمت واحد" onChange={(e) => setLine(i,{unit_cost_input:e.target.value})} />
                <button className="btn-ghost btn-sm text-red-600" onClick={() => removeLine(i)} aria-label="حذف ردیف"><X size={13} /></button>
              </div>
            ))}
          </div>
        </div>

        <div className="text-right text-sm space-y-1 border-t border-zinc-200 dark:border-zinc-800 pt-3">
          {totals && taxRate != null ? <><div className="text-zinc-500">کالاها: {fmtMoney(totals.items)} · مالیات ({toFaDigits(taxRate)}٪): {fmtMoney(totals.tax)} · حمل‌ونقل: {fmtMoney(totals.shipping)}</div>
          <div className="text-lg font-bold break-words">جمع کل: {fmtMoney(totals.total)}</div></> : <p role={taxRate == null ? "status" : "alert"} className={taxRate == null ? "text-zinc-500" : "text-red-600"}>{taxRate == null ? "در انتظار اطلاعات مالی…" : "مبلغ، تعداد یا تنظیمات مالی معتبر نیست."}</p>}
        </div>

        <textarea className="input min-h-16" placeholder="یادداشت برای تأمین‌کننده…" value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="یادداشت‌ها" />

        <div className="flex flex-wrap justify-end gap-2">
          <button className="btn-secondary" disabled={busy || taxRate == null || !!loadError || !totals || !supplierId || (supplierId==='custom'&&!customSupplier.trim()) || lines.length === 0||lines.some(l=>(!l.part_id&&!l.name?.trim())||l.qty<=0)} onClick={() => submit(false)}>ذخیره پیش‌نویس</button>
          <button className="btn-primary" disabled={busy || taxRate == null || !!loadError || !totals || !supplierId || (supplierId==='custom'&&!customSupplier.trim()) || lines.length === 0||lines.some(l=>(!l.part_id&&!l.name?.trim())||l.qty<=0)} onClick={() => submit(true)}>ثبت سفارش</button>
        </div>
      </div>
    </div>
  );
}
