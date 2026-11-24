
import {postgresShellState} from '@/lib/db/pg-shell';
import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresFinancePages} from '@/lib/db/pg-finance-pages';
import { requirePageAccess } from "@/lib/page-access";
import Link from "next/link";

import { fmtMoney, fmtDate } from "@/lib/format";
import { EmptyState } from "@/components/ui";
import { Icon } from "@/components/icon";
import { Pagination } from "@/components/pagination";

import { cookies } from "next/headers";

export const dynamic = "force-dynamic";

const CATEGORY_ICONS: Record<string, string> = {
  Rent: "home", Utilities: "zap", Salary: "users", Tools: "wrench", Parts: "package", Marketing: "megaphone", Shipping: "truck", Maintenance: "sliders", Other: "clipboard",
};

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePageAccess("/expenses");
  const sp=await searchParams;
  const {expenses,byCategory,monthTotal,total,page,perPage,totalPages}=await loadFinancePage(await cookies(),sp);

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <div className="page-head">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="page-title">هزینه‌ها</h1>
            <p className="page-sub">این ماه: <span className="font-medium">{fmtMoney(monthTotal)}</span></p>
          </div>
          <Link href="/expenses/new" className="btn-primary">+ هزینه جدید</Link>
        </div>
      </div>

      {byCategory.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6 mb-3">
          {byCategory.map((c) => (
            <div key={c.category} className="card px-3 py-2.5">
              <div className="text-xs text-zinc-400"><Icon name={CATEGORY_ICONS[c.category] ?? "clipboard"} size={13} className="inline align-[-2px] opacity-60" /> {c.category}</div>
              <div className="text-sm font-semibold">{fmtMoney(c.total)}</div>
            </div>
          ))}
        </div>
      )}

      {expenses.length === 0 ? (
        <div className="card"><EmptyState icon="banknote-down" title="هزینه‌ای ثبت نشده" body="اجاره، حقوق، خرید قطعات و سایر هزینه‌ها را ثبت کنید تا سود واقعی را ببینید." action={<Link href="/expenses/new" className="btn-primary">افزودن هزینه</Link>} /></div>
      ) : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="border-b border-zinc-200 dark:border-zinc-800">
              <tr>
                <th className="th">تاریخ</th><th className="th">دسته</th><th className="th">فروشنده</th>
                <th className="th hidden md:table-cell">توضیحات</th><th className="th hidden lg:table-cell">شعبه</th><th className="th text-right">مبلغ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
              {expenses.map((e) => (
                <tr key={e.id} className="row-hover">
                  <td className="td whitespace-nowrap text-zinc-500">{fmtDate(e.date)}</td>
                  <td className="td"><span className="badge-gray"><Icon name={CATEGORY_ICONS[e.category] ?? "clipboard"} size={13} className="inline align-[-2px] opacity-60" /> {e.category}</span></td>
                  <td className="td">{e.vendor}</td>
                  <td className="td hidden md:table-cell text-zinc-500 max-w-[240px] truncate">{e.description}</td>
                  <td className="td hidden lg:table-cell text-zinc-500">{e.branch_name ?? "—"}</td>
                  <td className="td text-right font-semibold">{fmtMoney(e.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          <Pagination base="/expenses" sp={sp} page={page} totalPages={totalPages} total={total} perPage={perPage} unit="هزینه" />
        </div>
      )}
    </div>
  );
}

async function loadFinancePage(cookieStore:Awaited<ReturnType<typeof cookies>>,sp:Record<string,string|undefined>){
 {const token=cookieStore.get('repaid_session')?.value,state=await postgresShellState(token,cookieStore.get('repaid_branch')?.value),{database,schema}=await readyApplicationPostgres();return new PostgresFinancePages(database,schema).expenses(token,state.scope?.branchId??null,sp);}

}
