import {postgresCookieBranch} from '@/lib/db/pg-branch';
import type {Session} from '@/lib/auth';

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresInvoicePages} from '@/lib/db/pg-invoice-pages';
import {TableScroll} from '@/components/table-scroll';
import { requirePageAccess } from "@/lib/page-access";
import Link from "next/link";
import { notFound } from "next/navigation";

import { fmtMoney,fmtMoneyNumber,currencyUnitLabel, fmtDate, fmtDateTime, toFaDigits } from "@/lib/format";
import { InvStatusBadge } from "@/app/(panel)/repairs/[id]/workspace-client";
import { PrintButton } from "./print-button";
import { InstallmentsPanel } from "./installments-panel";
import { DueDateEditor } from "./due-date-editor";
import { Breadcrumb } from "@/components/breadcrumb";

import { cookies } from "next/headers";
import { RefundButton } from "./refund-button";
import { AutoPrint, InvoiceActions } from "./invoice-actions";
import { BRANCH_COOKIE } from "@/lib/branch";

import {DocumentBrand,DocumentSections} from '@/components/document-print';
import {documentTemplate,orderedDocumentFields} from '@/lib/document-template';

import {chargeKindLabel} from '@/lib/charge-category';
import {customerDisplayName} from '@/lib/customer-identity';
import {multiplyRial} from '@/lib/money';

export const dynamic = "force-dynamic";

const METHOD_FA: Record<string, string> = { cash: "نقد", card: "کارتخوان", transfer: "حواله", cheque: "چک", check: "چک", credit: "نسیه", online: "آنلاین" };
const TYPE_FA: Record<string, string> = { purchase: "فاکتور خرید", sale: "فاکتور فروش", repair: "فاکتور تعمیر دستگاه" };

export default async function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session=await requirePageAccess('/invoices/[id]'),cookieStore=await cookies(),{id}=await params;
  const {inv,items,payments,checks,refunds,installments,documentSettings,shop,obligation,canRefund,canEdit,canPay,canConfirm,canManage,canViewHistory,canViewSale}=await loadInvoice(session,cookieStore,id);
  const type = (inv.type ?? "repair") as string;
  const isPurchase = type === "purchase";
  const refundedByPayment = new Map<number, number>();
  for (const r of refunds) refundedByPayment.set(Number(r.payment_id), (refundedByPayment.get(Number(r.payment_id)) ?? 0) + Number(r.amount ?? 0));
  const inPayments = payments.filter((p) => p.direction !== "out");
  const outPayments = payments.filter((p) => p.direction === "out");
  const balance = obligation.effective_total - inv.paid;
  const lineDiscTotal = items.reduce((s: number, i: any) => s + Number(i.line_discount ?? 0), 0);
  const columns=orderedDocumentFields('invoice',documentTemplate(documentSettings.print_template,'invoice'))
    .filter(field=>!field.hidden&&(field.id!=='discount'||lineDiscTotal>0));
  const moneyColumns=new Set(['unitPrice','discount','lineTotal']);
  const endDisc = Math.max(0, Number(inv.discount ?? 0) - lineDiscTotal);
  const partyName = isPurchase ? inv.supplier_name ?? "—" : inv.company || customerDisplayName(inv);

  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-6">
      <AutoPrint />
      <div className="no-print">
        <Breadcrumb items={[{ label: "فاکتورها", href: "/invoices" }, { label: inv.number }]} />
      </div>
      <div className="document-actions no-print mb-4 flex flex-wrap items-center gap-2">
        <Link href="/invoices" className="btn-ghost btn-sm">← فاکتورها</Link>
        {canViewHistory&&inv.status!=='draft'&&<Link href={`/finance/accounting?section=events&event_source=invoice&event_source_id=${inv.id}`} className="btn-secondary btn-sm">رویداد حسابداری</Link>}
        {canEdit&&inv.status!=='draft'&&inv.status!=='cancelled'&&<Link href={`/returns?invoice_id=${inv.id}`} className="btn-secondary btn-sm">مرجوعی و اعتبارنامه</Link>}
        {canEdit&&inv.type!=='purchase'&&inv.status!=='draft'&&inv.status!=='cancelled'&&<Link href={`/returns/services?invoice_id=${inv.id}`} className="btn-secondary btn-sm">اصلاح مالی خدمات</Link>}
        <span className={`badge ${isPurchase ? "badge-amber" : type === "sale" ? "badge-blue" : "badge-purple"}`}>{TYPE_FA[type] ?? type}</span>
        <span className="flex-1" />
        <InvoiceActions
          invoiceId={inv.id}
          status={inv.status}
          type={type}
          balance={balance}
          canPay={canPay}
          canEdit={canEdit}
          canConfirm={canConfirm}
        />
        <PrintButton />
      </div>

      <div className="card card-pad print-area document-sheet" data-document="invoice">
        <DocumentSections kind="invoice" settings={documentSettings} blocks={{
          header: (<>
              <div className="document-head flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <DocumentBrand name={shop} settings={documentSettings}/>
                  {inv.branch_name && <div className="mt-2 text-xs text-zinc-500">{inv.branch_name}</div>}
                </div>
                <div className="text-left">
                  <div className="text-xs font-semibold text-zinc-500">{TYPE_FA[type] ?? type}</div>
                  <h1 className="font-mono text-xl font-bold" dir="ltr">{inv.number}</h1>
                  <div className="mt-1"><InvStatusBadge status={inv.status} /></div>
                  {inv.status === "cancelled" && inv.cancel_reason && <div className="mt-1 text-xs text-red-500">دلیل لغو: {inv.cancel_reason}</div>}
                  <div className="mt-2 text-xs text-zinc-500">
                    <div>تاریخ: {fmtDate(inv.date)}</div>
                    {!isPurchase && <div>موعد تسویه: {fmtDate(inv.due_date)} <DueDateEditor invoiceId={inv.id} current={inv.due_date} /></div>}
                    {inv.ticket_number && (
                      <div>
                        پذیرش <span className="font-mono">{inv.ticket_number}</span>
                        {(inv.device_brand||inv.device_model) ? <span> — {inv.device_brand} {inv.device_model}</span> : null}
                      </div>
                    )}
                    {isPurchase && inv.external_number && <div>شماره فاکتور تأمین‌کننده: <span className="ltr-num" dir="ltr">{inv.external_number}</span></div>}
                    {inv.sale_number && (
                      <div>
                        مرجع: فروش صندوق {canViewSale&&inv.sale_id?<Link className="font-mono underline" href={`/sales/${inv.sale_id}`}>{inv.sale_number}</Link>:<bdi>{inv.sale_number}</bdi>}
                      </div>
                    )}
                    {inv.po_number && (
                      <div>
                        مرجع: سفارش خرید <Link className="font-mono underline" href={`/purchase-orders/${inv.purchase_order_id}`}>{inv.po_number}</Link>
                      </div>
                    )}
                    {inv.employee_name && <div>{isPurchase ? "مسئول خرید" : "مسئول"}: {inv.employee_name}</div>}
                  </div>
                </div>
              </div>

              {inv.status==='draft'&&<p className="mt-4 border border-zinc-400 p-2 text-sm font-semibold">پیش‌نویس — این سند هنوز نهایی نشده است.</p>}
          </>),
          party: (<>
              <div className="mt-5 grid gap-4 border-t border-zinc-200 pt-4 sm:grid-cols-2 dark:border-zinc-800">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-zinc-400">{isPurchase ? "تأمین‌کننده" : "صورتحساب برای"}</div>
                  <div className="mt-1 text-sm font-medium">{partyName}</div>
                  {isPurchase
                    ? inv.supplier_address && <div className="text-xs text-zinc-500">{inv.supplier_address}</div>
                    : inv.address && <div className="text-xs text-zinc-500">{inv.address}، {inv.city}</div>}
                  {!isPurchase && inv.mobile && <div className="text-xs text-zinc-500 ltr-num" dir="ltr">{inv.mobile}</div>}
                </div>
                <div className="sm:text-left">
                  <div className="text-xs font-semibold uppercase tracking-wide text-zinc-400">{isPurchase ? "مانده پرداخت" : "مانده حساب"}</div>
                  <div className={`text-2xl font-bold ${balance > 0 ? "text-amber-600" : "text-emerald-600"}`}>{fmtMoney(Math.max(0, balance))}</div>
                </div>
              </div>
          </>),
          items: (<>
              <TableScroll label="اقلام فاکتور"><table className="mt-5 w-full border-t border-zinc-200 dark:border-zinc-800">
                <thead className="print-repeat">
                  <tr className="hidden print:table-row"><th colSpan={columns.length} className="text-right text-xs">{TYPE_FA[type]??type} · <bdi dir="ltr">{inv.number}</bdi></th></tr>
                  <tr className="border-b border-zinc-200 dark:border-zinc-800">
                    {columns.map(column=><th key={column.id} className="th" scope="col" data-print-field={column.id}>
                      {column.title}{moneyColumns.has(column.id)&&<span className="block text-xs">({currencyUnitLabel()})</span>}
                    </th>)}
                  </tr>
                </thead>
                <tbody>
                  {items.map(i=>{
                    const cells:Partial<Record<(typeof columns)[number]['id'],React.ReactNode>>={
                      description:<>{i.name}{i.sku&&<bdi className="ms-1 text-[10px] text-zinc-500" dir="ltr">{i.sku}</bdi>}</>,
                      kind:chargeKindLabel(i.kind,type),
                      quantity:toFaDigits(i.qty),
                      unitPrice:fmtMoneyNumber(i.unit_price),
                      discount:Number(i.line_discount??0)>0?`−${fmtMoneyNumber(i.line_discount)}`:'—',
                      lineTotal:fmtMoneyNumber(i.total??Math.max(0,multiplyRial(i.unit_price,i.qty)-Number(i.line_discount??0))),
                    };
                    return (
                    <tr key={i.id} className="border-b border-zinc-100 dark:border-zinc-800/60">
                      {columns.map(column=><td key={column.id} className={`td${moneyColumns.has(column.id)?' document-money':''}${column.id==='lineTotal'?' font-semibold':''}`}>{cells[column.id]}</td>)}
                    </tr>
                  );})}
                </tbody>
              </table></TableScroll>
          </>),
          totals: (<>
              <div className="document-totals print-avoid-break mt-4 mr-auto max-w-56 space-y-1 text-sm">
                <div className="flex justify-between"><span className="text-zinc-500">جمع اقلام</span><span>{fmtMoney(inv.subtotal)}</span></div>
                {lineDiscTotal > 0 && <div className="flex justify-between"><span className="text-zinc-500">تخفیف اقلام</span><span>−{fmtMoney(lineDiscTotal)}</span></div>}
                {endDisc > 0 && <div className="flex justify-between"><span className="text-zinc-500">تخفیف فاکتور</span><span>−{fmtMoney(endDisc)}</span></div>}
                <div className="flex justify-between"><span className="text-zinc-500">مالیات و عوارض</span><span>{fmtMoney(inv.tax)}</span></div>
                <div className="flex justify-between border-t border-zinc-200 pt-1 font-bold dark:border-zinc-800"><span>{obligation.credit_total?'اصل مبلغ فاکتور':'مبلغ قابل پرداخت'}</span><span>{fmtMoney(inv.total)}</span></div>
                {obligation.credit_total>0&&<><div className="flex justify-between gap-2"><span>اعتبارنامه‌های قطعی</span><span>{fmtMoney(obligation.credit_total)}</span></div><div className="flex justify-between gap-2 font-bold"><span>تعهد خالص پس از اعتبارنامه</span><span>{fmtMoney(obligation.effective_total)}</span></div></>}
                <div className="flex justify-between text-emerald-600"><span>{isPurchase ? "پرداخت‌شده" : "دریافت‌شده"}</span><span>{fmtMoney(inv.paid)}</span></div>
              </div>
          </>),
          payments: (<>
              {payments.length > 0 && (
                <div className="print-avoid-break mt-5 border-t border-zinc-200 pt-3 dark:border-zinc-800">
                  <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-400">
                    {isPurchase ? "سابقهٔ پرداخت" : "سابقهٔ دریافت"}
                  </div>
                  {inPayments.map((p) => {
                    const refundable = Number(p.amount) - (refundedByPayment.get(Number(p.id)) ?? 0);
                    return (
                      <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-0.5 text-sm">
                        <span className="text-zinc-500">
                          {fmtDateTime(p.created_at)} · {METHOD_FA[p.method??''] ?? p.method}
                          {p.reference ? ` · ${p.reference}` : ""}
                        </span>
                        <span className="flex items-center gap-2">
                          <span className="font-medium">{fmtMoney(p.amount)}</span>
                          {canRefund && <RefundButton paymentId={Number(p.id)} refundable={refundable} method={String(p.method ?? "cash")} />}
                        </span>
                      </div>
                    );
                  })}
                  {refunds.map((r) => (
                    <div key={r.id} className="flex justify-between text-sm text-red-600">
                      <span className="text-zinc-500">بازگشت وجه · {r.reason ?? ""}</span>
                      <span className="font-medium">−{fmtMoney(r.amount)}</span>
                    </div>
                  ))}
                </div>
              )}

              {isPurchase && outPayments.length > 0 && (
                <div className="print-avoid-break mt-3 border-t border-zinc-200 pt-3 dark:border-zinc-800">
                  <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-400">پرداخت‌های انجام‌شده</div>
                  {outPayments.map((p) => (
                    <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-0.5 text-sm">
                      <span className="text-zinc-500">
                        {fmtDateTime(p.created_at)} · {METHOD_FA[p.method??''] ?? p.method}
                        {p.reference ? ` · ${p.reference}` : ""}
                      </span>
                      <span className="font-medium">{fmtMoney(p.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
          </>),
          checks: (<>
              {checks.length > 0 && (
                <div className="print-avoid-break mt-3 border-t border-zinc-200 pt-3 dark:border-zinc-800">
                  <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-400">چک‌های مرتبط</div>
                  {checks.map((ch) => (
                    <div key={ch.id} className="flex flex-wrap items-center justify-between gap-2 py-0.5 text-sm">
                      <span className="text-zinc-500">
                        {ch.kind === "issued" ? "چک پرداختی" : "چک دریافتی"} · {ch.bank_name ?? "—"} · سرسید {fmtDate(ch.due_date)}
                      </span>
                      <span className="font-medium">{fmtMoney(ch.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
          </>),
          notes: (<>
              {inv.notes && <p className="mt-4 text-xs text-zinc-500">یادداشت: {inv.notes}</p>}
          </>),
          signature: (<>
              {(type === "repair" || type === "sale") && (
                <div className="document-signature-lines print-signatures mt-10 grid grid-cols-2 gap-8 text-xs text-zinc-400">
                  <div className="border-t border-dashed border-zinc-300 pt-2 dark:border-zinc-700">امضای مشتری / تحویل‌گیرنده</div>
                  <div className="border-t border-dashed border-zinc-300 pt-2 dark:border-zinc-700">مهر و امضای فروشنده</div>
                </div>
              )}
              {isPurchase && (
                <div className="document-signature-lines print-signatures mt-10 grid grid-cols-2 gap-8 text-xs text-zinc-400">
                  <div className="border-t border-dashed border-zinc-300 pt-2 dark:border-zinc-700">تحویل‌گیرندهٔ انبار</div>
                  <div className="border-t border-dashed border-zinc-300 pt-2 dark:border-zinc-700">مهر و امضای تأمین‌کننده</div>
                </div>
              )}
          </>),
          terms: (<>
              <p className="mt-6 border-t border-zinc-200 pt-3 text-xs text-zinc-400 dark:border-zinc-800">
                {type === "repair"
                  ? `با تشکر از انتخاب ${shop}. تعمیرات مشمول گارانتی درج‌شده در سند پذیرش است. این فاکتور را برای پیگیری گارانتی نگه دارید.`
                  : type === "sale"
                    ? `با تشکر از خرید شما از ${shop}. کالاهای دارای گارانتی با ارائهٔ همین فاکتور پیگیری می‌شوند.`
                    : `سند خرید از تأمین‌کننده — مبنای تسویهٔ مالی و ورود کالا به انبار ${shop}.`}
              </p>
          </>),
        }}/>
      </div>

      {!isPurchase && (
        <div className="no-print mt-5">
          <InstallmentsPanel
            invoiceId={inv.id}
            balance={balance}
            canManage={canManage} canReceive={canPay} canViewHistory={canViewHistory}
            installments={installments.map((i: any) => ({ id: i.id, seq: i.seq, amount: i.amount, paid_amount: i.paid_amount, due_date: i.due_date, status: i.status,legacy_review:i.legacy_review }))}
          />
        </div>
      )}
    </div>
  );
}

async function loadInvoice(session:Session,cookieStore:Awaited<ReturnType<typeof cookies>>,id:string){
 {const app=await readyApplicationPostgres();try{return await new PostgresInvoicePages(app.database,app.schema).detail(cookieStore.get('repaid_session')?.value,await postgresCookieBranch(app.database,app.schema,session,cookieStore.get(BRANCH_COOKIE)?.value),Number(id));}catch(error){if((error as {status?:number}).status===404)notFound();throw error;}}

}
