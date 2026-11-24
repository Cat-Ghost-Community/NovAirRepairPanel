
import {postgresShellState} from '@/lib/db/pg-shell';
import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresFinancePages} from '@/lib/db/pg-finance-pages';
import { requirePageAccess } from "@/lib/page-access";
import Link from "next/link";

import { fmtMoney, fmtDateTime } from "@/lib/format";
import { EmptyState } from "@/components/ui";
import { Pagination } from "@/components/pagination";

import { cookies } from "next/headers";

export const dynamic = "force-dynamic";

const METHOD_LABELS: Record<string, string> = { cash: "نقدی", card: "کارتخوان", transfer: "حواله بانکی", online: "پرداخت آنلاین", check: "چک", other: "سایر" };

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePageAccess("/payments");
  const sp=await searchParams;
  const {payments,refunds,total,page,perPage,totalPages,inToday,inMonth,refunded}=await loadFinancePage(await cookies(),sp);

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <div className="page-head">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="page-title">دریافت و پرداخت</h1>
            <p className="page-sub">وصول امروز: <span className="font-medium text-emerald-600">{fmtMoney(inToday)}</span> · وصول ماه میلادی: <span className="font-medium">{fmtMoney(inMonth)}</span> · برگشتی: <span className="text-red-500">{fmtMoney(refunded)}</span></p>
            <p className="mt-1 text-xs text-zinc-500">مبنای وصول، تاریخ دریافت وجه یا وصول قطعی چک است (UTC)؛ چک در جریان، وجه وصول‌شده نیست.</p>
          </div>
          <div className="flex flex-wrap gap-2"><Link href="/payments/credit" className="btn-secondary">اعتبار مشتریان</Link><Link href="/payments/new" className="btn-primary">+ ثبت پرداخت</Link></div>
        </div>
      </div>

      {refunds.length > 0 && (
        <section className="card mb-3">
          <div className="px-5 py-3 border-b border-zinc-200 dark:border-zinc-800"><h2 className="section-title">بازگشت‌های اخیر</h2></div>
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
            {refunds.map((r) => (
              <div key={r.id} className="flex items-center justify-between px-5 py-2.5 text-sm">
                <span><span className="font-medium text-red-600">−{fmtMoney(r.amount)}</span> · {r.reason ?? "بازگشت وجه"} · {r.first_name} {r.last_name} <span className="text-xs text-zinc-400">by {r.user_name}</span></span>
                <span className="text-xs text-zinc-400">{fmtDateTime(r.created_at)}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {payments.length === 0 ? (
        <div className="card"><EmptyState icon="banknote" title="پرداختی ثبت نشده" body="پرداخت‌ها هنگام دریافت در تحویل، فروش صندوق یا ثبت دستی اینجا می‌آیند." action={<Link href="/payments/new" className="btn-primary">ثبت پرداخت</Link>} /></div>
      ) : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="border-b border-zinc-200 dark:border-zinc-800">
              <tr>
                <th className="th">پرداخت</th><th className="th">مشتری</th><th className="th hidden md:table-cell">مرجع</th>
                <th className="th">روش</th><th className="th">مبلغ</th><th className="th hidden sm:table-cell">تاریخ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
              {payments.map((p) => (
                <tr key={p.id} className="row-hover">
                  <td className="td font-mono text-[13px]">{p.number}</td>
                  <td className="td">{p.first_name ? `${p.first_name} ${p.last_name}` : "حضوری"}</td>
                  <td className="td hidden md:table-cell">
                    {p.invoice_number ? <span className="chip">INV {p.invoice_number}</span> : p.sale_number ? <span className="chip">SALE {p.sale_number}</span> : "—"}
                  </td>
                  <td className="td"><span>{METHOD_LABELS[p.method??''] ?? p.method}</span>{!p.settled&&<span className="badge-amber mt-1 block w-fit">وصول‌نشده</span>}</td>
                  <td className={`td font-semibold ${p.direction === "out" ? "text-red-600" : "text-emerald-600"}`}>
                    {p.direction === "out" ? "−" : ""}{fmtMoney(p.amount)}
                  </td>
                  <td className="td hidden sm:table-cell text-zinc-500 whitespace-nowrap text-[13px]">{fmtDateTime(p.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          <Pagination base="/payments" sp={sp} page={page} totalPages={totalPages} total={total} perPage={perPage} unit="سند پرداخت" />
        </div>
      )}
    </div>
  );
}

async function loadFinancePage(cookieStore:Awaited<ReturnType<typeof cookies>>,sp:Record<string,string|undefined>){
 {const token=cookieStore.get('repaid_session')?.value,state=await postgresShellState(token,cookieStore.get('repaid_branch')?.value),{database,schema}=await readyApplicationPostgres();return new PostgresFinancePages(database,schema).payments(token,state.scope?.branchId??null,sp);}

}
