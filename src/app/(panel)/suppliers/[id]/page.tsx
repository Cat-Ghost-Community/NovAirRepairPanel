import {postgresCookieBranch} from '@/lib/db/pg-branch';
import type {Session} from '@/lib/auth';

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresSupplierPages} from '@/lib/db/pg-supplier-pages';
import { requirePageAccess } from "@/lib/page-access";
import Link from "next/link";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { fmtMoney, fmtDate, faQty } from "@/lib/format";

import { SupplierPurchaseList } from "./purchase-list-panel";
import { BRANCH_COOKIE } from "@/lib/branch";

export const dynamic = "force-dynamic";

const PO_STATUS: Record<string, string> = {
  draft: "badge-gray", sent: "badge-blue", partially_received: "badge-amber", received: "badge-green", cancelled: "badge-gray",
};

export default async function SupplierDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session=await requirePageAccess('/suppliers/[id]'),cookieStore=await cookies(),{id}=await params;
  const {s,pos,parts,purchaseListCount,canEdit,canOrder,purchaseTotal}=await loadSupplier(session,cookieStore,id);

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6 space-y-4">
      <div className="card card-pad">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold">{s.name}</h1>
            <div className="contact-details mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-zinc-500">
              {s.contact_person && <span>{s.contact_person}</span>}
              {s.phone && <span>{s.phone}</span>}
              {s.email && <span>{s.email}</span>}
            </div>
            {s.address && <div className="text-sm text-zinc-400 mt-0.5">{s.address}</div>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href={`/purchase-orders/new?supplier_id=${s.id}`} className="btn-primary btn-sm">+ سفارش خرید</Link>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 sm:grid-cols-5 gap-3 border-t border-zinc-200 dark:border-zinc-800 pt-3 text-sm">
          <div><div className="text-xs text-zinc-400">شرایط پرداخت</div><div>{s.payment_terms ?? "—"}</div></div>
          <div><div className="text-xs text-zinc-400">سقف اعتبار</div><div>{s.credit_limit ? fmtMoney(s.credit_limit) : "—"}</div></div>
          <div><div className="text-xs text-zinc-400">جمع خریدها</div><div>{fmtMoney(purchaseTotal)}</div></div>
          <div><div className="text-xs text-zinc-400">قطعات تأمین‌شده</div><div>{faQty(parts.length)}</div></div>
          <div>
            <div className="text-xs text-zinc-400">لیست خرید</div>
            <div className={purchaseListCount > 0 ? "font-medium text-amber-600 dark:text-amber-400" : ""}>
              {purchaseListCount > 0 ? `${faQty(purchaseListCount)} قلم` : "—"}
            </div>
          </div>
        </div>
      </div>

      <SupplierPurchaseList
        supplierId={Number(s.id)}
        canEdit={canEdit}
        canOrder={canOrder}
        supplierName={String(s.name)}
      />

      <section className="card">
        <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800"><h2 className="section-title">سفارش‌های خرید</h2></div>
        {pos.length === 0 ? (
          <p className="px-5 py-6 text-sm text-zinc-400">هنوز سفارش خریدی ثبت نشده است.</p>
        ) : (
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
            {pos.map((po) => (
              <Link key={po.id} href={`/purchase-orders/${po.id}`} className="flex items-center justify-between px-5 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                <span>
                  <span className="font-mono text-[13px] font-medium">{po.number}</span>
                  <span className="text-xs text-zinc-400"> · {fmtDate(po.date)} · expected {fmtDate(po.expected_date)}</span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="text-sm font-medium">{fmtMoney(po.total)}</span>
                  <span className={PO_STATUS[po.status??''] ?? "badge-gray"}>{(po.status??'').replace("_", " ")}</span>
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800"><h2 className="section-title">قطعات تأمین‌شده</h2></div>
        <div className="p-3 grid sm:grid-cols-2 gap-2">
          {parts.map((p) => (
            <Link key={p.id} href={`/parts/${p.id}`} className="rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-sm hover:border-brand-400">
              {p.name} <span className="text-zinc-400 text-xs font-mono">{p.sku}</span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}

async function loadSupplier(session:Session,cookieStore:Awaited<ReturnType<typeof cookies>>,id:string){
 {const app=await readyApplicationPostgres();try{return await new PostgresSupplierPages(app.database,app.schema).detail(cookieStore.get('repaid_session')?.value,await postgresCookieBranch(app.database,app.schema,session,cookieStore.get(BRANCH_COOKIE)?.value),Number(id));}catch(error){if((error as {status?:number}).status===404)notFound();throw error;}}

}
