import {postgresCookieBranch} from '@/lib/db/pg-branch';

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresPayroll} from '@/lib/db/pg-payroll';
import type {Session} from '@/lib/auth';
import { requirePageAccess } from "@/lib/page-access";

import { cookies } from "next/headers";

import { PayrollClient } from "./payroll-client";

import { payrollQuery } from '@/lib/payroll-query';
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function PayrollPage({searchParams}:{searchParams:Promise<Record<string,string|undefined>>}) {
  const pageSession=await requirePageAccess("/payroll");
  const cookieStore = await cookies();
  const search=await searchParams;let filters;try{filters=payrollQuery(search);}catch(error){return <div className="card card-pad m-6" role="alert"><p>{error instanceof Error?error.message:'فیلتر معتبر نیست.'}</p><Link href="/payroll" className="btn-secondary mt-3">پاک کردن فیلترها</Link></div>;}
  const {staff,recentRuns,recentDeductions,summary,scope,after,canManage,canReview,canPay}=await loadPayroll(cookieStore,pageSession,search);

  return (
    <div className="mx-auto max-w-7xl p-4 sm:p-6">
      <div className="mb-4">
        <h1 className="text-xl font-bold tracking-tight">حقوق و دستمزد</h1>
        <p className="text-sm text-zinc-500 mt-0.5">مدیریت قرارداد حقوق، پورسانت‌های مستند، پرداخت‌ها، ابطال و بازیافت با حفظ سابقه</p>
      </div>

      <PayrollClient
        key={(scope.branchId??"all")+':'+JSON.stringify(filters)}
        staff={JSON.parse(JSON.stringify(staff.slice(0,200)))}
        runs={JSON.parse(JSON.stringify(recentRuns.slice(0,50)))}
        filters={filters}
        summary={{...summary}}
        deductions={JSON.parse(JSON.stringify(recentDeductions))}
        canManage={canManage}
        canReview={canReview}
        canPay={canPay}
      />
      <nav aria-label="صفحه‌بندی پورسانت‌ها" className="mt-4 flex flex-wrap gap-3">{filters.page>1&&<Link className="btn-secondary" href={'/payroll?'+new URLSearchParams({...search,runPage:String(filters.page-1)} as Record<string,string>)}>پورسانت‌های قبلی</Link>}{recentRuns.length>50&&<Link className="btn-secondary" href={'/payroll?'+new URLSearchParams({...search,runPage:String(filters.page+1)} as Record<string,string>)}>پورسانت‌های بعدی</Link>}</nav>
      <div className="mt-4 flex flex-wrap gap-2">{after>0&&<Link className="btn-secondary" href="/payroll">ابتدای کارکنان</Link>}{staff.length>200&&<Link className="btn-secondary" href={`/payroll?after=${staff[199].id}`}>کارکنان بعدی</Link>}</div>
    </div>
  );
}

async function loadPayroll(cookieStore:Awaited<ReturnType<typeof cookies>>,pageSession:Session,search:Record<string,string|undefined>){
 {const app=await readyApplicationPostgres(),branch=await postgresCookieBranch(app.database,app.schema,pageSession,cookieStore.get('repaid_branch')?.value),view=await new PostgresPayroll(app.database,app.schema).list(cookieStore.get('repaid_session')?.value,branch,search);return {staff:view.staff,recentRuns:view.runs,recentDeductions:view.deductions,summary:view.summary,scope:{branchId:view.actor.branchId,all:view.actor.branchId==null},after:view.after,canManage:view.canManage,canReview:view.canReview,canPay:view.canPay};}

}
