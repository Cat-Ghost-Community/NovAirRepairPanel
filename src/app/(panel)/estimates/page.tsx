
import {readyApplicationPostgres} from "@/lib/db/pg-application";
import {PostgresEstimates} from "@/lib/db/pg-estimates";
import {postgresCookieBranch} from "@/lib/db/pg-branch";
import { requirePageAccess } from "@/lib/page-access";
import { toFaDigits, fmtMoney, fmtDate } from "@/lib/format";
import Link from "next/link";

import { EmptyState } from "@/components/ui";
import { EstStatusBadge } from "@/app/(panel)/repairs/[id]/workspace-client";
import { Pagination } from "@/components/pagination";

import { Icon } from "@/components/icon";

import { cookies } from "next/headers";

export const dynamic = "force-dynamic";

export default async function EstimatesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session=await requirePageAccess("/estimates");
  const cookieStore = await cookies();
  const sp = await searchParams;
  const {estimates,total,pending,page,perPage,totalPages}=await loadEstimates(session,cookieStore,sp);

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <div className="page-head">
        <h1 className="page-title">برآوردها</h1>
        <p className="page-sub">
          {toFaDigits(pending)} در انتظار پاسخ مشتری · {toFaDigits(total)} برآورد
        </p>
      </div>
      {estimates.length === 0 ? (
        <div className="card"><EmptyState icon="clipboard" title="هنوز برآوردی نیست" body="برآورد را از تب قطعات و اجرت پذیرش بسازید — مشتری از لینک پیگیری تأیید می‌کند." /></div>
      ) : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="border-b border-zinc-200 dark:border-zinc-800">
              <tr>
                <th className="th">برآورد</th><th className="th">مشتری</th><th className="th hidden md:table-cell">تعمیر</th>
                <th className="th">جمع کل</th><th className="th">وضعیت</th><th className="th hidden sm:table-cell">معتبر تا</th><th className="th">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
              {estimates.map((e) => (
                <tr key={e.id} className="row-hover">
                  <td className="td"><Link href={`/estimates/${e.id}`} className="font-mono text-[13px] font-semibold text-brand-600 hover:underline">{e.number}</Link><span className="text-xs text-zinc-400"> نسخهٔ {toFaDigits(e.version)}</span></td>
                  <td className="td">{e.company ?? `${e.first_name} ${e.last_name}`}</td>
                  <td className="td hidden md:table-cell font-mono text-xs">{e.ticket_number ?? "—"}</td>
                  <td className="td font-medium">{e.total==null?'مخفی':fmtMoney(e.total)}</td>
                  <td className="td"><EstStatusBadge status={e.status??''} /></td>
                  <td className="td hidden sm:table-cell text-zinc-500">{fmtDate(e.valid_until)}</td>
                  <td className="td">
                    <div className="flex gap-1">
                      <Link href={`/estimates/${e.id}`} className="btn-ghost btn-sm">مشاهده</Link>
                      <a href={`/api/estimates/${e.id}/document`} target="_blank" rel="noreferrer" className="btn-ghost btn-sm" title="نسخهٔ چاپی برآورد">
                        <Icon name="printer" size={14} /> چاپ
                      </a>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          <Pagination base="/estimates" sp={sp} page={page} totalPages={totalPages} total={total} perPage={perPage} unit="برآورد" />
        </div>
      )}
    </div>
  );
}

async function loadEstimates(session:Awaited<ReturnType<typeof requirePageAccess>>,cookieStore:Awaited<ReturnType<typeof cookies>>,sp:Record<string,string|undefined>){
 {const app=await readyApplicationPostgres(),branch=await postgresCookieBranch(app.database,app.schema,session,cookieStore.get("repaid_branch")?.value);return new PostgresEstimates(app.database,app.schema).list(cookieStore.get("repaid_session")?.value,branch,sp);}

// قفل شعبه: برآورد از طریق پذیرش متصلش به شعبه نسبت داده میشود (برآورد بدون پذیرش متعلق به همهٔ شعب)

}
