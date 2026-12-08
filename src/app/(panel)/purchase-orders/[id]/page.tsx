import {TableScroll} from '@/components/table-scroll';
import {PrintProfileSections} from '@/components/document-profile';
import {PrintButton} from '@/app/(panel)/customers/[id]/statement/print-button';
import { requirePageAccess } from "@/lib/page-access";
import Link from "next/link";
import { notFound } from "next/navigation";

import { fmtMoney, fmtDate } from "@/lib/format";
import { PoActions } from "./po-actions";
import { cookies } from "next/headers";

import { BRANCH_COOKIE } from "@/lib/branch";
import { addQuantity } from "@/lib/money";

import {postgresShellState} from '@/lib/db/pg-shell';
import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {detailPostgresPurchaseOrder} from '@/lib/db/pg-purchasing-read';
import {hasPerm} from '@/lib/perms-shared';

export const dynamic = "force-dynamic";

const PO_STATUS_FA: Record<string, string> = {
  draft: "پیش‌نویس", sent: "ارسال‌شده", partially_received: "دریافت جزئی", received: "دریافت کامل", cancelled: "لغوشده",
};

export default async function PODetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePageAccess("/purchase-orders/[id]");
  const { id } = await params;
  const {po,items,receipts,linkedInvoice,canInvoice}=await(async()=>{
  {
    const store=await cookies(),token=store.get('repaid_session')?.value,state=await postgresShellState(token,store.get(BRANCH_COOKIE)?.value),{database,schema}=await readyApplicationPostgres();
    const data=await detailPostgresPurchaseOrder(database,schema,token,state.scope?.branchId??null,Number(id));if(!data)notFound();
    return {...data,canInvoice:hasPerm(state.permissions,'purchasing.manage')};
  }

// اتصال مالی: فاکتور خرید مرتبط (اگر صادر شده) یا امکان صدور

})();
  const open = items.filter((i) => addQuantity(i.qty, -i.received_qty) > 0);
  const needsReview = po.status === "partially_received" && (po.tax > 0 || po.discount > 0 || po.shipping > 0);
  const receivable = ["received", "partially_received"].includes(String(po.status)) && !needsReview;

  return (
    <div className="mx-auto max-w-4xl p-4 sm:p-6 space-y-4 document-sheet print-area" data-document="purchase-order">
        <PrintProfileSections document="purchase-order" blocks={{
          header: (<>
            <div className="card card-pad">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h1 className="font-mono text-lg font-bold">{po.number}</h1>
                  <div className="text-sm text-zinc-500">
                    <Link href={`/suppliers/${po.supplier_id}`} className="hover:underline">{po.supplier_name}</Link>
                    {" · "}ثبت {fmtDate(po.date)}{" · "}تحویل مورد انتظار {po.expected_date?fmtDate(po.expected_date):'تعیین نشده'}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <PrintButton label="چاپ / PDF"/>
                    {linkedInvoice ? (
                      <Link href={`/invoices/${linkedInvoice.id}`} className="badge-blue no-underline">فاکتور خرید {linkedInvoice.number}</Link>
                    ) : canInvoice && receivable ? (
                      <Link href={`/invoices/new?po=${po.id}`} className="btn-secondary btn-sm no-underline">صدور فاکتور خرید</Link>
                    ) : needsReview ? <span className="text-xs text-amber-600">تخصیص مالیات، تخفیف و حملِ دریافت جزئی نیازمند بررسی مالی است.</span> : !linkedInvoice && po.status !== "cancelled" ? (
                      <span className="text-xs text-zinc-400">فاکتور خرید پس از «دریافت کالا» از همین‌جا صادر می‌شود.</span>
                    ) : null}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-2xl font-bold">{fmtMoney(po.total)}</div>
                  <div className="text-xs text-zinc-400">{PO_STATUS_FA[po.status??''] ?? po.status}</div>
                </div>
              </div>
              {canInvoice && <div className="no-print"><PoActions poId={po.id} status={po.status} openItems={JSON.parse(JSON.stringify(open.map((i) => ({ id: i.id, name: i.part_name ?? i.name, remaining: addQuantity(i.qty, -i.received_qty) }))))} /></div>}
            </div>
          </>),
          party: (<>
            <section className="card card-pad space-y-2 text-sm"><p>ثبت‌کننده: <strong>{po.creator_display_name??'حساب تاریخی'}</strong>{po.creator_account&&<bdi dir="ltr" className="ms-2 text-xs text-zinc-500">{po.creator_account}</bdi>}</p><p>درخواست‌کننده: {po.requester_name??po.creator_display_name??'—'}</p><p>فوریت: <strong>{({normal:'معمولی',high:'مهم',urgent:'فوری'} as Record<string,string>)[po.urgency??'']??'معمولی'}</strong></p>{po.requirements&&<p className="whitespace-pre-wrap break-words leading-7">شرح نیاز خرید: {po.requirements}</p>}{po.notes&&<p className="whitespace-pre-wrap break-words leading-7">یادداشت: {po.notes}</p>}</section>
          </>),
          items: (<>
            <section className="card">
              <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800"><h2 className="section-title">اقلام</h2></div>
              <TableScroll label="اقلام سفارش خرید"><table className="w-full">
                <thead className="border-b border-zinc-200 dark:border-zinc-800">
                  <tr><th className="th">قطعه</th><th className="th">سفارش‌داده‌شده</th><th className="th">دریافت‌شده</th><th className="th">قیمت واحد</th><th className="th">جمع کل</th></tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
                  {items.map((i) => (
                    <tr key={i.id}>
                      <td className="td">{i.part_name ?? i.name}<div className="text-xs text-zinc-400 font-mono">{i.sku}</div></td>
                      <td className="td">{i.qty}</td>
                      <td className="td">
                        <span className={i.received_qty >= i.qty ? "text-emerald-600 font-medium" : ""}>{i.received_qty}</span>
                        {i.received_qty < i.qty && <span className="text-xs text-zinc-400"> ({addQuantity(i.qty, -i.received_qty)} باقی‌مانده)</span>}
                      </td>
                      <td className="td">{fmtMoney(i.unit_cost)}</td>
                      <td className="td font-medium">{fmtMoney(i.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table></TableScroll>
            </section>
          </>),
          totals: (<>
              <div className="px-5 py-3 text-right text-sm text-zinc-500 border-t border-zinc-200 dark:border-zinc-800">
                کالاها {fmtMoney(po.items_total)} · مالیات {fmtMoney(po.tax)} · حمل‌ونقل {fmtMoney(po.shipping)} · <span className="font-semibold text-zinc-900 dark:text-zinc-100">جمع کل {fmtMoney(po.total)}</span>
              </div>
          </>),
          notes: (<>
            {receipts.length > 0 && (
              <section className="card card-pad">
                <h2 className="section-title mb-2">رسیدهای کالا</h2>
                <div className="space-y-1 text-sm">
                  {receipts.map((r) => (
                    <div key={r.id} className="flex justify-between">
                      <span className="font-mono">{r.number}</span>
                      <span className="text-zinc-400">{fmtDate(r.created_at)}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>),
        }}/>
    </div>
  );
}
