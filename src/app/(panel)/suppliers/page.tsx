import {postgresCookieBranch} from '@/lib/db/pg-branch';
import type {Session} from '@/lib/auth';

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresSupplierPages} from '@/lib/db/pg-supplier-pages';
import { BRANCH_COOKIE } from '@/lib/branch';
import { requirePageAccess } from "@/lib/page-access";
import { fmtMoney, toFaDigits } from "@/lib/format";
import Link from "next/link";

import { EmptyState } from "@/components/ui";
import { Pagination } from "@/components/pagination";

import { cookies } from "next/headers";

export const dynamic = "force-dynamic";

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session=await requirePageAccess('/suppliers'),cookieStore=await cookies(),sp=await searchParams;
  const {suppliers,payables,payablesTotal,total,page,perPage,totalPages}=await loadSuppliers(session,cookieStore,sp);

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <div className="page-head">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="page-title">تأمین‌کنندگان</h1>
            <p className="page-sub">{toFaDigits(total)} تأمین‌کننده</p>
          </div>
          <Link href="/suppliers/new" className="btn-primary">+ تأمین‌کننده جدید</Link>
        </div>
      </div>
      {payables.length > 0 && (
        <div className="card card-pad mb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="section-title">بدهی به تأمین‌کنندگان</h2>
            <span className="badge-amber">جمع کل: {fmtMoney(payablesTotal)}</span>
          </div>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            بر اساس تعهد خالص فاکتورهای قطعی، اعتبارنامه‌ها و تسویه‌های واقعی در شعبهٔ انتخاب‌شده؛ سفارش خرید به‌تنهایی بدهی محسوب نمی‌شود.
          </p>
          <div className="mt-3 table-wrap">
            <table className="w-full">
              <thead className="border-b border-zinc-200 dark:border-zinc-800">
                <tr>
                  <th className="th">تأمین‌کننده</th>
                  <th className="th">فاکتور باز</th>
                  <th className="th">سرنرسیده</th>
                  <th className="th">۱ تا ۳۰ روز</th>
                  <th className="th">۳۱ تا ۶۰ روز</th>
                  <th className="th">بیش از ۶۰ روز</th>
                  <th className="th">جمع بدهی</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
                {payables.map((p) => (
                  <tr key={p.id} className="row-hover">
                    <td className="td"><Link href={`/suppliers/${p.id}`} className="font-medium text-brand-600 hover:underline">{p.supplier_name}</Link></td>
                    <td className="td tabular-nums">{toFaDigits(p.open_pos)}</td>
                    <td className="td tabular-nums">{p.not_due ? fmtMoney(p.not_due) : "—"}</td>
                    <td className="td tabular-nums">{p.d30 ? fmtMoney(p.d30) : "—"}</td>
                    <td className="td tabular-nums">{p.d60 ? fmtMoney(p.d60) : "—"}</td>
                    <td className="td tabular-nums text-red-600 dark:text-red-400">{p.d60p ? fmtMoney(p.d60p) : "—"}</td>
                    <td className="td tabular-nums font-medium">{fmtMoney(p.due_total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {suppliers.length === 0 ? (
        <div className="card"><EmptyState icon="factory" title="هنوز تأمین‌کننده‌ای نیست" body="تأمین‌کنندگان برای سفارش خرید و تهیه قطعه استفاده می‌شوند." action={<Link href="/suppliers/new" className="btn-primary">افزودن تأمین‌کننده</Link>} /></div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {suppliers.map((s) => (
            <Link key={s.id} href={`/suppliers/${s.id}`} className="card card-pad hover:border-brand-400 transition-colors">
              <div className="font-semibold">{s.name}</div>
              {s.company && s.company !== s.name && <div className="text-xs text-zinc-400">{s.company}</div>}
              <div className="mt-2 text-[13px] text-zinc-500 space-y-0.5">
                {s.contact_person && <div>{s.contact_person}</div>}
                {s.phone && <div>{s.phone}</div>}
                {s.payment_terms && <div>{s.payment_terms}</div>}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <span className="chip">{toFaDigits(s.po_count)} سفارش خرید</span>
                <span className="chip">{toFaDigits(s.part_count)} قطعه</span>
                {Number(s.open_list_count) > 0 && <span className="badge-amber">{toFaDigits(s.open_list_count)} قلم لیست خرید</span>}
              </div>
            </Link>
          ))}
        </div>
      )}
      {suppliers.length > 0 && (
        <div className="card mt-3 overflow-hidden">
          <Pagination base="/suppliers" sp={sp} page={page} totalPages={totalPages} total={total} perPage={perPage} unit="تأمین‌کننده" />
        </div>
      )}
    </div>
  );
}

async function loadSuppliers(session:Session,cookieStore:Awaited<ReturnType<typeof cookies>>,sp:Record<string,string|undefined>){
 {const app=await readyApplicationPostgres();return new PostgresSupplierPages(app.database,app.schema).list(cookieStore.get('repaid_session')?.value,await postgresCookieBranch(app.database,app.schema,session,cookieStore.get(BRANCH_COOKIE)?.value),sp);}

// بدهی به تأمین‌کنندگان: سفارش‌های خرید باز + سنی‌بندی بر اساس تاریخ انتظار

}
